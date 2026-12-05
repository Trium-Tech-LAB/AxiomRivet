-- R43 (step 46 of docs/PLAN-v3.md, extended by docs/ROADMAP.md): the question-and-answer
-- assistant and its preset question "which requirements apply to this document?". Designed with
-- the `expert` subagent before any code (docs/BUILD-STATUS.md, R43):
-- 1. one definition of the sources a question may draw on at date X as recorded at T
--    (`assistant_sources`), used by the search, the check of a stored answer and the list of
--    pieces searched;
-- 2. the search (`assistant_search`), read as the caller, at most 8 passages;
-- 3. the number and index of a contract piece, recorded by a person (`piece_reference`): a
--    citation shows its piece's number, revision and date;
-- 4. the register kinds a requirement concerns (`requirement_concern`), set by a person, read by
--    the preset question;
-- 5. every exchange stored once, insert-only (`assistant_exchange`), its citations checked by the
--    database under the asker's own policies before the row is written;
-- 6. the preset question computed, stored and returned by one function (`assistant_preset`).
-- The model is never called by the database; the application calls it once per question.

-- 1. Contract piece references ---------------------------------------------------------------------

create table public.piece_reference (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  document_id uuid not null,
  number text not null check (public.clean_label(number, 100)),
  index_label text check (index_label is null or public.clean_label(index_label, 50)),
  decided_by uuid not null default auth.uid() references auth.users (id),
  recorded_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade
);
create index piece_reference_document on public.piece_reference (document_id, seq desc);
create trigger piece_reference_person before insert on public.piece_reference
  for each row execute function public.require_person_act();
create trigger piece_reference_refuse_update before update on public.piece_reference
  for each row execute function public.refuse_update();
create trigger piece_reference_refuse_delete before delete on public.piece_reference
  for each row execute function public.refuse_delete();
create trigger piece_reference_refuse_truncate before truncate on public.piece_reference
  for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.piece_reference
  for each row execute function public.audit_row();
alter table public.piece_reference enable row level security;
create policy second_factor on public.piece_reference as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- Read with its piece.
create policy piece_reference_select on public.piece_reference for select to authenticated
  using (project_id in (select public.full_projects())
    or document_id in (select public.readable_documents()));
revoke all on public.piece_reference from anon, authenticated;
revoke all on sequence public.piece_reference_seq_seq from anon, authenticated;
grant select on public.piece_reference to authenticated;
revoke insert, update, delete, truncate on public.piece_reference from service_role;

/** Records the number and index of a contract piece, by the roles that keep the baseline. */
create function public.record_piece_reference(
  p_document_id uuid, p_number text, p_index_label text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid := (
    select d.project_id from public.document d where d.id = p_document_id and d.phase = 'contract'
  );
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_role(v_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  insert into public.piece_reference (project_id, document_id, number, index_label)
  values (v_project_id, p_document_id, btrim(p_number), nullif(btrim(p_index_label), ''))
  returning id into v_id;
  return v_id;
end;
$$;

-- 2. The register kinds a requirement concerns ----------------------------------------------------

-- Latest row wins; an empty list is a person's decision that it concerns no kind. Read at its
-- latest row, not at a date: bitemporal reading stays limited to the baseline and the
-- requirements amended through it (CLAUDE.md).
create table public.requirement_concern (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  requirement_id uuid not null,
  kinds public.register_kind[] not null check (array_position(kinds, null) is null),
  decided_by uuid not null default auth.uid() references auth.users (id),
  decided_at timestamptz not null default now(),
  foreign key (requirement_id, project_id) references public.requirement (id, project_id)
    on delete cascade
);
create index requirement_concern_requirement on public.requirement_concern (requirement_id, seq desc);
create trigger requirement_concern_person before insert on public.requirement_concern
  for each row execute function public.require_person_act();
create trigger requirement_concern_refuse_update before update on public.requirement_concern
  for each row execute function public.refuse_update();
create trigger requirement_concern_refuse_delete before delete on public.requirement_concern
  for each row execute function public.refuse_delete();
create trigger requirement_concern_refuse_truncate before truncate on public.requirement_concern
  for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.requirement_concern
  for each row execute function public.audit_row();
alter table public.requirement_concern enable row level security;
create policy second_factor on public.requirement_concern as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- Read with its requirement (under the requirement's own policies).
create policy requirement_concern_select on public.requirement_concern for select
  to authenticated
  using (exists (select 1 from public.requirement r where r.id = requirement_id));
revoke all on public.requirement_concern from anon, authenticated;
revoke all on sequence public.requirement_concern_seq_seq from anon, authenticated;
grant select on public.requirement_concern to authenticated;
revoke insert, update, delete, truncate on public.requirement_concern from service_role;

/** Sets the register kinds a requirement concerns, by the roles that decide requirements. */
create function public.set_requirement_concern(
  p_requirement_id uuid, p_kinds public.register_kind[]
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid := (select r.project_id from public.requirement r where r.id = p_requirement_id);
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('requirement', p_requirement_id);
  perform public.require_role(v_project_id,
    array['change_manager', 'approver', 'compliance_officer']::public.project_role[]);
  insert into public.requirement_concern (project_id, requirement_id, kinds)
  values (v_project_id, p_requirement_id,
    coalesce(array(select distinct k from unnest(p_kinds) k where k is not null order by k), '{}'))
  returning id into v_id;
  return v_id;
end;
$$;

-- 3. The sources a question may draw on ----------------------------------------------------------

/**
 * Every document of a project a question asked at date X, as recorded at T, may draw on, with the
 * labels shown beside a citation of it. Read as the caller (invoker): a document the caller does
 * not read is not listed. The single definition of "applies" (R43 design decision 1):
 * - contract and change orders: in the baseline in force at X as recorded at T (R6, R35);
 * - site minutes: from the meeting date written in them and confirmed at import, never the import
 *   date; minutes without one are not used;
 * - execution documents: recorded by T and holding the current index of their register entry at
 *   (X, T): the index of the entry's latest deposit dated on or before X and recorded by T
 *   (latest deposit date, then latest recorded), whether or not a later index has a file. An
 *   index never deposited, or deposited after X, is not used (R43 adversarial review, M1);
 * - review returns: recorded by T, returned on or before X when dated;
 * - reference texts (R17): not used by the assistant.
 * Labels: number, revision and date of each kind (contract: the recorded reference and the
 * baseline's effective date; change order: its number and effective date as recorded at T;
 * minutes: number and meeting date; execution: entry code, index and deposit date; review:
 * document code, revision and return date).
 */
create function public.assistant_sources_at(
  p_project_id uuid, p_as_of date, p_recorded_at timestamptz,
  p_phases public.fragment_phase[] default null,
  p_piece_kinds public.piece_kind[] default null,
  p_work_package_id uuid default null
) returns table (
  document_id uuid, phase public.fragment_phase, piece_kind public.piece_kind,
  label_number text, label_revision text, label_date date
)
language sql stable security invoker set search_path = '' as $$
  with docs as (
    select d.* from public.document d
    where d.project_id = p_project_id
      and d.imported_at <= p_recorded_at
      and d.phase <> 'reference'
      and (p_phases is null or d.phase = any (p_phases))
      and (p_piece_kinds is null or d.piece_kind = any (p_piece_kinds))
      and (p_work_package_id is null
        or exists (select 1 from public.document_work_package l
          where l.document_id = d.id and l.work_package_id = p_work_package_id)
        or not exists (select 1 from public.document_work_package l where l.document_id = d.id))
  ),
  baseline as (
    select b.document_id, b.effective_on
    from public.baseline_in_force(p_project_id, p_as_of, p_recorded_at) b
  ),
  current_index as (
    select distinct on (v.entry_id) v.entry_id, v.index_label, v.occurred_on
    from public.register_index_event v
    where v.project_id = p_project_id
      and v.kind = 'deposited' and v.created_at <= p_recorded_at and v.occurred_on <= p_as_of
    order by v.entry_id, v.occurred_on desc, v.seq desc
  )
  select d.id, d.phase, d.piece_kind,
    (select r.number from public.piece_reference r
      where r.document_id = d.id and r.recorded_at <= p_recorded_at order by r.seq desc limit 1),
    (select r.index_label from public.piece_reference r
      where r.document_id = d.id and r.recorded_at <= p_recorded_at order by r.seq desc limit 1),
    b.effective_on
  from docs d join baseline b on b.document_id = d.id
  where d.phase = 'contract'
  union all
  select d.id, d.phase, d.piece_kind, c.number, null, b.effective_on
  from docs d join baseline b on b.document_id = d.id
  join public.change_order c on c.document_id = d.id
  where d.phase = 'change_order'
  union all
  select d.id, d.phase, d.piece_kind, d.meeting_number, null, d.meeting_on
  from docs d
  where d.phase = 'site_meeting' and d.meeting_on is not null and d.meeting_on <= p_as_of
  union all
  select d.id, d.phase, d.piece_kind, e.code, d.index_label, x.occurred_on
  from docs d
  join current_index x on x.entry_id = d.register_entry_id and x.index_label = d.index_label
  left join public.register_entry e on e.id = d.register_entry_id
  where d.phase = 'execution'
  union all
  select d.id, d.phase, d.piece_kind, s.document_code, s.revision, r.returned_on
  from docs d
  join lateral (
    select r.* from public.review_return r where r.document_id = d.id
    order by r.created_at desc limit 1
  ) r on true
  join public.submission s on s.id = r.submission_id
  where d.phase = 'review' and (r.returned_on is null or r.returned_on <= p_as_of);
$$;
-- Invoker: row security applies, so it returns only documents the caller reads. The public
-- wrapper below adds the internal-account condition and clamps T to now.
revoke execute on function public.assistant_sources_at from public, anon;
grant execute on function public.assistant_sources_at to authenticated;

/** The sources as the caller reads them: internal accounts only (R43 design review, M4). */
create function public.assistant_sources(
  p_project_id uuid,
  p_as_of date default (now() at time zone 'utc')::date,
  p_recorded_at timestamptz default now(),
  p_phases public.fragment_phase[] default null,
  p_piece_kinds public.piece_kind[] default null,
  p_work_package_id uuid default null
) returns table (
  document_id uuid, phase public.fragment_phase, piece_kind public.piece_kind,
  label_number text, label_revision text, label_date date
)
language sql stable security invoker set search_path = '' as $$
  select s.* from public.assistant_sources_at(p_project_id, p_as_of,
    least(coalesce(p_recorded_at, now()), now()), p_phases, p_piece_kinds, p_work_package_id) s
  where public.access_level(p_project_id) in ('full', 'limited');
$$;

-- 4. The search ----------------------------------------------------------------------------------

/**
 * At most 8 fragments of the sources, read as the caller, matching any word of the question in
 * the document's own language. The question's words are stemmed once, by the document's
 * configuration, and matched as they are (no second stemming). `matched` is the number of
 * distinct words of the question the fragment holds; `p_min_matched` keeps only fragments holding
 * that many; `p_by_coverage` ranks by it before the text rank (the path that sends nothing to a
 * model and so needs closer passages).
 */
create function public.assistant_search(
  p_project_id uuid,
  p_question text,
  p_phases public.fragment_phase[] default null,
  p_piece_kinds public.piece_kind[] default null,
  p_work_package_id uuid default null,
  p_as_of date default (now() at time zone 'utc')::date,
  p_recorded_at timestamptz default now(),
  p_min_matched integer default 1,
  p_by_coverage boolean default false,
  p_limit integer default 8
) returns table (
  fragment_id uuid, document_id uuid, text text, rank real, matched integer,
  phase public.fragment_phase, piece_kind public.piece_kind, piece_kind_label text,
  file_name text, article text, page integer, sheet text, row_number integer,
  label_number text, label_revision text, label_date date
)
language sql stable security invoker set search_path = '' as $$
  with words as (
    select
      array(select distinct w.lexeme
        from unnest(to_tsvector('french'::regconfig, left(p_question, 2000))) w
        where char_length(w.lexeme) > 1) as fr,
      array(select distinct w.lexeme
        from unnest(to_tsvector('english'::regconfig, left(p_question, 2000))) w
        where char_length(w.lexeme) > 1) as en
  ),
  terms as (
    select w.fr, w.en,
      (select to_tsquery('simple'::regconfig, string_agg(quote_literal(l), ' | '))
        from unnest(w.fr) l) as q_fr,
      (select to_tsquery('simple'::regconfig, string_agg(quote_literal(l), ' | '))
        from unnest(w.en) l) as q_en
    from words w
  ),
  sources as (
    select s.* from public.assistant_sources(p_project_id, p_as_of, p_recorded_at, p_phases,
      p_piece_kinds, p_work_package_id) s
  ),
  hits as (
    select f.id, f.document_id, f.text, f.ordinal, f.article as article_number, d.imported_at,
      case d.language when 'english' then ts_rank_cd(f.search_english, t.q_en)
        else ts_rank_cd(f.search, t.q_fr) end as rank,
      case d.language
        when 'english' then cardinality(array(
          select unnest(tsvector_to_array(f.search_english)) intersect select unnest(t.en)))
        else cardinality(array(
          select unnest(tsvector_to_array(f.search)) intersect select unnest(t.fr)))
      end as matched,
      f.phase, d.piece_kind, d.piece_kind_label, d.file_name, f.article, f.page, f.sheet,
      f.row_number, s.label_number, s.label_revision, s.label_date
    from public.fragment f
    join public.document d on d.id = f.document_id and d.project_id = f.project_id
    join sources s on s.document_id = d.id
    cross join terms t
    where f.project_id = p_project_id
      and ((d.language = 'french' and cardinality(t.fr) > 0 and f.search @@ t.q_fr)
        or (d.language = 'english' and cardinality(t.en) > 0 and f.search_english @@ t.q_en))
  ),
  lim as (select least(greatest(p_limit, 1), 8) as n),
  ranked as (
    select h.*, row_number() over (
      order by case when p_by_coverage then h.matched else 0 end desc, h.rank desc, h.imported_at,
        h.document_id, h.ordinal) as rn
    from hits h
    where h.matched >= greatest(p_min_matched, 1)
  ),
  anchors as (
    select r.id, r.document_id, r.article_number, r.rn from ranked r cross join lim
    where r.rn <= lim.n and r.article_number ~ '^[0-9]+(\.[0-9]+)*$'
  ),
  -- A rule and its exception sit in two articles: a fragment of the same piece that names the
  -- article of a passage found ("par dérogation à l'article 8.1") is sent beside it, at most 3,
  -- taking the places of the last passages found, never the place of the one it names.
  others as (
    select f.id, f.document_id, f.text, f.ordinal, f.article as article_number, d.imported_at,
      case d.language when 'english' then ts_rank_cd(f.search_english, t.q_en)
        else ts_rank_cd(f.search, t.q_fr) end as rank,
      case d.language
        when 'english' then cardinality(array(
          select unnest(tsvector_to_array(f.search_english)) intersect select unnest(t.en)))
        else cardinality(array(
          select unnest(tsvector_to_array(f.search)) intersect select unnest(t.fr)))
      end as matched,
      f.phase, d.piece_kind, d.piece_kind_label, d.file_name, f.article, f.page, f.sheet,
      f.row_number, s.label_number, s.label_revision, s.label_date
    from public.fragment f
    join public.document d on d.id = f.document_id and d.project_id = f.project_id
    join sources s on s.document_id = d.id
    cross join terms t
    where f.project_id = p_project_id
      and f.document_id in (select a.document_id from anchors a)
      and f.text ~* '\marticles?\s+[0-9]'
  ),
  named as (
    select distinct on (c.id) c.*, a.rn as parent
    from anchors a
    join others c on c.document_id = a.document_id and c.id <> a.id
    where c.text ~* ('\marticles?\s+' || replace(a.article_number, '.', '\.')
        || '($|[^0-9.]|\.($|[^0-9]))')
      and not exists (
        select 1 from ranked r cross join lim where r.id = c.id and r.rn <= lim.n)
    order by c.id, a.rn
  ),
  extra as (
    select x.* from (
      select n.*, row_number() over (order by n.parent, n.ordinal) as i from named n
    ) x cross join lim
    where x.i <= 3 and x.parent <= lim.n - x.i
  ),
  chosen as (
    select r.id, r.document_id, r.text, r.rank, r.matched, r.phase, r.piece_kind,
      r.piece_kind_label, r.file_name, r.article, r.page, r.sheet, r.row_number, r.label_number,
      r.label_revision, r.label_date, r.rn::numeric as place
    from ranked r cross join lim
    where r.rn <= lim.n - (select count(*) from extra)
    union all
    select e.id, e.document_id, e.text, e.rank, e.matched, e.phase, e.piece_kind,
      e.piece_kind_label, e.file_name, e.article, e.page, e.sheet, e.row_number, e.label_number,
      e.label_revision, e.label_date, e.parent + e.i / 10.0
    from extra e
  )
  select c.id, c.document_id, c.text, c.rank, c.matched, c.phase, c.piece_kind,
    c.piece_kind_label, c.file_name, c.article, c.page, c.sheet, c.row_number, c.label_number,
    c.label_revision, c.label_date
  from chosen c
  order by c.place;
$$;

-- 5. Exchanges -----------------------------------------------------------------------------------

create table public.assistant_exchange (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  asked_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  asked_at timestamptz not null default now(),
  kind text not null check (kind in ('question', 'preset')),
  question text check (question is null or char_length(question) between 1 and 2000),
  register_entry_id uuid references public.register_entry (id) on delete cascade,
  as_of date not null,
  recorded_at timestamptz not null,
  filters jsonb not null default '{}' check (jsonb_typeof(filters) = 'object'),
  status text not null check (status in ('answered', 'not_found', 'error')),
  fixed text[] not null default '{}' check (fixed <@ array['no_opinion']),
  model_called boolean not null,
  model text check (model is null or char_length(model) between 1 and 200),
  prompt_version text not null check (prompt_version ~ '^[a-z]+-[0-9]{1,6}$'),
  passages uuid[] not null default '{}' check (cardinality(passages) <= 8),
  sentences jsonb not null default '[]' check (jsonb_typeof(sentences) = 'array'),
  removed jsonb not null default '[]' check (jsonb_typeof(removed) = 'array'),
  contradictions jsonb not null default '[]' check (jsonb_typeof(contradictions) = 'array'),
  searched jsonb,
  preset jsonb,
  -- The chain of R25 records this digest of the row's content, never the content itself.
  content_digest text not null default '',
  check (model_called = (model is not null)),
  check (kind = 'question' or not model_called),
  check ((kind = 'preset') = (register_entry_id is not null)),
  check ((kind = 'question') = (question is not null)),
  check (status = 'answered' or sentences = '[]'::jsonb)
);
create index assistant_exchange_project on public.assistant_exchange (project_id, seq desc);
create index assistant_exchange_asker on public.assistant_exchange (asked_by, seq desc);

/**
 * Before an exchange is written, as the asker (not definer: the reads go through the asker's own
 * policies): every passage sent is a fragment of the project the asker reads, in the sources of
 * the question's date and filters; every sentence has a citation; every citation is a passage
 * sent, an exact substring of its fragment, of at least 20 letters and digits. The preset
 * question's row is written by its own function, which checks its lines itself.
 */
create function public.assistant_exchange_check() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_sentence jsonb;
  v_citation jsonb;
  v_sentences jsonb := '[]';
  v_citations jsonb;
  v_contradiction jsonb;
  v_end jsonb;
  v_documents uuid[];
  v_text text;
  v_document uuid;
  v_passage text;
  v_phases public.fragment_phase[];
  v_kinds public.piece_kind[];
  v_package uuid;
  v_sources jsonb;
  v_order jsonb;
begin
  -- Asked by a signed-in person, for itself (service role and definer callers included).
  if auth.uid() is null or new.asked_by is distinct from auth.uid() then
    raise exception 'an exchange is asked by a signed-in person only'
      using errcode = 'insufficient_privilege';
  end if;
  if new.recorded_at > now() then
    raise exception 'an exchange cannot be recorded in the future'
      using errcode = 'invalid_parameter_value';
  end if;
  -- The fixed "no opinion" answer is given without any model call (R43 decision M2).
  if 'no_opinion' = any (new.fixed) and new.model_called then
    raise exception 'a no-opinion answer calls no model' using errcode = 'check_violation';
  end if;
  new.asked_at := now();
  if new.kind = 'question' then
    v_phases := array(select jsonb_array_elements_text(coalesce(new.filters -> 'phase', '[]')))
      ::public.fragment_phase[];
    v_kinds := array(select jsonb_array_elements_text(coalesce(new.filters -> 'piece_kind', '[]')))
      ::public.piece_kind[];
    v_package := (new.filters ->> 'work_package_id')::uuid;
    -- The sources of the question as the asker reads them, with the labels the database gives.
    select coalesce(jsonb_object_agg(s.document_id, jsonb_build_object('phase', s.phase,
        'piece', s.piece_kind, 'number', s.label_number, 'revision', s.label_revision,
        'date', s.label_date)), '{}')
      into v_sources
    from public.assistant_sources(new.project_id, new.as_of, new.recorded_at,
      nullif(v_phases, '{}'), nullif(v_kinds, '{}'), v_package) s;
    if exists (
      select 1 from unnest(new.passages) p(id)
      where not exists (
        select 1 from public.fragment f
        where f.id = p.id and f.project_id = new.project_id
          and v_sources ? f.document_id::text)
    ) then
      raise exception 'a passage sent is not a source of this question'
        using errcode = 'insufficient_privilege';
    end if;
    for v_sentence in select * from jsonb_array_elements(new.sentences) loop
      if jsonb_typeof(v_sentence -> 'citations') is distinct from 'array'
        or jsonb_array_length(v_sentence -> 'citations') = 0 then
        raise exception 'a sentence without a citation' using errcode = 'check_violation';
      end if;
      v_citations := '[]';
      for v_citation in select * from jsonb_array_elements(v_sentence -> 'citations') loop
        v_passage := v_citation ->> 'passage';
        if not ((v_citation ->> 'fragment_id')::uuid = any (new.passages)) then
          raise exception 'a citation of a passage not sent' using errcode = 'check_violation';
        end if;
        v_text := null;
        select f.text, f.document_id into v_text, v_document from public.fragment f
        where f.id = (v_citation ->> 'fragment_id')::uuid and f.project_id = new.project_id;
        if v_text is null or v_passage is null or strpos(v_text, v_passage) = 0
          or char_length(regexp_replace(v_passage, '\s', '', 'g')) < 20 then
          raise exception 'a citation that is not an exact passage of its fragment'
            using errcode = 'check_violation';
        end if;
        -- The labels shown beside a citation are the database's, never the writer's (S5).
        v_citations := v_citations || jsonb_build_array(jsonb_build_object(
          'fragment_id', v_citation -> 'fragment_id', 'passage', v_passage,
          'labels', v_sources -> v_document::text, 'document_id', v_document));
      end loop;
      v_sentences := v_sentences || jsonb_build_array(
        jsonb_set(v_sentence, '{citations}', v_citations));
    end loop;
    -- A pair shown as differing names two kept citations of two different documents; the order
    -- of precedence beside it, if any, is the one recorded for the project at T (S5).
    select jsonb_agg(r.piece_kind order by r.rank) into v_order
    from public.precedence_rank r
    where r.order_id = (select o.id from public.precedence_order o
      where o.project_id = new.project_id and o.recorded_at <= new.recorded_at
      order by o.seq desc limit 1);
    for v_contradiction in select * from jsonb_array_elements(new.contradictions) loop
      if v_contradiction ->> 'kind' is null
        or v_contradiction ->> 'kind' not in ('contradiction', 'differing') then
        raise exception 'an unknown kind of difference' using errcode = 'check_violation';
      end if;
      v_documents := '{}';
      foreach v_end in array array[v_contradiction -> 'a', v_contradiction -> 'b'] loop
        if jsonb_typeof(v_end) is distinct from 'array' or jsonb_array_length(v_end) <> 2
          or jsonb_typeof(v_end -> 0) <> 'number' or jsonb_typeof(v_end -> 1) <> 'number'
          or (v_end ->> 0)::int < 0 or (v_end ->> 1)::int < 0
          or v_sentences -> (v_end ->> 0)::int -> 'citations' -> (v_end ->> 1)::int is null then
          raise exception 'a difference between citations that are not kept'
            using errcode = 'check_violation';
        end if;
        v_documents := v_documents || ((v_sentences -> (v_end ->> 0)::int -> 'citations'
          -> (v_end ->> 1)::int ->> 'document_id')::uuid);
      end loop;
      if v_documents[1] = v_documents[2] then
        raise exception 'a difference within one document' using errcode = 'check_violation';
      end if;
      if jsonb_typeof(v_contradiction -> 'precedence') is not null
        and jsonb_typeof(v_contradiction -> 'precedence') <> 'null'
        and (v_order is null or v_contradiction -> 'precedence' <> v_order) then
        raise exception 'an order of precedence that is not the recorded one'
          using errcode = 'check_violation';
      end if;
    end loop;
    -- The document of each citation served the checks only.
    select coalesce(jsonb_agg(jsonb_set(x.s, '{citations}', (
        select coalesce(jsonb_agg(c - 'document_id' order by n), '[]')
        from jsonb_array_elements(x.s -> 'citations') with ordinality c(c, n)))
      order by x.i), '[]')
      into new.sentences
    from jsonb_array_elements(v_sentences) with ordinality x(s, i);
  end if;
  new.content_digest := encode(sha256(convert_to(jsonb_build_object(
    'question', new.question, 'register_entry_id', new.register_entry_id, 'as_of', new.as_of,
    'recorded_at', new.recorded_at, 'filters', new.filters, 'status', new.status,
    'fixed', new.fixed, 'model', new.model, 'prompt_version', new.prompt_version,
    'passages', new.passages, 'sentences', new.sentences, 'removed', new.removed,
    'contradictions', new.contradictions, 'searched', new.searched, 'preset', new.preset
  )::text, 'UTF8')), 'hex');
  return new;
end;
$$;
revoke execute on function public.assistant_exchange_check from public, anon, authenticated;

create trigger assistant_exchange_check before insert on public.assistant_exchange
  for each row execute function public.assistant_exchange_check();
create trigger assistant_exchange_refuse_update before update on public.assistant_exchange
  for each row execute function public.refuse_update();
create trigger assistant_exchange_refuse_delete before delete on public.assistant_exchange
  for each row execute function public.refuse_delete();
create trigger assistant_exchange_refuse_truncate before truncate on public.assistant_exchange
  for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.assistant_exchange
  for each row execute function public.audit_row();
alter table public.assistant_exchange enable row level security;
create policy second_factor on public.assistant_exchange as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- A free question is asked by an internal account of the project, for itself.
create policy assistant_exchange_insert on public.assistant_exchange for insert to authenticated
  with check (asked_by = (select auth.uid()) and kind = 'question'
    and (project_id in (select public.full_projects())
      or project_id in (select public.limited_projects())));
-- Read by the asker while still a member, and by the project's auditors (R5b).
create policy assistant_exchange_select on public.assistant_exchange for select to authenticated
  using ((asked_by = (select auth.uid()) and (project_id in (select public.member_projects())
      or project_id in (select public.external_projects())))
    or public.has_role(project_id,
      array['administrator', 'compliance_officer']::public.project_role[]));
revoke all on public.assistant_exchange from anon, authenticated;
revoke all on sequence public.assistant_exchange_seq_seq from anon, authenticated;
grant select on public.assistant_exchange to authenticated;
grant insert (project_id, kind, question, as_of, recorded_at, filters, status, fixed,
  model_called, model, prompt_version, passages, sentences, removed, contradictions, searched)
  on public.assistant_exchange to authenticated;
revoke insert, update, delete, truncate on public.assistant_exchange from service_role;

-- 6. The preset question -------------------------------------------------------------------------

/**
 * "Which requirements of the contract and of its change orders apply to this document?", asked
 * on a register entry at date X as recorded at T. Deterministic, no model. Computed with every
 * right (the applicable version is the same whoever asks), shown with the caller's: a line whose
 * passage the caller does not read is counted as withheld, never shown in an older form. Lines:
 * the validated requirements of the entry's work package, and the common ones (marked), whose
 * latest concern lists the entry's kind, at their version that applies at (X, T), cited from a
 * contract piece or change order in the baseline in force then, grouped by that source; an
 * amended line under its change order with its effective date (withheld from a design office,
 * R11 D5). Requirements left out are counted: no kind set, cited only from a clause, source out
 * of the baseline. A design office asks only on an entry of its order (R13).
 */
create function public.assistant_preset(
  p_entry_id uuid,
  p_as_of date default (now() at time zone 'utc')::date,
  p_recorded_at timestamptz default now()
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  e public.register_entry;
  v_level text;
  v_at timestamptz := least(coalesce(p_recorded_at, now()), now());
  v_as_of date := coalesce(p_as_of, (now() at time zone 'utc')::date);
  v_lines jsonb := '[]';
  v_groups jsonb;
  v_no_kind integer := 0;
  v_clause integer := 0;
  v_out integer := 0;
  v_withheld integer := 0;
  v_preset jsonb;
  v_searched jsonb;
  v_id uuid;
  r record;
begin
  perform public.require_aal2();
  select * into e from public.register_entry where id = p_entry_id;
  if e.id is null or not public.can_read_entry(p_entry_id) then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
  v_level := public.access_level(e.project_id);
  if v_level = 'external' and not exists (
      select 1 from public.party_order_entry o
      where o.entry_id = p_entry_id and o.party_id = public.my_party(e.project_id)) then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
  -- An external party reads the baseline as it stands, never a past one (R43 review, S3).
  if v_level = 'external' then
    v_as_of := (now() at time zone 'utc')::date;
    v_at := now();
  end if;

  for r in
    select q.id as requirement_id, q.work_package_id is null as common,
      (select c.kinds from public.requirement_concern c
        where c.requirement_id = q.id order by c.seq desc limit 1) as kinds,
      v.id as version_id, v.status, v.text, v.passage, v.fragment_id, v.cause,
      v.change_order_id, f.document_id, s.phase, s.label_number, s.label_revision, s.label_date
    from public.requirement q
    left join public.requirement_version v
      on v.id = public.requirement_version_applicable(q.id, v_as_of, v_at)
    left join public.fragment f on f.id = v.fragment_id
    left join public.assistant_sources_at(e.project_id, v_as_of, v_at,
      array['contract', 'change_order']::public.fragment_phase[]) s
      on s.document_id = f.document_id
    where q.project_id = e.project_id
      and (q.work_package_id = e.work_package_id or q.work_package_id is null)
    order by q.id
  loop
    continue when r.status is distinct from 'validated';
    if r.kinds is null then
      v_no_kind := v_no_kind + 1;
      continue;
    end if;
    continue when not (e.kind = any (r.kinds));
    if r.fragment_id is null then
      v_clause := v_clause + 1;
      continue;
    end if;
    if r.phase is null then
      v_out := v_out + 1;
      continue;
    end if;
    if not public.can_read_document(r.document_id) then
      v_withheld := v_withheld + 1;
      continue;
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'requirement_id', r.requirement_id, 'version_id', r.version_id, 'common', r.common,
      'text', r.text, 'fragment_id', r.fragment_id, 'passage', r.passage,
      'document_id', r.document_id, 'phase', r.phase,
      'number', r.label_number, 'revision', r.label_revision,
      'date', case when r.phase = 'change_order' and v_level = 'external' then null
        else r.label_date end,
      'change_order', r.phase = 'change_order'));
  end loop;

  select coalesce(jsonb_agg(g.grp order by g.ord), '[]') into v_groups from (
    select jsonb_build_object(
      'document_id', l ->> 'document_id', 'phase', l ->> 'phase', 'number', l -> 'number',
      'revision', l -> 'revision', 'date', l -> 'date',
      'change_order', (l ->> 'change_order')::boolean,
      'lines', jsonb_agg(jsonb_build_object('requirement_id', l -> 'requirement_id',
        'version_id', l -> 'version_id', 'common', l -> 'common', 'text', l -> 'text',
        'fragment_id', l -> 'fragment_id', 'passage', l -> 'passage')
        order by l ->> 'requirement_id')) as grp,
      min(case l ->> 'phase' when 'contract' then 0 else 1 end) as ord
    from jsonb_array_elements(v_lines) l
    group by l ->> 'document_id', l ->> 'phase', l -> 'number', l -> 'revision', l -> 'date',
      l ->> 'change_order'
  ) g;

  v_preset := jsonb_build_object('entry_kind', e.kind, 'groups', v_groups,
    'withheld', v_withheld, 'excluded', jsonb_build_object('no_kind', v_no_kind,
      'clause_only', v_clause, 'out_of_baseline', v_out));
  -- What was searched: the contract pieces and change orders in force that the caller reads. The
  -- person set no filter: the phases are those of the question itself, not a filter.
  v_searched := jsonb_build_object('filters', jsonb_build_object('phase', '[]'::jsonb,
      'piece_kind', '[]'::jsonb, 'work_package_id', null),
    'pieces', coalesce((select jsonb_agg(s.document_id order by s.document_id)
      from public.assistant_sources_at(e.project_id, v_as_of, v_at,
        array['contract', 'change_order']::public.fragment_phase[]) s
      where public.can_read_document(s.document_id)), '[]'::jsonb),
    'undated_minutes', 0);
  insert into public.assistant_exchange (project_id, asked_by, kind, register_entry_id, as_of,
    recorded_at, status, model_called, prompt_version, searched, preset)
  values (e.project_id, auth.uid(), 'preset', p_entry_id, v_as_of, v_at,
    -- A list held back from the caller is not "nothing applies": it says how many it withholds.
    case when jsonb_array_length(v_lines) > 0 or v_withheld > 0 then 'answered'
      else 'not_found' end,
    false, 'preset-1', v_searched, v_preset)
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.record_piece_reference, public.set_requirement_concern,
  public.assistant_sources, public.assistant_search, public.assistant_preset from public, anon;
grant execute on function public.record_piece_reference, public.set_requirement_concern,
  public.assistant_sources, public.assistant_search, public.assistant_preset to authenticated;

-- 7. Not validated: feedback and the sampled audit (R5a, R5b) -------------------------------------

insert into public.validation_subject (kind, key, version, enabled) values
  ('feature', 'assistant', 1, true),
  ('feature', 'assistant_preset', 1, true);

do $$
declare
  v_def text;
  v_else constant text := E'    else\n      raise exception ';
begin
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if position('''assistant_exchange''' in v_def) = 0 then
    if position(v_else || '''no scope rule' in v_def) = 0 then
      raise exception 'require_scope_of: expected its else branch';
    end if;
    execute replace(v_def, v_else || '''no scope rule', E'    when \'assistant_exchange\' then\n'
      || E'      select x.project_id, true\n'
      || E'      into v_project, v_ok\n'
      || E'      from public.assistant_exchange x\n'
      || E'      where x.id = p_id and ((x.asked_by = auth.uid()\n'
      || E'        and public.access_level(x.project_id) is not null)\n'
      || E'        or public.may_audit(x.project_id));\n'
      || v_else || '''no scope rule');
  end if;

  v_def := pg_get_functiondef('public.send_feedback(public.result_kind, uuid, '
    'public.feedback_category, text)'::regprocedure);
  if position('''assistant_exchange''' in v_def) = 0 then
    if position(v_else || '''result not found' in v_def) = 0 then
      raise exception 'send_feedback: expected its else branch';
    end if;
    execute replace(v_def, v_else || '''result not found',
      E'    when \'assistant_exchange\' then\n'
      || E'      select x.project_id, case x.kind when \'preset\' then \'assistant_preset\' '
      || E'else \'assistant\' end, public.prompt_number(x.prompt_version)\n'
      || E'      into v_project, v_key, v_version\n'
      || E'      from public.assistant_exchange x\n'
      || E'      where x.id = p_subject_id and x.status <> \'error\';\n'
      || v_else || '''result not found');
  end if;
end;
$$;

-- Same body as 20261229100100, plus the assistant's answers to free questions: "not found" in
-- its own stratum, an answer with the fixed "no opinion" sentence as other, an answer as a
-- finding. Errors and the deterministic preset question are not drawn.
create or replace function public.audit_population(
  p_project_id uuid, p_period_start timestamptz, p_period_end timestamptz
) returns table (
  result_kind public.result_kind, result_id uuid, subject_kind public.subject_kind,
  subject_key text, subject_version integer, stratum public.audit_stratum
)
language sql stable security definer set search_path = '' as $$
  select 'check_result'::public.result_kind, r.id, s.kind, s.key, s.version,
    case public.displayed_check_state(r.state::text, r.rule, r.rule_version)
      when 'violated' then 'finding' when 'possible_gap' then 'finding'
      when 'satisfied' then 'no_gap' when 'not_shown_fire_safety' then 'no_gap'
      else 'other'
    end::public.audit_stratum
  from public.check_result r
  join public.validation_subject s on s.rule = r.rule and s.version = r.rule_version and s.enabled
  where r.project_id = p_project_id
    and r.created_at >= p_period_start and r.created_at < p_period_end
  union all
  select 'assessment'::public.result_kind, a.id, s.kind, s.key, s.version,
    case a.contract_status
      when 'in_scope' then 'no_gap' when 'undetermined' then 'other' else 'finding'
    end::public.audit_stratum
  from public.assessment a
  join public.validation_subject s on s.kind = 'feature' and s.key = 'assessment'
    and s.version = public.prompt_number(a.prompt_version) and s.enabled
  where a.project_id = p_project_id and a.origin = 'llm'
    and a.created_at >= p_period_start and a.created_at < p_period_end
  union all
  select 'requirement_version'::public.result_kind, v.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.requirement_version v
  join public.validation_subject s on s.kind = 'feature' and s.key = 'requirement_proposal'
    and s.version = public.prompt_number(v.prompt_version) and s.enabled
  where v.project_id = p_project_id and v.origin = 'llm'
    and v.created_at >= p_period_start and v.created_at < p_period_end
  union all
  select 'intake_file'::public.result_kind, i.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.intake_file i
  join public.validation_subject s on s.kind = 'feature' and s.key = 'piece_classification'
    and s.version = public.prompt_number(i.prompt_version) and s.enabled
  where i.project_id = p_project_id and i.origin = 'model'
    and i.created_at >= p_period_start and i.created_at < p_period_end
  union all
  select 'datasheet_row'::public.result_kind, x.id, s.kind, s.key, s.version,
    case when x.flag = 'within' then 'no_gap' when x.flag = 'to_compare' then 'other'
      else 'finding' end::public.audit_stratum
  from public.datasheet_row x
  join public.datasheet_comparison c on c.id = x.comparison_id
  join public.validation_subject s on s.kind = 'feature' and s.key = 'datasheet_comparison'
    and s.version = public.prompt_number(c.prompt_version) and s.enabled
  where x.project_id = p_project_id
    and c.created_at >= p_period_start and c.created_at < p_period_end
  union all
  select 'interface_item_version'::public.result_kind, v.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.interface_item_version v
  join public.validation_subject s on s.kind = 'feature' and s.key = 'interface_proposal'
    and s.version = public.prompt_number(v.prompt_version) and s.enabled
  where v.project_id = p_project_id and v.origin = 'llm'
    and v.decided_at >= p_period_start and v.decided_at < p_period_end
  union all
  select 'assistant_exchange'::public.result_kind, x.id, s.kind, s.key, s.version,
    case when x.status = 'not_found' then 'not_found'
      when 'no_opinion' = any (x.fixed) then 'other'
      else 'finding' end::public.audit_stratum
  from public.assistant_exchange x
  join public.validation_subject s on s.kind = 'feature' and s.key = 'assistant'
    and s.version = public.prompt_number(x.prompt_version) and s.enabled
  where x.project_id = p_project_id and x.kind = 'question' and x.status <> 'error'
    and x.asked_at >= p_period_start and x.asked_at < p_period_end;
$$;
