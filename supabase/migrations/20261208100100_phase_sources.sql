-- R15 (step 44 of docs/PLAN-v3.md): three more sources indexed as fragments, each under its phase.
--   execution     an execution document of the register (calculation note, datasheet, method
--                 statement, drawing read around its annotations), with its entry and index;
--   review        every remark of a client's return and every reply of ours, already imported (v1);
--   site_meeting  site meeting minutes, with the meeting number and the meeting date a person
--                 confirmed at import (null: not confirmed); the import date stays the recording
--                 date (`imported_at`), never used in its place.
-- Guard: an assessment's citations, a requirement, a requirement scan and the clause of an order of
-- precedence take only fragments of phase `contract` or `change_order` (AR040). R35 puts the same
-- trigger on the citations of its change orders.
--
-- Access (R11): no new table; the new documents take the existing predicates. An external party
-- never reads an execution document nor minutes (not a shareable kind, not a client's return); a
-- limited account reads them within its work packages (an execution document is linked to its
-- entry's package). A remark's or a reply's fragment is read only by who reads that remark or
-- reply (restrictive policy below), so a fragment never widens what a remark row shows.

-- 1. Documents ------------------------------------------------------------------------------------

alter table public.document
  add column register_entry_id uuid,
  add column index_label text check (public.clean_label(index_label, 50)),
  add column meeting_number text check (public.clean_label(meeting_number, 50)),
  add column meeting_on date,
  add constraint document_register_entry_fkey foreign key (register_entry_id, project_id)
    references public.register_entry (id, project_id),
  add constraint document_phase_of_source check (case type
    when 'specification' then phase in ('contract', 'change_order')
    when 'execution_document' then phase = 'execution'
    when 'site_minutes' then phase = 'site_meeting'
    else phase = 'review' end),
  add constraint document_execution_entry check (
    (type = 'execution_document') = (register_entry_id is not null)
    and (register_entry_id is null) = (index_label is null)),
  add constraint document_minutes_meeting check (
    (type = 'site_minutes') = (meeting_number is not null)
    and (meeting_on is null or type = 'site_minutes'));

-- Execution documents and minutes have a count of entries only when their reader has one.
alter table public.document drop constraint document_entry_count_of_source;
alter table public.document add constraint document_entry_count_of_source check (
  case when type = 'specification' then source_entry_count is null or piece_kind = 'dpgf'
  when type in ('execution_document', 'site_minutes') then true
  else source_entry_count is not null end
);

create trigger document_refuse_update_source
before update of register_entry_id, index_label, meeting_number, meeting_on on public.document
for each row execute function public.refuse_update();

-- The revision of an execution document is an index recorded in the register for its entry.
create function public.execution_index_in_register() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.register_index_event v
    where v.entry_id = new.register_entry_id and v.project_id = new.project_id
      and v.index_label = new.index_label
  ) then
    raise exception 'index % is not recorded in the register for this entry', new.index_label
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger execution_index_in_register before insert on public.document
for each row when (new.type = 'execution_document')
execute function public.execution_index_in_register();
revoke execute on function public.execution_index_in_register from public, anon, authenticated;

-- 2. Fragments of remarks and replies -------------------------------------------------------------

alter table public.fragment
  add column comment_id uuid,
  add column reply_id uuid,
  add foreign key (comment_id, project_id) references public.comment (id, project_id),
  add foreign key (reply_id, project_id) references public.reply (id, project_id),
  add constraint fragment_one_review_source check (comment_id is null or reply_id is null);
create unique index fragment_comment_idx on public.fragment (comment_id)
  where comment_id is not null;
create unique index fragment_reply_idx on public.fragment (reply_id) where reply_id is not null;

-- A fragment belongs to a piece that is not a contract drawing, an execution document, minutes,
-- or, in a return or a reply sheet, to exactly one remark or reply of that document.
create or replace function public.fragment_of_specification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.document d
    where d.id = new.document_id and case d.type
      when 'specification' then d.piece_kind <> 'drawing'
        and new.comment_id is null and new.reply_id is null
      when 'execution_document' then new.comment_id is null and new.reply_id is null
      when 'site_minutes' then new.comment_id is null and new.reply_id is null
      when 'reply_sheet' then new.comment_id is null and exists (
        select 1 from public.reply r where r.id = new.reply_id and r.document_id = d.id)
      else new.reply_id is null and exists (
        select 1 from public.comment c where c.id = new.comment_id and c.document_id = d.id)
    end
  ) then
    raise exception 'a fragment belongs to a source that is read, and a remark to its own return'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

/** Where a remark or a reply sits: a PDF page, or a sheet, row and cell. */
create function public.anchor_place(p_anchor jsonb)
returns table (page integer, sheet text, row_number integer, cell text)
language sql immutable set search_path = '' as $$
  select
    case when p_anchor ->> 'kind' = 'pdf' and p_anchor ->> 'page' ~ '^[1-9][0-9]{0,5}$'
      then (p_anchor ->> 'page')::integer end,
    case when c.ok then p_anchor ->> 'sheet' end,
    case when c.ok then substring(p_anchor ->> 'cell' from '[0-9]+$')::integer end,
    case when c.ok then p_anchor ->> 'cell' end
  from (select p_anchor ->> 'kind' = 'cell'
      and coalesce(p_anchor ->> 'cell', '') ~ '^[A-Z]{1,3}[1-9][0-9]{0,5}$'
      and char_length(coalesce(p_anchor ->> 'sheet', '')) between 1 and 31 as ok) c;
$$;

-- Each remark of a client's return and each reply of a reply sheet becomes one fragment of its
-- document, phase `review`, whatever the write path, in the import's transaction. A row attached
-- to any other document (only tests write one) gets none.
create function public.fragment_of_review_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_comment boolean := tg_table_name = 'comment';
  v_text text := case when tg_table_name = 'comment' then to_jsonb(new) ->> 'original_text'
    else to_jsonb(new) ->> 'reply_text' end;
begin
  if not exists (
    select 1 from public.document d where d.id = new.document_id
      and case when v_comment then d.type in ('review_sheet', 'annotated_pdf', 'bcf')
        else d.type = 'reply_sheet' end
  ) then
    return null;
  end if;
  insert into public.fragment (project_id, document_id, ordinal, page, sheet, row_number, cell,
    text, phase, comment_id, reply_id)
  select new.project_id, new.document_id, new.ordinal, p.page, p.sheet, p.row_number, p.cell,
    normalize(v_text, nfc), 'review',
    case when v_comment then new.id end, case when not v_comment then new.id end
  from public.anchor_place(new.anchor) p;
  return null;
end;
$$;
create trigger fragment_of_review_entry after insert on public.comment
for each row execute function public.fragment_of_review_entry();
create trigger fragment_of_review_entry after insert on public.reply
for each row execute function public.fragment_of_review_entry();
revoke execute on function public.fragment_of_review_entry from public, anon, authenticated;

-- The remarks and replies imported before this step.
insert into public.fragment (project_id, document_id, ordinal, page, sheet, row_number, cell, text,
  phase, comment_id)
select c.project_id, c.document_id, c.ordinal, p.page, p.sheet, p.row_number, p.cell,
  normalize(c.original_text, nfc), 'review', c.id
from public.comment c
join public.document d on d.id = c.document_id and d.type in ('review_sheet', 'annotated_pdf', 'bcf')
cross join lateral public.anchor_place(c.anchor) p
order by c.document_id, c.ordinal;
insert into public.fragment (project_id, document_id, ordinal, page, sheet, row_number, cell, text,
  phase, reply_id)
select r.project_id, r.document_id, r.ordinal, p.page, p.sheet, p.row_number, p.cell,
  normalize(r.reply_text, nfc), 'review', r.id
from public.reply r
join public.document d on d.id = r.document_id and d.type = 'reply_sheet'
cross join lateral public.anchor_place(r.anchor) p
order by r.document_id, r.ordinal;

-- A fragment of a remark or a reply is read by who reads that remark or that reply, no one else.
create policy fragment_review_source on public.fragment as restrictive for select
  to authenticated
  using ((comment_id is null or comment_id in (select c.id from public.comment c))
    and (reply_id is null or reply_id in (select r.id from public.reply r)));

-- 3. The guard: only the contract and its change orders are cited as what was signed --------------

create function public.contract_source_only() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_fragment_id uuid := (to_jsonb(new) ->> tg_argv[0])::uuid;
begin
  if v_fragment_id is not null and not exists (
    select 1 from public.fragment f
    where f.id = v_fragment_id and f.phase in ('contract', 'change_order')
  ) then
    raise exception 'a contract source is a fragment of the contract or of a change order'
      using errcode = 'AR040';
  end if;
  return new;
end;
$$;
revoke execute on function public.contract_source_only from public, anon, authenticated;
create trigger citation_contract_source before insert on public.citation
for each row execute function public.contract_source_only('fragment_id');
create trigger requirement_contract_source before insert on public.requirement
for each row execute function public.contract_source_only('fragment_id');
create trigger requirement_scan_contract_source before insert on public.requirement_scan
for each row execute function public.contract_source_only('fragment_id');
create trigger precedence_order_contract_source before insert on public.precedence_order
for each row execute function public.contract_source_only('citation_fragment_id');

-- The assessment's search offers only contract sources. Same body as
-- 20261207100000_document_language.sql, plus the phase.
create or replace function public.search_fragments(
  p_project_id uuid,
  p_query text,
  p_articles text[] default '{}',
  p_limit integer default 8
) returns table (
  id uuid, section_path text[], article text, page integer, text text, rank real, quoted boolean,
  piece_kind public.piece_kind, sheet text, row_number integer
)
language sql stable security invoker set search_path = '' as $$
  with terms as (
    select
      (select to_tsquery('french'::regconfig, string_agg(quote_literal(lexeme), ' | '))
        from unnest(to_tsvector('french'::regconfig, left(p_query, 5000)))) as fr,
      (select to_tsquery('english'::regconfig, string_agg(quote_literal(lexeme), ' | '))
        from unnest(to_tsvector('english'::regconfig, left(p_query, 5000)))) as en
  ),
  ranked as (
    select f.id, f.section_path, f.article, f.page, f.text,
      case d.language when 'english' then ts_rank_cd(f.search_english, terms.en)
        else ts_rank_cd(f.search, terms.fr) end as rank,
      false as quoted, f.document_id, f.ordinal
    from public.fragment f
    join public.document d on d.id = f.document_id
    cross join terms
    where f.project_id = p_project_id
      and f.phase in ('contract', 'change_order')
      and ((d.language = 'french' and f.search @@ terms.fr)
        or (d.language = 'english' and f.search_english @@ terms.en))
    order by rank desc, f.document_id, f.ordinal
    limit least(greatest(p_limit, 1), 20)
  ),
  quoted as (
    select f.id, f.section_path, f.article, f.page, f.text, 1::real as rank, true as quoted,
      f.document_id, f.ordinal
    from public.fragment f
    where f.project_id = p_project_id
      and f.phase in ('contract', 'change_order')
      and exists (
        select 1 from unnest(p_articles) as a(number)
        where f.article = a.number or starts_with(f.article, a.number || '.')
      )
    order by f.document_id, f.ordinal
    limit 20
  )
  select distinct on (u.id) u.id, u.section_path, u.article, u.page, u.text, u.rank, u.quoted,
    d.piece_kind, f.sheet, f.row_number
  from (select * from quoted union all select * from ranked) as u
  join public.fragment f on f.id = u.id
  join public.document d on d.id = u.document_id
  order by u.id, u.quoted desc;
$$;

-- 4. Search screen (R9): each hit with its source's code, index and date ---------------------------
-- execution: the entry's code, the index, the deposit date of that index if deposited;
-- review: the reviewed document's code, its revision, the return's code and date;
-- site_meeting: the meeting number and the confirmed meeting date.
-- At a date, minutes count from their confirmed meeting date; minutes without one are left out.

drop function public.search_project_fragments(uuid, text, public.fragment_phase, uuid,
  public.piece_kind, date, integer);
create function public.search_project_fragments(
  p_project_id uuid,
  p_query text,
  p_phase public.fragment_phase default null,
  p_work_package_id uuid default null,
  p_piece_kind public.piece_kind default null,
  p_effective_on date default null,
  p_limit integer default 50
) returns table (
  id uuid, document_id uuid, file_name text, piece_kind public.piece_kind,
  piece_kind_label text, phase public.fragment_phase, article text, page integer, sheet text,
  row_number integer, text text, rank real, effective_on date, piece_index text,
  work_package_ids uuid[], source_code text, source_index text, review_code text,
  source_date date
)
language sql stable security invoker set search_path = '' as $$
  with terms as (
    select websearch_to_tsquery('french'::regconfig, left(p_query, 500)) as fr,
      websearch_to_tsquery('english'::regconfig, left(p_query, 500)) as en
  ),
  current_baseline as (
    select b.document_id, b.effective_on
    from public.baseline_in_force(p_project_id, '9999-12-31') b
  ),
  at_date as (
    select b.document_id from public.baseline_in_force(p_project_id, p_effective_on) b
    where p_effective_on is not null
  )
  select f.id, d.id, d.file_name, d.piece_kind, d.piece_kind_label, f.phase, f.article, f.page,
    f.sheet, f.row_number, f.text,
    case d.language when 'english' then ts_rank_cd(f.search_english, terms.en)
      else ts_rank_cd(f.search, terms.fr) end,
    cb.effective_on,
    -- The index proposed when the file went through the bulk intake, if it did.
    (select i.piece_index from public.intake_file i
      where i.project_id = d.project_id and i.sha256 = d.sha256 and i.piece_index is not null
      order by i.seq desc limit 1),
    array(select l.work_package_id from public.document_work_package l
      where l.document_id = d.id order by l.work_package_id),
    src.code, src.idx, src.review_code, src.dated_on
  from public.fragment f
  join public.document d on d.id = f.document_id and d.project_id = f.project_id
  cross join terms
  left join current_baseline cb on cb.document_id = d.id
  left join lateral (
    select e.code, d.index_label as idx, null::text as review_code,
      (select max(v.occurred_on) from public.register_index_event v
        where v.entry_id = e.id and v.index_label = d.index_label and v.kind = 'deposited')
        as dated_on
    from public.register_entry e where e.id = d.register_entry_id
    union all
    select s.document_code, s.revision, r.review_code, r.returned_on
    from public.review_return r join public.submission s on s.id = r.submission_id
    where f.phase = 'review' and (r.document_id = d.id
      or r.id = (select p.review_return_id from public.reply p where p.id = f.reply_id))
    union all
    select d.meeting_number, null, null, d.meeting_on where d.type = 'site_minutes'
    limit 1
  ) src on true
  where f.project_id = p_project_id
    and ((d.language = 'french' and numnode(terms.fr) > 0 and f.search @@ terms.fr)
      or (d.language = 'english' and numnode(terms.en) > 0 and f.search_english @@ terms.en))
    and (p_phase is null or f.phase = p_phase)
    and (p_piece_kind is null or d.piece_kind = p_piece_kind)
    and (p_work_package_id is null
      or exists (select 1 from public.document_work_package l
        where l.document_id = d.id and l.work_package_id = p_work_package_id)
      or not exists (select 1 from public.document_work_package l where l.document_id = d.id))
    and (p_effective_on is null
      or (f.phase in ('contract', 'change_order') and d.id in (select a.document_id from at_date a))
      or (f.phase = 'site_meeting' and d.meeting_on <= p_effective_on)
      or f.phase in ('execution', 'review'))
  order by 12 desc, d.imported_at, f.ordinal
  limit least(greatest(p_limit, 1), 100);
$$;
revoke execute on function public.search_project_fragments from public, anon;
grant execute on function public.search_project_fragments to authenticated;

-- 5. Imports. Security invoker, as import_specification: the insert policies decide who imports.

/** An execution document of a register entry, at one of its recorded indices. */
create function public.import_execution_document(
  p_project_id uuid,
  p_file_name text,
  p_sha256 text,
  p_storage_path text,
  p_fragments jsonb,
  p_entry_id uuid,
  p_index text,
  p_source_entry_count integer default null,
  p_skipped_entries jsonb default '[]',
  p_language public.document_language default 'french'
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_document_id uuid;
  v_work_package_id uuid;
begin
  perform public.require_aal2();
  select e.work_package_id into v_work_package_id from public.register_entry e
  where e.id = p_entry_id and e.project_id = p_project_id;
  insert into public.document (project_id, type, file_name, sha256, storage_path, phase,
    source_entry_count, skipped_entries, language, register_entry_id, index_label)
  values (p_project_id, 'execution_document', p_file_name, p_sha256, p_storage_path, 'execution',
    p_source_entry_count, coalesce(p_skipped_entries, '[]'), coalesce(p_language, 'french'),
    p_entry_id, p_index)
  returning id into v_document_id;
  insert into public.fragment (project_id, document_id, ordinal, section_path, article, page, text,
    phase, sheet, row_number, cell)
  select p_project_id, v_document_id, f.ordinal, coalesce(f.section_path, '{}'), f.article,
    f.page, f.text, 'execution', f.sheet, f.row_number, f.cell
  from jsonb_to_recordset(p_fragments) as f(ordinal integer, section_path text[], article text,
    page integer, text text, sheet text, row_number integer, cell text);
  -- Read within the entry's work package, as the entry is (R11).
  if v_work_package_id is not null then
    perform public.link_document_work_package(v_document_id, v_work_package_id);
  end if;
  return v_document_id;
end;
$$;

/** Site meeting minutes: the meeting number, and the meeting date when a person confirmed it. */
create function public.import_site_minutes(
  p_project_id uuid,
  p_file_name text,
  p_sha256 text,
  p_storage_path text,
  p_fragments jsonb,
  p_meeting_number text,
  p_meeting_on date default null,
  p_work_package_ids uuid[] default '{}',
  p_language public.document_language default 'french'
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_document_id uuid;
  v_work_package_id uuid;
begin
  perform public.require_aal2();
  insert into public.document (project_id, type, file_name, sha256, storage_path, phase,
    language, meeting_number, meeting_on)
  values (p_project_id, 'site_minutes', p_file_name, p_sha256, p_storage_path, 'site_meeting',
    coalesce(p_language, 'french'), p_meeting_number, p_meeting_on)
  returning id into v_document_id;
  insert into public.fragment (project_id, document_id, ordinal, section_path, article, page, text,
    phase)
  select p_project_id, v_document_id, f.ordinal, coalesce(f.section_path, '{}'), f.article,
    f.page, f.text, 'site_meeting'
  from jsonb_to_recordset(p_fragments) as f(ordinal integer, section_path text[], article text,
    page integer, text text);
  foreach v_work_package_id in array coalesce(p_work_package_ids, '{}') loop
    perform public.link_document_work_package(v_document_id, v_work_package_id);
  end loop;
  return v_document_id;
end;
$$;

revoke execute on function public.import_execution_document, public.import_site_minutes,
  public.anchor_place from public, anon;
grant execute on function public.import_execution_document, public.import_site_minutes
  to authenticated;
