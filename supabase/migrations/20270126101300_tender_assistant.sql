-- R92b (docs/ROADMAP.md, version 1.8): the offer as a source group of the assistant (R43).
--
-- A question may include the offer, off by default for each question and offered only while
-- the deployment's setting of R90 is on. An exchange that used it is kept apart from the others,
-- in a table of the tender file: read by its asker while that account reads the tender file, and
-- by the project's administrators. Its citations of a tender fragment are labelled by the
-- database ("offer", the piece's standing, its file and date), never by the writer, and are exact
-- passages of the fragment, as a citation of a contract fragment is. Inserted rows only.
--
-- 1. tender_assistant_search: the tender fragments a question finds, read under the caller's
--    rights (an account that does not read the tender file finds nothing).
-- 2. tender_assistant_exchange and the trigger that checks it: the contract passages as R43's
--    trigger checks them, the tender passages and their labels, the setting of R90.
-- 3. Feedback on an answer (R5a), from its asker or an account that audits the tender file.

-- 1. The search -------------------------------------------------------------------------------------

/**
 * The fragments of the tender file a question finds, as `assistant_search` finds contract
 * fragments: the question's words in the piece's language, the passages that hold the most of
 * them first. Under the caller's rights: the row policies of the tender file decide what it reads.
 * The quotes of suppliers and subcontractors are left out: the source group is the offer itself,
 * and setting suppliers' quotes side by side is excluded (D3). The fragment's place in its piece
 * is returned so that the server masks an amount split with a neighbour.
 */
create function public.tender_assistant_search(p_project_id uuid, p_question text,
  p_min_matched integer default 1, p_limit integer default 4)
returns table (fragment_id uuid, piece_id uuid, ordinal integer, text text, matched integer,
  rank real, file_name text, standing public.tender_standing, dated_on date,
  kind public.tender_kind, piece_kind public.piece_kind, row_number integer)
language sql stable security invoker set search_path = '' as $$
  with words as (
    select
      array(select distinct w.lexeme
        from unnest(to_tsvector('french'::regconfig, left(p_question, 2000))) w
        where char_length(w.lexeme) > 1) as fr,
      array(select distinct w.lexeme
        from unnest(to_tsvector('english'::regconfig, left(p_question, 2000))) w
        where char_length(w.lexeme) > 1) as en
  ), terms as (
    select w.fr, w.en,
      (select to_tsquery('simple'::regconfig, string_agg(quote_literal(l), ' | '))
        from unnest(w.fr) l) as q_fr,
      (select to_tsquery('simple'::regconfig, string_agg(quote_literal(l), ' | '))
        from unnest(w.en) l) as q_en
    from words w
  ), read as (
    select f.id, f.piece_id, f.text, f.ordinal, p.file_name, p.dated_on, p.kind, p.seq,
      p.piece_kind, f.row_number,
      case p.language when 'english' then to_tsvector('english'::regconfig, f.text)
        else to_tsvector('french'::regconfig, f.text) end as search,
      p.language
    from public.tender_fragment f
    join public.tender_piece p on p.id = f.piece_id and p.project_id = f.project_id
    where f.project_id = p_project_id
      and p.kind not in ('supplier_quote', 'subcontractor_quote')
  ), hits as (
    select r.id, r.piece_id, r.text, r.ordinal, r.file_name, r.dated_on, r.kind, r.seq,
      r.piece_kind, r.row_number,
      case r.language when 'english' then ts_rank_cd(r.search, t.q_en)
        else ts_rank_cd(r.search, t.q_fr) end as rank,
      cardinality(array(select unnest(tsvector_to_array(r.search))
        intersect select unnest(case r.language when 'english' then t.en else t.fr end)))
        as matched
    from read r cross join terms t
    where (r.language = 'english' and cardinality(t.en) > 0 and r.search @@ t.q_en)
      or (r.language <> 'english' and cardinality(t.fr) > 0 and r.search @@ t.q_fr)
  )
  select h.id, h.piece_id, h.ordinal, h.text, h.matched, h.rank, h.file_name,
    coalesce((select s.standing from public.tender_piece_standing s
      where s.piece_id = h.piece_id order by s.seq desc limit 1), 'internal'),
    h.dated_on, h.kind, h.piece_kind, h.row_number
  from hits h
  where h.matched >= greatest(p_min_matched, 1)
  order by h.matched desc, h.rank desc, h.seq, h.ordinal
  limit least(greatest(p_limit, 1), 4);
$$;

-- 2. The exchanges that used the offer --------------------------------------------------------------

create table public.tender_assistant_exchange (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  asked_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  asked_at timestamptz not null default now(),
  question text not null check (char_length(question) between 1 and 2000),
  as_of date not null,
  recorded_at timestamptz not null,
  filters jsonb not null default '{}' check (jsonb_typeof(filters) = 'object'),
  status text not null check (status in ('answered', 'not_found', 'error')),
  fixed text[] not null default '{}' check (fixed <@ array['no_opinion']),
  model_called boolean not null,
  model text check (model is null or char_length(model) between 1 and 200),
  prompt_version text not null check (prompt_version ~ '^[a-z]+-[0-9]{1,6}$'),
  -- The contract fragments sent, as R43 sends them, and the tender fragments sent beside them.
  passages uuid[] not null default '{}' check (cardinality(passages) <= 8),
  tender_passages uuid[] not null default '{}' check (cardinality(tender_passages) <= 4),
  sentences jsonb not null default '[]' check (jsonb_typeof(sentences) = 'array'),
  removed jsonb not null default '[]' check (jsonb_typeof(removed) = 'array'),
  contradictions jsonb not null default '[]' check (jsonb_typeof(contradictions) = 'array'),
  searched jsonb,
  check (model_called = (model is not null)),
  check (status = 'answered' or sentences = '[]'::jsonb),
  -- The answer to a question asking for a verdict quotes the contract's sources only.
  check (not 'no_opinion' = any (fixed) or tender_passages = '{}')
);
create index tender_assistant_exchange_asker on public.tender_assistant_exchange
  (project_id, asked_by, seq desc);

/**
 * Checks an exchange that used the offer before it is stored, under the asker's own rights: the
 * contract passages are sources of the question (as R43's trigger reads them), the tender passages
 * fragments of the project the asker reads; each citation names one passage sent, and its passage
 * is an exact span of that fragment of at least twenty letters; the labels are the database's. A
 * difference is named between two contract citations of two documents only: the offer is never
 * set against the contract as one piece against another.
 */
create function public.tender_assistant_exchange_check() returns trigger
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
  v_labels jsonb;
  v_phases public.fragment_phase[];
  v_kinds public.piece_kind[];
  v_package uuid;
  v_sources jsonb;
  v_order jsonb;
begin
  if auth.uid() is null or new.asked_by is distinct from auth.uid()
      or not coalesce(public.reads_tender(new.project_id), false) then
    raise exception 'an exchange with the offer is asked by a reader of the tender file, for itself'
      using errcode = 'insufficient_privilege';
  end if;
  if new.recorded_at > now() then
    raise exception 'an exchange cannot be recorded in the future'
      using errcode = 'invalid_parameter_value';
  end if;
  if 'no_opinion' = any (new.fixed) and new.model_called then
    raise exception 'a no-opinion answer calls no model' using errcode = 'check_violation';
  end if;
  -- Dated under the lock of the register's writes, which a campaign of the sampled audit takes
  -- before it takes its instant: an exchange is wholly before a draw or wholly after it.
  perform pg_advisory_xact_lock(hashtextextended('tender_items:' || new.project_id::text, 0));
  new.asked_at := clock_timestamp();
  v_phases := array(select jsonb_array_elements_text(coalesce(new.filters -> 'phase', '[]')))
    ::public.fragment_phase[];
  v_kinds := array(select jsonb_array_elements_text(coalesce(new.filters -> 'piece_kind', '[]')))
    ::public.piece_kind[];
  v_package := (new.filters ->> 'work_package_id')::uuid;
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
      where f.id = p.id and f.project_id = new.project_id and v_sources ? f.document_id::text)
  ) or exists (
    select 1 from unnest(new.tender_passages) x(id)
    where not exists (
      select 1 from public.tender_fragment f
      join public.tender_piece p on p.id = f.piece_id
      where f.id = x.id and f.project_id = new.project_id
        -- The offer itself: never a supplier's or subcontractor's quote (D3).
        and p.kind not in ('supplier_quote', 'subcontractor_quote'))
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
      v_text := null;
      if (v_citation ? 'fragment_id') = (v_citation ? 'tender_fragment_id') then
        raise exception 'a citation names one fragment, of the contract or of the offer'
          using errcode = 'check_violation';
      elsif v_citation ? 'fragment_id' then
        if not coalesce((v_citation ->> 'fragment_id')::uuid = any (new.passages), false) then
          raise exception 'a citation of a passage not sent' using errcode = 'check_violation';
        end if;
        select f.text, f.document_id into v_text, v_document from public.fragment f
        where f.id = (v_citation ->> 'fragment_id')::uuid and f.project_id = new.project_id;
        v_labels := v_sources -> v_document::text;
      else
        if not coalesce((v_citation ->> 'tender_fragment_id')::uuid = any (new.tender_passages),
            false) then
          raise exception 'a citation of a passage not sent' using errcode = 'check_violation';
        end if;
        select f.text, f.piece_id,
          jsonb_build_object('phase', 'offer',
            'piece', coalesce((select s.standing from public.tender_piece_standing s
              where s.piece_id = p.id order by s.seq desc limit 1), 'internal'),
            'number', p.file_name, 'revision', null, 'date', p.dated_on)
          into v_text, v_document, v_labels
        from public.tender_fragment f join public.tender_piece p on p.id = f.piece_id
        where f.id = (v_citation ->> 'tender_fragment_id')::uuid
          and f.project_id = new.project_id
          and p.kind not in ('supplier_quote', 'subcontractor_quote');
      end if;
      if v_text is null or v_passage is null or strpos(v_text, v_passage) = 0
        or char_length(regexp_replace(v_passage, '\s', '', 'g')) < 20 then
        raise exception 'a citation that is not an exact passage of its fragment'
          using errcode = 'check_violation';
      end if;
      -- The labels shown beside a citation are the database's, never the writer's.
      v_citations := v_citations || jsonb_build_array(
        jsonb_build_object('passage', v_passage, 'labels', v_labels, 'document_id', v_document)
        || case when v_citation ? 'fragment_id'
          then jsonb_build_object('fragment_id', v_citation -> 'fragment_id')
          else jsonb_build_object('tender_fragment_id', v_citation -> 'tender_fragment_id',
            'offer', true) end);
    end loop;
    v_sentences := v_sentences || jsonb_build_array(
      jsonb_set(v_sentence, '{citations}', v_citations));
  end loop;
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
        or v_sentences -> (v_end ->> 0)::int -> 'citations' -> (v_end ->> 1)::int is null
        or v_sentences -> (v_end ->> 0)::int -> 'citations' -> (v_end ->> 1)::int ? 'offer' then
        raise exception 'a difference between citations that are not kept contract citations'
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
  return new;
end;
$$;
revoke execute on function public.tender_assistant_exchange_check
  from public, anon, authenticated, service_role;

create trigger tender_assistant_exchange_check before insert on public.tender_assistant_exchange
for each row execute function public.tender_assistant_exchange_check();
-- The setting of R90: no exchange with the offer while it is off (AR124), whether or not a model
-- was called, since the source group is offered only while it is on.
create trigger tender_model_guard before insert on public.tender_assistant_exchange
for each row execute function public.tender_model_guard();
create trigger tender_assistant_exchange_refuse_update before update
  on public.tender_assistant_exchange for each row execute function public.refuse_update();
create trigger tender_assistant_exchange_refuse_delete before delete
  on public.tender_assistant_exchange for each row execute function public.refuse_delete();
create trigger tender_assistant_exchange_refuse_truncate before truncate
  on public.tender_assistant_exchange for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.tender_assistant_exchange
for each row execute function public.audit_row();

alter table public.tender_assistant_exchange enable row level security;
revoke all on public.tender_assistant_exchange from public, anon, authenticated, service_role;
revoke all on sequence public.tender_assistant_exchange_seq_seq
  from public, anon, authenticated, service_role;
grant select on public.tender_assistant_exchange to authenticated;
grant insert (project_id, question, as_of, recorded_at, filters, status, fixed, model_called,
  model, prompt_version, passages, tender_passages, sentences, removed, contradictions, searched)
  on public.tender_assistant_exchange to authenticated;

-- Read by its asker while that account reads the tender file, and by the accounts that audit the
-- tender file (R89b): the administrators, and the regulatory officers who read it.
create policy tender_assistant_exchange_select on public.tender_assistant_exchange
for select to authenticated using (
  (asked_by = (select auth.uid()) and project_id in (select public.tender_projects()))
  or public.audits_tender(project_id)
);
create policy tender_assistant_exchange_insert on public.tender_assistant_exchange
for insert to authenticated with check (
  asked_by = (select auth.uid()) and project_id in (select public.tender_projects())
);
create policy second_factor on public.tender_assistant_exchange as restrictive
to authenticated using ((select public.require_aal2())) with check ((select public.require_aal2()));

revoke execute on function public.tender_assistant_search
  from public, anon, authenticated, service_role;
grant execute on function public.tender_assistant_search to authenticated;

-- 3. Feedback (R5a) ---------------------------------------------------------------------------------

insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'tender_assistant', 1, false, true);

do $$
declare
  v_def text;
  v_old constant text := E'    when \'tender_quote_row\' then\n';
  v_scope constant text := E'    when \'tender_finding\' then\n      return;';
  v_export constant text :=
    E'f.subject_kind::text not in (\'tender_finding\', \'tender_item\', \'tender_quote_row\')';
begin
  v_def := pg_get_functiondef('public.send_feedback(public.result_kind, uuid, public.feedback_category, text)'::regprocedure);
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'send_feedback: expected its tender_quote_row branch, once';
  end if;
  -- On an answer, from its asker while that account reads the tender file, or from an account
  -- that audits the tender file; an answer that failed is not a result.
  execute replace(v_def, v_old,
    E'    when \'tender_assistant_exchange\' then\n'
    || E'      select x.project_id, \'tender_assistant\', public.prompt_number(x.prompt_version)\n'
    || E'      into v_project, v_key, v_version\n'
    || E'      from public.tender_assistant_exchange x\n'
    || E'      where x.id = p_subject_id and x.status <> \'error\'\n'
    || E'        and ((x.asked_by = auth.uid()\n'
    || E'            and public.account_reads_tender(x.project_id, auth.uid()))\n'
    || E'          or public.audits_tender(x.project_id));\n'
    || v_old);
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if (length(v_def) - length(replace(v_def, v_scope, ''))) / length(v_scope) <> 1 then
    raise exception 'require_scope_of: expected its tender_finding branch, once';
  end if;
  execute replace(v_def, v_scope,
    E'    when \'tender_assistant_exchange\' then\n      return;\n' || v_scope);
  v_def := pg_get_functiondef('public.feedback_export(uuid, boolean)'::regprocedure);
  if (length(v_def) - length(replace(v_def, v_export, ''))) / length(v_export) <> 2 then
    raise exception 'feedback_export: expected its two exclusions of the tender file';
  end if;
  execute replace(v_def, v_export,
    E'f.subject_kind::text not in (\'tender_finding\', \'tender_item\', \'tender_quote_row\',\n'
    || E'      \'tender_assistant_exchange\')');
end;
$$;

drop policy feedback_tender on public.feedback;
create policy feedback_tender on public.feedback as restrictive for select to authenticated
  using (subject_kind::text not in ('tender_finding', 'tender_item', 'tender_quote_row',
      'tender_assistant_exchange')
    or project_id in (select public.tender_projects()));

-- 4. The sampled audit (R5b, R89b) -------------------------------------------------------------------

-- An answer of the assistant that used the offer is drawn by the sampled audit of the tender
-- file, as R43's answers are drawn by the audit of R5b: an answer that cites something in
-- `finding`, an answer that found nothing in `no_gap` (where a miss hides: a person judges
-- whether the sources held an answer), the fixed "no opinion" answer in `other`. An answer that
-- failed is not a result. The subject is the feature `tender_assistant` under the number of the
-- exchange's prompt version. An exchange is dated under the lock of the register's writes (its
-- check above), which a draw takes before its instant: it is wholly before a draw or after it.

alter table public.tender_assistant_exchange
  add constraint tender_assistant_exchange_id_project_id_key unique (id, project_id);

alter table public.tender_sampled_audit_stratum
  drop constraint tender_sampled_audit_stratum_no_gap_check,
  add constraint tender_sampled_audit_stratum_no_gap_check
    check (stratum <> 'no_gap' or subject_key in ('tender_offer_items', 'tender_assistant'));

alter table public.tender_sampled_audit_item
  add column exchange_id uuid,
  drop constraint tender_sampled_audit_item_one_result_check,
  add constraint tender_sampled_audit_item_one_result_check
    check (num_nonnulls(finding_id, offer_item_id, scan_id, exchange_id) = 1
      and ((finding_id is null) = (subject_key in ('tender_offer_items', 'tender_assistant')))
      and ((exchange_id is null) = (subject_key <> 'tender_assistant'))
      and (offer_item_id is null or stratum = 'finding')
      and (scan_id is null or stratum in ('no_gap', 'other'))
      and (finding_id is null or stratum in ('finding', 'other'))),
  add constraint tender_sampled_audit_item_exchange_fkey
    foreign key (exchange_id, project_id)
    references public.tender_assistant_exchange (id, project_id) on delete cascade,
  add constraint tender_sampled_audit_item_audit_id_exchange_id_key unique (audit_id, exchange_id);

drop function public.tender_audit_population(uuid, timestamptz, timestamptz);

/**
 * What a campaign of the tender file draws from, recorded in [start, end): the findings of the
 * project's enabled passes (R89b, R91), the items a model proposed and the fragments it kept
 * nothing of (R90b), as before; and the answers of the assistant that used the offer (R92b),
 * dated by the instant they were asked. Exactly one of the four identifiers is set on a row.
 */
create function public.tender_audit_population(
  p_project_id uuid, p_period_start timestamptz, p_period_end timestamptz
) returns table (
  finding_id uuid, offer_item_id uuid, scan_id uuid, exchange_id uuid,
  subject_kind public.subject_kind, subject_key text, subject_version integer,
  stratum public.audit_stratum
)
language sql stable security definer set search_path = '' as $$
  select x.id, null::uuid, null::uuid, null::uuid, s.kind, s.key, s.version,
    (case when x.informative then 'other' else 'finding' end)::public.audit_stratum
  from (
    select distinct on (f.kind, f.object_key, f.finding_key)
      f.id, f.pass, f.informative, f.reading_id
    from public.tender_finding f
    where f.project_id = p_project_id
    order by f.kind, f.object_key, f.finding_key, f.seq
  ) x
  join public.tender_reading r on r.id = x.reading_id
  join public.validation_subject s on s.kind = 'feature'
    and s.key = 'tender_' || x.pass::text
    and s.version = public.tender_finding_subject_version(x.id) and s.enabled
  where r.recorded_at >= p_period_start and r.recorded_at < p_period_end
  union all
  select null::uuid, i.id, null::uuid, null::uuid, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.tender_item i
  join public.tender_item_scan c on c.call_id = i.call_id
  join public.validation_subject s on s.kind = 'feature' and s.key = 'tender_offer_items'
    and s.version = public.prompt_number(c.prompt_version) and s.enabled
  where i.project_id = p_project_id and i.origin = 'llm'
    and c.created_at >= p_period_start and c.created_at < p_period_end
  union all
  select null::uuid, null::uuid, c.id, null::uuid, s.kind, s.key, s.version,
    (case c.outcome when 'none' then 'no_gap' else 'other' end)::public.audit_stratum
  from public.tender_item_scan c
  join public.validation_subject s on s.kind = 'feature' and s.key = 'tender_offer_items'
    and s.version = public.prompt_number(c.prompt_version) and s.enabled
  where c.project_id = p_project_id
    and c.outcome in ('none', 'refused') and c.known = 0
    and c.created_at >= p_period_start and c.created_at < p_period_end
  union all
  select null::uuid, null::uuid, null::uuid, x.id, s.kind, s.key, s.version,
    (case when 'no_opinion' = any (x.fixed) then 'other'
      when x.status = 'not_found' then 'no_gap'
      else 'finding' end)::public.audit_stratum
  from public.tender_assistant_exchange x
  join public.validation_subject s on s.kind = 'feature' and s.key = 'tender_assistant'
    and s.version = public.prompt_number(x.prompt_version) and s.enabled
  where x.project_id = p_project_id and x.status <> 'error'
    and x.asked_at >= p_period_start and x.asked_at < p_period_end;
$$;
revoke execute on function public.tender_audit_population
  from public, anon, authenticated, service_role;

/**
 * Draws a campaign over the tender file, as R90b draws it, the answers of the assistant that used
 * the offer included. Its period is never the caller's, its seed is the database's, and within
 * each (subject, stratum) the results ranked first by SHA-256 of the seed and their identifier
 * are drawn: 15 `finding`, 30 `no_gap`, 5 `other` (evals/AUDIT.md).
 */
create or replace function public.create_tender_sampled_audit(p_project_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_sizes constant jsonb := '{"finding": 15, "no_gap": 30, "other": 5}';
  v_seed bigint;
  v_start timestamptz;
  v_end timestamptz;
  v_strata jsonb;
  v_items jsonb;
  v_id uuid;
begin
  perform public.require_aal2();
  if p_project_id is null or not public.audits_tender(p_project_id) then
    raise exception 'campaign not found' using errcode = 'insufficient_privilege';
  end if;
  -- The lock of the readings, then the lock of the register's writes (which an exchange with
  -- the offer takes too), always in this order, and the instant taken under both.
  perform pg_advisory_xact_lock(hashtextextended('tender_pair:' || p_project_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('tender_items:' || p_project_id::text, 0));
  v_end := clock_timestamp();
  -- 52 random bits of a version 4 UUID (its last 13 hex digits).
  v_seed := ('x' || substr(replace(gen_random_uuid()::text, '-', ''), 20, 13))::bit(52)::bigint;
  v_start := coalesce(
    (select a.period_end from public.tender_sampled_audit a where a.project_id = p_project_id
     order by a.seq desc limit 1),
    (select p.created_at from public.project p where p.id = p_project_id));
  with population as (
    select p.*, sha256(convert_to(v_seed::text || ':'
      || coalesce(p.finding_id, p.offer_item_id, p.scan_id, p.exchange_id)::text, 'UTF8'))
      as draw_key
    from public.tender_audit_population(p_project_id, v_start, v_end) p
  ), ranked as (
    select x.*, row_number() over (
        partition by x.subject_kind, x.subject_key, x.subject_version, x.stratum
        order by x.draw_key
      ) as rank
    from population x
  )
  select
    (select coalesce(jsonb_agg(jsonb_build_object('key', g.subject_key,
        'version', g.subject_version, 'stratum', g.stratum, 'population', g.n)
        order by g.subject_key, g.subject_version, g.stratum), '[]'::jsonb)
     from (select x.subject_key, x.subject_version, x.stratum, count(*) as n
           from population x group by 1, 2, 3) g),
    (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'finding_id', d.finding_id, 'offer_item_id', d.offer_item_id, 'scan_id', d.scan_id,
        'exchange_id', d.exchange_id, 'key', d.subject_key, 'version', d.subject_version,
        'stratum', d.stratum))
        order by d.draw_key), '[]'::jsonb)
     from ranked d where d.rank <= (v_sizes ->> d.stratum::text)::integer)
  into v_strata, v_items;
  insert into public.tender_sampled_audit (project_id, period_start, period_end, seed, sizes,
    content_digest, created_by)
  values (p_project_id, v_start, v_end, v_seed, v_sizes,
    encode(sha256(convert_to(concat_ws('|',
      to_char(v_start at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      to_char(v_end at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      v_seed::text, v_sizes::text, v_strata::text, v_items::text), 'UTF8')), 'hex'),
    auth.uid())
  returning id into v_id;
  insert into public.tender_sampled_audit_stratum (project_id, audit_id, subject_kind,
    subject_key, subject_version, stratum, population)
  select p_project_id, v_id, 'feature', e ->> 'key', (e ->> 'version')::integer,
    (e ->> 'stratum')::public.audit_stratum, (e ->> 'population')::integer
  from jsonb_array_elements(v_strata) e;
  insert into public.tender_sampled_audit_item (project_id, audit_id, finding_id, offer_item_id,
    scan_id, exchange_id, subject_kind, subject_key, subject_version, stratum, drawn_order)
  select p_project_id, v_id, (e.value ->> 'finding_id')::uuid,
    (e.value ->> 'offer_item_id')::uuid, (e.value ->> 'scan_id')::uuid,
    (e.value ->> 'exchange_id')::uuid, 'feature',
    e.value ->> 'key', (e.value ->> 'version')::integer,
    (e.value ->> 'stratum')::public.audit_stratum, e.ordinality
  from jsonb_array_elements(v_items) with ordinality e;
  return v_id;
end;
$$;

/**
 * Records a verdict on a drawn result, as R90b does. On a fragment, and on an answer that found
 * nothing, the question is one, did the sources hold something or not: `agreed` or `missed`,
 * and `wrong` is refused.
 */
create or replace function public.record_tender_sampled_audit_verdict(
  p_item_id uuid, p_verdict public.audit_verdict
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_scan uuid;
  v_exchange uuid;
  v_stratum public.audit_stratum;
  v_id uuid;
begin
  perform public.require_aal2();
  select i.project_id, i.scan_id, i.exchange_id, i.stratum
  into v_project, v_scan, v_exchange, v_stratum
  from public.tender_sampled_audit_item i where i.id = p_item_id;
  if v_project is null or not public.audits_tender(v_project) then
    raise exception 'item not found' using errcode = 'insufficient_privilege';
  end if;
  if p_verdict is null or (p_verdict = 'wrong'
      and (v_scan is not null or (v_exchange is not null and v_stratum = 'no_gap'))) then
    raise exception 'a verdict' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.tender_sampled_audit_verdict (project_id, item_id, verdict, author_id)
  values (v_project, p_item_id, p_verdict, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
