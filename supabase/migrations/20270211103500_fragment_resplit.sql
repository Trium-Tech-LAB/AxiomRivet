-- Long fragments imported before the fragment cap, cut into parts beside them.
--
-- Up to 1.13.1 a section of a piece was stored as one fragment whatever its length (and a Word
-- line break gave no text), so a deployment holds fragments of tens of thousands of characters
-- or more. They outrank short passages in the full-text search, are cut by the embedding model,
-- and reach the assistant's model by an excerpt only. New imports are capped
-- (FRAGMENT_CAP, src/lib/specification/split.ts); this migration lets an operator cut the
-- fragments already stored (`pnpm resplit`, scripts/resplit-fragments.ts) without changing any:
--
-- - A fragment is never updated (fragment_refuse_update) nor deleted: citations, requirements,
--   check inputs and every other reference keep the exact text they point at. Its parts are new
--   rows: same project, document, ordinal, section path, article, page and phase, `part` 1..n,
--   `split_from` the fragment they cut. A fragment with parts is "split"; nothing marks it.
-- - The parts hold exactly the fragment's text, cut at spaces and line ends: each part follows
--   the previous one in the fragment's text, runs of spaces and line ends counted as one space.
--   `resplit_fragment` checks it and is the only way a part is written (service_role only, the
--   operator's command).
-- - `live_fragment` is every fragment that has no parts: what the searches, the vector index
--   and the screens that list a piece's passages read. A lookup by id still reads `fragment`,
--   so a citation of a split fragment still resolves to its text.
--
-- Only a piece the import splits (`specification` documents: contract pieces, change orders,
-- reference texts) is cut; a remark's or a reply's fragment and a sheet row never are.

alter table public.fragment
  add column split_from uuid,
  add column part integer not null default 0;
alter table public.fragment
  add constraint fragment_part_check check (part >= 0),
  add constraint fragment_part_of_split check ((split_from is null) = (part = 0)),
  add constraint fragment_split_from_fkey
    foreign key (split_from, project_id) references public.fragment (id, project_id);
alter table public.fragment drop constraint fragment_document_id_ordinal_key;
alter table public.fragment
  add constraint fragment_document_id_ordinal_part_key unique (document_id, ordinal, part);
create index fragment_split_from_idx on public.fragment (split_from) where split_from is not null;

comment on column public.fragment.split_from is
  'The fragment this row is a part of (pnpm resplit); null for a fragment as imported.';
comment on column public.fragment.part is
  'The rank of a part in the fragment it cuts, from 1; 0 for a fragment as imported.';

-- A part is written only by resplit_fragment, never by an account nor by a plain insert.
create function public.fragment_part_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.split_from is null then
    return new;
  end if;
  if current_user in ('anon', 'authenticated')
      or coalesce(current_setting('axr.resplit', true), '') <> 'on' then
    raise exception 'a part of a fragment is written by resplit_fragment only'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
revoke all on function public.fragment_part_guard() from public, anon, authenticated;
create trigger fragment_part_guard before insert on public.fragment
  for each row execute function public.fragment_part_guard();

create view public.live_fragment with (security_invoker = true) as
  select f.* from public.fragment f
  where not exists (select 1 from public.fragment c where c.split_from = f.id);
comment on view public.live_fragment is
  'Every fragment that has no parts (see split_from): what searches and listings read.';
grant select on public.live_fragment to authenticated, service_role;

-- A text with its runs of spaces and line ends made one space, and none at either end.
create function public.fragment_text_spaced(p_text text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(p_text, '[ \t\r\n]+', ' ', 'g'), ' ')
$$;

/**
 * Cuts one fragment into the parts given, in order. Returns the number of parts written, 0 when
 * the fragment already has parts (a second run changes nothing). Refuses a part of a fragment,
 * a remark's, a reply's or a sheet row's fragment, a fragment of another kind of document, fewer
 * than two parts, an empty part, and parts that do not hold the fragment's text: each part,
 * its spaces and line ends made one space, must follow the previous one in the fragment's text
 * so made, with at most one space between them and nothing left over.
 */
create function public.resplit_fragment(p_fragment_id uuid, p_texts text[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v public.fragment;
  v_type public.document_type;
  v_count integer := coalesce(array_length(p_texts, 1), 0);
  v_whole text;
  v_part text;
  v_at integer := 1;
begin
  select * into v from public.fragment where id = p_fragment_id for share;
  if not found then
    raise exception 'no such fragment' using errcode = 'no_data_found';
  end if;
  if v.split_from is not null then
    raise exception 'a part is not cut again' using errcode = 'check_violation';
  end if;
  -- One run at a time per fragment: the second waits, then finds the parts.
  perform pg_advisory_xact_lock(hashtextextended(v.id::text, 0));
  if exists (select 1 from public.fragment c where c.split_from = v.id) then
    return 0;
  end if;
  select d.type into v_type from public.document d where d.id = v.document_id;
  if v_type is distinct from 'specification' or v.comment_id is not null
      or v.reply_id is not null or v.sheet is not null then
    raise exception 'only a fragment of a piece the import splits is cut'
      using errcode = 'check_violation';
  end if;
  if v_count < 2 or exists (
      select 1 from unnest(p_texts) t where t is null or char_length(t) = 0) then
    raise exception 'a fragment is cut into two non-empty parts or more'
      using errcode = 'check_violation';
  end if;
  v_whole := public.fragment_text_spaced(v.text);
  foreach v_part in array p_texts loop
    v_part := public.fragment_text_spaced(v_part);
    if v_part = '' or substr(v_whole, v_at, char_length(v_part)) <> v_part then
      raise exception 'the parts do not hold the text of the fragment'
        using errcode = 'check_violation';
    end if;
    v_at := v_at + char_length(v_part);
    if substr(v_whole, v_at, 1) = ' ' then
      v_at := v_at + 1;
    end if;
  end loop;
  if v_at <> char_length(v_whole) + 1 then
    raise exception 'the parts do not hold the text of the fragment'
      using errcode = 'check_violation';
  end if;
  perform set_config('axr.resplit', 'on', true);
  insert into public.fragment (project_id, document_id, ordinal, section_path, article, page,
      text, phase, split_from, part)
    select v.project_id, v.document_id, v.ordinal, v.section_path, v.article, v.page, t.text,
      v.phase, v.id, t.n::integer
    from unnest(p_texts) with ordinality as t(text, n);
  perform set_config('axr.resplit', 'off', true);
  return v_count;
end;
$$;
revoke all on function public.resplit_fragment(uuid, text[]) from public, anon, authenticated;
grant execute on function public.resplit_fragment(uuid, text[]) to service_role;

/**
 * The fragments the operator's command cuts: live, of a piece the import splits, over p_cap; a
 * page of at most p_limit after the fragment p_after, by id (a cut fragment leaves the list, so
 * the command pages by id, never by offset).
 */
create function public.resplit_candidates(p_cap integer, p_after uuid default null,
    p_limit integer default 100)
returns table (fragment_id uuid, document_id uuid, text text)
language sql stable security definer set search_path = '' as $$
  select f.id, f.document_id, f.text
  from public.live_fragment f
  join public.document d on d.id = f.document_id
  where d.type = 'specification' and f.comment_id is null and f.reply_id is null
    and f.sheet is null and f.split_from is null and char_length(f.text) > p_cap
    and (p_after is null or f.id > p_after)
  order by f.id
  limit least(greatest(p_limit, 1), 1000)
$$;
revoke all on function public.resplit_candidates(integer, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.resplit_candidates(integer, uuid, integer) to service_role;

-- The searches and the lists of passages read the live fragments only. Each patch replaces an
-- exact number of `public.fragment <alias>` in one function; a lookup by id of a fragment a row
-- points at (precedence_proposal's requirement and value) keeps reading `fragment`.

drop function if exists pg_temp.live(text, text, integer);
create function pg_temp.live(p_signature text, p_old text, p_count integer)
returns void language plpgsql as $$
declare
  v_def text := pg_get_functiondef(p_signature::regprocedure);
  v_found integer := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
begin
  if v_found <> p_count then
    raise exception '%: expected % occurrences of the patched text, found %', p_signature,
      p_count, v_found;
  end if;
  execute replace(v_def, p_old,
    replace(p_old, 'public.fragment ', 'public.live_fragment '));
end;
$$;

select pg_temp.live(
  'public.assistant_search(uuid, text, public.fragment_phase[], public.piece_kind[], uuid, date, '
    || 'timestamp with time zone, integer, boolean, integer, public.search_arm[])',
  'from public.fragment f', 4);
select pg_temp.live(
  'public.search_fragments(uuid, text, text[], integer, public.search_arm[])',
  'from public.fragment f', 4);
select pg_temp.live(
  'public.search_fragments(uuid, text, text[], integer, public.search_arm[])',
  'join public.fragment f', 3);
select pg_temp.live(
  'public.search_project_fragments(uuid, text, public.fragment_phase, uuid, public.piece_kind, '
    || 'date, integer, public.search_arm[])',
  'from public.fragment f', 2);
select pg_temp.live(
  'public.search_project_fragments(uuid, text, public.fragment_phase, uuid, public.piece_kind, '
    || 'date, integer, public.search_arm[])',
  'join public.fragment f', 1);
select pg_temp.live('public.search_project_fragments_by_ids(uuid, uuid[], public.fragment_phase, uuid, '
    || 'public.piece_kind, date, integer)',
  'from public.fragment f', 1);
select pg_temp.live('public.reverse_question_ranks(uuid, tsquery, tsquery, text[], text[])',
  'join public.fragment f', 1);
select pg_temp.live('public.reverse_question_coverage(integer)', 'from public.fragment f', 1);
select pg_temp.live('public.reverse_question_documents(integer)', 'join public.fragment f', 1);
select pg_temp.live('public.reverse_question_pending(uuid[])', 'from public.fragment f', 1);
select pg_temp.live('public.claim_reverse_question_call(uuid, integer, text, integer)',
  'from public.fragment f', 1);
select pg_temp.live('public.claim_reverse_question_call(uuid, integer, text, integer)',
  'join public.fragment f', 1);
select pg_temp.live('public.classification_examples(text, text)', 'from public.fragment x', 1);
select pg_temp.live('public.precedence_proposal(uuid)',
  'join public.fragment f on f.document_id', 1);
select pg_temp.live('public.edition_proposal(uuid)', 'join public.fragment f', 1);
select pg_temp.live('public.note_passages(uuid)', 'from public.fragment f', 1);

drop function pg_temp.live(text, text, integer);

-- A piece's first passage, as an example of it: its first part when it was cut.
do $$
declare
  v_def text := pg_get_functiondef('public.classification_examples(text, text)'::regprocedure);
begin
  if (length(v_def) - length(replace(v_def, 'order by x.ordinal limit 1', '')))
      / length('order by x.ordinal limit 1') <> 1 then
    raise exception 'classification_examples: expected one first-passage order';
  end if;
  execute replace(v_def, 'order by x.ordinal limit 1', 'order by x.ordinal, x.part limit 1');
end;
$$;
