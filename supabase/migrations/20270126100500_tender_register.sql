-- R89 (docs/ROADMAP.md, "Tender file"): the tender register. The findings of the comparison
-- (R87) and of the pricing coverage (R88) are sorted by a person: to triage by default, then
-- dismissed with a reason, kept as a watch point for the works, or kept as a question to the
-- project manager. A status is an inserted row (invariant 6); it holds for a finding as long as
-- the finding's key holds, that is while the text of the rows and articles it cites is the same.
-- A later reading that finds the same object on another text brings it back to triage, with its
-- earlier status shown.
--
-- Read and written like the rest of the tender file: by its readers and its writers, never by
-- the server's own key, never by an external design office.

-- 1. Types ----------------------------------------------------------------------------------------

create type public.tender_triage as enum ('to_triage', 'dismissed', 'watch_point', 'question');
create type public.tender_dismiss_reason as enum (
  'legitimate_difference', 'covered_elsewhere', 'out_of_scope', 'other'
);

-- 2. The statuses ----------------------------------------------------------------------------------

create table public.tender_finding_triage (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  finding_id uuid not null,
  -- Copied from the finding by the function: the status holds for the object while its key does.
  pass public.tender_pass not null,
  kind public.tender_finding_kind not null,
  object_key text not null check (char_length(object_key) between 1 and 300),
  finding_key text not null check (finding_key ~ '^[0-9a-f]{64}$'),
  status public.tender_triage not null,
  reason public.tender_dismiss_reason,
  note text check (char_length(btrim(note)) between 1 and 2000),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (finding_id, project_id) references public.tender_finding (id, project_id)
    on delete cascade,
  check ((status = 'dismissed') = (reason is not null)),
  check (reason is distinct from 'other' or note is not null),
  -- A watch point is kept for the works with what to watch.
  check (status <> 'watch_point' or note is not null)
);
create index tender_finding_triage_object_idx
  on public.tender_finding_triage (project_id, kind, object_key, seq desc);

create trigger tender_finding_triage_refuse_update before update on public.tender_finding_triage
  for each row execute function public.refuse_update();
create trigger tender_finding_triage_refuse_delete before delete on public.tender_finding_triage
  for each row execute function public.refuse_delete();
create trigger tender_finding_triage_refuse_truncate before truncate
  on public.tender_finding_triage for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.tender_finding_triage
  for each row execute function public.audit_row();
alter table public.tender_finding_triage enable row level security;
create policy second_factor on public.tender_finding_triage as restrictive for all
  to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy tender_finding_triage_select on public.tender_finding_triage for select
  to authenticated using (project_id in (select public.tender_projects()));
revoke all on public.tender_finding_triage from anon, authenticated, service_role;
grant select on public.tender_finding_triage to authenticated;
revoke all on sequence public.tender_finding_triage_seq_seq from anon, authenticated, service_role;

-- 3. What may leave as a question -------------------------------------------------------------------

/**
 * Whether a finding cites the contract side: a piece of the baseline, or a piece of the tender
 * file a person recorded as submitted to the client. A finding whose every source is internal
 * cannot be a question to the project manager: nothing of it could be shown.
 */
create function public.tender_finding_contract_sided(p_finding_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.tender_finding_source s
    where s.finding_id = p_finding_id and (
      s.side = 'baseline'
      or (select st.standing::text from public.tender_piece_standing st
        where st.piece_id = s.piece_id order by st.seq desc limit 1) = 'submitted'));
$$;
revoke execute on function public.tender_finding_contract_sided
  from public, anon, authenticated, service_role;

-- 4. A person sorts a finding -----------------------------------------------------------------------

/**
 * Records the status a person gives to a finding of the latest reading of its pass. By a writer
 * of the tender file. `to_triage` puts a finding back to triage. A finding of an earlier reading
 * is refused (AR122): the screen shows the latest one. A question needs a source of the contract
 * side (AR123).
 */
create function public.triage_tender_finding(
  p_finding_id uuid,
  p_status public.tender_triage,
  p_reason public.tender_dismiss_reason default null,
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_finding public.tender_finding;
  v_id uuid;
begin
  perform public.require_aal2();
  select * into v_finding from public.tender_finding f where f.id = p_finding_id;
  -- An unknown finding and a finding of a project the caller does not write are told alike, in
  -- the same words: the answer does not say whether the finding exists.
  if v_finding.id is null
    or not coalesce(public.writes_tender(v_finding.project_id), false) then
    raise exception 'finding not found' using errcode = 'insufficient_privilege';
  end if;
  if p_status is null then
    raise exception 'a status' using errcode = 'invalid_parameter_value';
  end if;
  -- With the lock of the readings: the latest reading is the latest until this is recorded.
  perform pg_advisory_xact_lock(
    hashtextextended('tender_pair:' || v_finding.project_id::text, 0));
  if v_finding.reading_id is distinct from (
    select r.id from public.tender_reading r
    where r.project_id = v_finding.project_id and r.pass = v_finding.pass
    order by r.seq desc limit 1
  ) then
    raise exception 'a finding of the latest reading of its pass' using errcode = 'AR122';
  end if;
  if p_status = 'question' and not public.tender_finding_contract_sided(v_finding.id) then
    raise exception 'a question cites the contract side' using errcode = 'AR123';
  end if;
  insert into public.tender_finding_triage (project_id, finding_id, pass, kind, object_key,
    finding_key, status, reason, note, decided_by, decided_at)
  values (v_finding.project_id, v_finding.id, v_finding.pass, v_finding.kind,
    v_finding.object_key, v_finding.finding_key, p_status, p_reason, nullif(btrim(p_note), ''),
    auth.uid(), clock_timestamp())
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.triage_tender_finding
  from public, anon, authenticated, service_role;
grant execute on function public.triage_tender_finding to authenticated;

-- 5. The register -----------------------------------------------------------------------------------

/**
 * The findings of the latest reading of each pass, each with its status and with what became of
 * it since the reading before (R84's four cases): `new`, `unchanged`, `changed` (the same object
 * on another text: back to triage, its earlier status shown), and `lifted` for a finding of the
 * reading before that the latest one no longer holds. The first reading of a pass has no case.
 * The status of an object is its latest row; it holds when that row was recorded on the same
 * key. Under the caller's own rights: an account that does not read the tender file gets no row.
 */
create function public.tender_register(p_project_id uuid)
returns table (
  finding_id uuid, reading_id uuid, pass public.tender_pass, kind public.tender_finding_kind,
  informative boolean, work_package_id uuid, piece_id uuid, document_id uuid, detail jsonb,
  change text, status public.tender_triage, reason public.tender_dismiss_reason, note text,
  decided_at timestamptz, earlier_status public.tender_triage,
  earlier_reason public.tender_dismiss_reason, earlier_note text, contract_sided boolean
)
language sql stable security invoker set search_path = '' as $$
  with ranked as (
    select r.id, r.pass, row_number() over (partition by r.pass order by r.seq desc) as n
    from public.tender_reading r where r.project_id = p_project_id
  ), finding as (
    select f.*, k.n from public.tender_finding f join ranked k on k.id = f.reading_id
    where k.n <= 2
  ), listed as (
    -- The latest reading, and what the reading before held that it no longer does.
    select f.*, case
        when f.n = 2 then 'lifted'
        when not exists (select 1 from ranked k where k.pass = f.pass and k.n = 2) then null
        when exists (select 1 from finding p where p.n = 2 and p.pass = f.pass
          and p.kind = f.kind and p.object_key = f.object_key
          and p.finding_key = f.finding_key) then 'unchanged'
        when exists (select 1 from finding p where p.n = 2 and p.pass = f.pass
          and p.kind = f.kind and p.object_key = f.object_key) then 'changed'
        else 'new' end as change
    from finding f
    where f.n = 1 or not exists (select 1 from finding l where l.n = 1 and l.pass = f.pass
      and l.kind = f.kind and l.object_key = f.object_key)
  )
  select l.id, l.reading_id, l.pass, l.kind, l.informative, l.work_package_id, l.piece_id,
    l.document_id, l.detail, l.change,
    case when t.finding_key = l.finding_key then t.status else 'to_triage' end,
    case when t.finding_key = l.finding_key then t.reason end,
    case when t.finding_key = l.finding_key then t.note end,
    case when t.finding_key = l.finding_key then t.decided_at end,
    case when t.finding_key <> l.finding_key and t.status <> 'to_triage' then t.status end,
    case when t.finding_key <> l.finding_key and t.status <> 'to_triage' then t.reason end,
    case when t.finding_key <> l.finding_key and t.status <> 'to_triage' then t.note end,
    exists (
      select 1 from public.tender_finding_source s
      where s.finding_id = l.id and (
        s.side = 'baseline'
        or (select st.standing::text from public.tender_piece_standing st
          where st.piece_id = s.piece_id order by st.seq desc limit 1) = 'submitted'))
  from listed l
  left join lateral (
    select x.* from public.tender_finding_triage x
    where x.project_id = p_project_id and x.kind = l.kind and x.object_key = l.object_key
    order by x.seq desc limit 1
  ) t on true
  order by l.pass, l.n, l.seq;
$$;
revoke execute on function public.tender_register from public, anon, authenticated, service_role;
grant execute on function public.tender_register to authenticated;

/**
 * The register as one value: every row of one execution, in its order. A screen or an export
 * reads the register once, so that what it shows is one state of it, whatever is recorded
 * meanwhile, and so that a long register is worked out once and not once per page of rows.
 */
create function public.tender_register_rows(p_project_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(r) - 'ordinality' order by r.ordinality), '[]')
  from public.tender_register(p_project_id) with ordinality as r;
$$;
revoke execute on function public.tender_register_rows
  from public, anon, authenticated, service_role;
grant execute on function public.tender_register_rows to authenticated;

-- 6. Feedback on a finding (R5a): one subject per pass ----------------------------------------------

insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'tender_documents_as_priced', 1, false, true),
  ('feature', 'tender_pricing_coverage', 1, false, true);

do $$
declare
  v_def text;
  v_old constant text := E'    when \'remark_sort\' then';
  v_scope constant text := E'    when \'fragment\' then';
begin
  v_def := pg_get_functiondef('public.send_feedback(public.result_kind, uuid, public.feedback_category, text)'::regprocedure);
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'send_feedback: expected its remark_sort branch, once';
  end if;
  execute replace(v_def, v_old,
    E'    when \'tender_finding\' then\n'
    || E'      select f.project_id, \'tender_\' || f.pass::text, 1\n'
    || E'      into v_project, v_key, v_version\n'
    || E'      from public.tender_finding f\n'
    -- From an account that reads the tender file, whatever else it reads of the project.
    || E'      where f.id = p_subject_id\n'
    || E'        and public.account_reads_tender(f.project_id, auth.uid());\n'
    || v_old);
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if (length(v_def) - length(replace(v_def, v_scope, ''))) / length(v_scope) <> 1 then
    raise exception 'require_scope_of: expected its fragment branch, once';
  end if;
  -- send_feedback itself asks whether the account reads the tender file, and answers for a
  -- finding the account may not report as for one that does not exist: the scope rule says
  -- nothing here, so that its own refusal does not tell the two apart.
  execute replace(v_def, v_scope,
    E'    when \'tender_finding\' then\n'
    || E'      return;\n'
    || v_scope);
end;
$$;

-- A comment on a finding of the tender file may say what the offer holds: it is read by the
-- administrators who read the tender file, and so is what was decided of it.
create policy feedback_tender on public.feedback as restrictive for select to authenticated
  using (subject_kind::text <> 'tender_finding'
    or project_id in (select public.tender_projects()));
create policy feedback_triage_tender on public.feedback_triage as restrictive for select
  to authenticated using (feedback_id in (select f.id from public.feedback f));

-- The export of feedback (counts, and the comments an administrator reviewed) leaves the tender
-- file's rows out for an administrator who does not read the tender file.
do $$
declare
  v_def text;
  v_old constant text := E'    where f.project_id = p_project_id';
begin
  v_def := pg_get_functiondef('public.feedback_export(uuid, boolean)'::regprocedure);
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 2 then
    raise exception 'feedback_export: expected its two readings of feedback';
  end if;
  execute replace(v_def, v_old, v_old
    || E'\n      and (f.subject_kind::text <> \'tender_finding\''
    || E'\n        or public.account_reads_tender(p_project_id, auth.uid()))');
end;
$$;
