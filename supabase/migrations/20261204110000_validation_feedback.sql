-- R5a: validation status, indicative results and feedback (docs/ROADMAP.md, "Continuous
-- improvement"). Every row written here is insert-only and in the audit trail. A status concerns
-- the deployment (one server serves one organisation), not a project: a rule is the same code for
-- every project. The status is read at display time, never copied into a result.
--
-- Error codes: 42501 not allowed (or not found: the two are one answer), 23514 a missing scope or
-- basis, 23503 an unknown subject.

-- 1. The catalog of what can be validated: each rule version the engine computes and each
--    model-based feature, with its prompt version. Seeded by migrations; the operator (service
--    role) may add a row, never change or remove one.
create type public.subject_kind as enum ('rule', 'feature');

create table public.validation_subject (
  kind public.subject_kind not null,
  key text not null check (key ~ '^[a-z][a-z0-9_]{1,62}$'),
  version integer not null check (version > 0),
  -- Smoke control and every later fire safety rule: shown as possible gaps only until validated.
  fire_safety boolean not null default false,
  -- The version the application runs now (R5b samples enabled subjects).
  enabled boolean not null default true,
  -- The engine's identifier of a rule, so that a check result references its catalog row.
  rule public.check_rule,
  created_at timestamptz not null default now(),
  primary key (kind, key, version),
  unique (rule, version),
  check ((kind = 'rule') = (rule is not null)),
  check (rule is null or rule::text = key)
);

-- Rule versions of engine/src/lib.rs; features with the number of their prompt version
-- (src/lib/assessment/prompt.ts "assess-N", src/lib/requirements/prompt.ts "requirement-N").
insert into public.validation_subject (kind, key, version, enabled, rule) values
  ('rule', 'duct_air_velocity_max', 1, false, 'duct_air_velocity_max'),
  ('rule', 'duct_air_velocity_max', 2, true, 'duct_air_velocity_max'),
  ('rule', 'pipe_water_velocity_max', 1, false, 'pipe_water_velocity_max'),
  ('rule', 'pipe_water_velocity_max', 2, true, 'pipe_water_velocity_max'),
  ('rule', 'threshold', 1, false, 'threshold'),
  ('rule', 'threshold', 2, true, 'threshold'),
  ('feature', 'assessment', 1, false, null),
  ('feature', 'assessment', 2, false, null),
  ('feature', 'assessment', 3, false, null),
  ('feature', 'assessment', 4, false, null),
  ('feature', 'assessment', 5, true, null),
  ('feature', 'requirement_proposal', 1, false, null),
  ('feature', 'requirement_proposal', 2, true, null);

-- Fire safety must not fail open: a computed result names a rule version of the catalog.
alter table public.check_result
  add constraint check_result_rule_subject foreign key (rule, rule_version)
    references public.validation_subject (rule, version),
  add constraint check_result_computed_rule_version
    check (state not in ('satisfied', 'violated', 'not_verifiable') or rule_version is not null);

-- 2. Validators: deployment-level and revocable. Written by the operator only (service role or
--    SQL), the latest row of an account wins. The display name is the one decisions record.
create type public.grant_action as enum ('grant', 'revoke');

create table public.validator_grant (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  user_id uuid not null references auth.users (id),
  action public.grant_action not null,
  fire_safety boolean not null default false,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 200),
  -- A name, not an account: audit_row reads a `granted_by` column as a uuid.
  granted_by_name text not null check (char_length(btrim(granted_by_name)) between 1 and 200),
  created_at timestamptz not null default now()
);
create index validator_grant_user_idx on public.validator_grant (user_id, seq desc);

-- 3. Decisions on a subject. Only decide_validation writes them, with the caller's identity and
--    the name of their grant; the latest row (by seq) is the status, none means not_validated.
create type public.validation_status as enum ('not_validated', 'validated', 'withdrawn');

create table public.validation_decision (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  kind public.subject_kind not null,
  key text not null,
  version integer not null,
  status public.validation_status not null,
  scope text check (char_length(scope) <= 4000),
  basis text check (char_length(basis) <= 4000),
  decided_by uuid not null references auth.users (id),
  decider_name text not null check (char_length(btrim(decider_name)) between 1 and 200),
  created_at timestamptz not null default now(),
  foreign key (kind, key, version) references public.validation_subject (kind, key, version),
  check (status <> 'validated' or (char_length(btrim(coalesce(scope, ''))) > 0
    and char_length(btrim(coalesce(basis, ''))) > 0)),
  check (status <> 'withdrawn' or char_length(btrim(coalesce(basis, ''))) > 0)
);
create index validation_decision_subject_idx
  on public.validation_decision (kind, key, version, seq desc);

create function public.subject_status(p_kind public.subject_kind, p_key text, p_version integer)
returns public.validation_status
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select d.status from public.validation_decision d
    where d.kind = p_kind and d.key = p_key and d.version = p_version
    order by d.seq desc limit 1
  ), 'not_validated');
$$;

create view public.current_validation with (security_invoker = true) as
select s.kind, s.key, s.version, s.fire_safety, s.enabled, coalesce(d.status, 'not_validated') as status,
  d.decider_name, d.scope, d.basis, d.created_at as decided_at
from public.validation_subject s
left join lateral (
  select x.* from public.validation_decision x
  where x.kind = s.kind and x.key = s.key and x.version = s.version
  order by x.seq desc limit 1
) d on true;

create function public.decide_validation(
  p_kind public.subject_kind,
  p_key text,
  p_version integer,
  p_status public.validation_status,
  p_scope text default null,
  p_basis text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_grant public.validator_grant;
  v_subject public.validation_subject;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'a validation is declared by an authenticated person'
      using errcode = 'insufficient_privilege';
  end if;
  select * into v_grant from public.validator_grant g where g.user_id = v_uid
  order by g.seq desc limit 1;
  if v_grant.seq is null or v_grant.action <> 'grant' then
    raise exception 'this account holds no validator role' using errcode = 'insufficient_privilege';
  end if;
  select * into v_subject from public.validation_subject s
  where s.kind = p_kind and s.key = p_key and s.version = p_version;
  if v_subject.key is null then
    raise exception 'unknown subject %/%/%', p_kind, p_key, p_version
      using errcode = 'foreign_key_violation';
  end if;
  if v_subject.fire_safety and not v_grant.fire_safety then
    raise exception 'a fire safety rule is decided by a validator granted fire safety'
      using errcode = 'insufficient_privilege';
  end if;
  insert into public.validation_decision (kind, key, version, status, scope, basis, decided_by,
    decider_name)
  values (p_kind, p_key, p_version, p_status, nullif(btrim(p_scope), ''),
    nullif(btrim(p_basis), ''), v_uid, v_grant.display_name)
  returning id into v_id;
  return v_id;
end;
$$;

-- 4. What a check result shows. One source of truth for screens, exports, the dashboard and the
--    workflow: a fire safety rule version that is not validated never shows a result that finds
--    no gap. A null rule version (a not_applicable decision) masks when any version of the rule
--    is such a rule: unknown is treated as masked.
create function public.no_gap_hidden(p_rule public.check_rule, p_rule_version integer)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.validation_subject s
    where s.rule = p_rule and (p_rule_version is null or s.version = p_rule_version)
      and s.fire_safety and public.subject_status(s.kind, s.key, s.version) <> 'validated'
  );
$$;

create function public.displayed_check_state(
  p_state text, p_rule public.check_rule, p_rule_version integer
) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p_state in ('satisfied', 'violated') and public.no_gap_hidden(p_rule, p_rule_version)
      then case p_state when 'satisfied' then 'not_shown_fire_safety' else 'possible_gap' end
    else p_state
  end;
$$;

create view public.displayed_check_result with (security_invoker = true) as
select r.*,
  case when r.rule_version is not null
    then public.subject_status('rule', r.rule::text, r.rule_version) end as validation_status,
  r.rule_version is not null
    and public.subject_status('rule', r.rule::text, r.rule_version) <> 'validated' as indicative,
  public.displayed_check_state(r.state::text, r.rule, r.rule_version) as displayed_state,
  -- Under a not_applicable decision, the computed result it sets aside, as shown.
  k.displayed_state as displayed_computed_state,
  k.indicative as computed_indicative,
  not exists (
    select 1 from public.check_result y where y.check_id = r.check_id and y.seq > r.seq
  ) as is_current
from public.check_result r
left join lateral (
  select public.displayed_check_state(x.state::text, x.rule, x.rule_version) as displayed_state,
    x.rule_version is not null
      and public.subject_status('rule', x.rule::text, x.rule_version) <> 'validated' as indicative
  from public.check_result x
  where r.state = 'not_applicable' and x.check_id = r.check_id and x.seq < r.seq
    and x.state <> 'not_applicable'
  order by x.seq desc limit 1
) k on true;

-- Approval: a hidden no-gap result is not satisfied, so it blocks without a derogation. Under a
-- not_applicable decision, the result it sets aside is read with its own rule version; with none,
-- any fire safety version of the rule masks.
create or replace function public.blocking_results(p_revision_id uuid) returns setof uuid
language sql stable security invoker set search_path = '' as $$
  select (c ->> 'result_id')::uuid
  from public.revision r
  cross join lateral jsonb_array_elements(r.content) c
  left join public.check_result x on x.id = (c ->> 'result_id')::uuid
  left join lateral (
    select y.rule, y.rule_version from public.check_result y
    where y.check_id = x.check_id and y.seq < x.seq and y.state <> 'not_applicable'
    order by y.seq desc limit 1
  ) k on true
  where r.id = p_revision_id
    and (
      c ->> 'result_id' is null
      or public.displayed_check_state(c ->> 'state', x.rule, x.rule_version)
        not in ('satisfied', 'not_applicable')
      or ((c ->> 'state') = 'not_applicable' and (
        (c ->> 'computed_state') <> 'satisfied'
        or public.no_gap_hidden(coalesce(k.rule, x.rule), k.rule_version)
      ))
    )
    and not exists (
      select 1 from public.derogation d
      where d.revision_id = r.id and d.result_id = (c ->> 'result_id')::uuid
    );
$$;

-- Reading as of a date shows states as displayed now, with the rule's status.
drop function public.checks_as_of(uuid, timestamptz);
create function public.checks_as_of(p_project_id uuid, p_as_of timestamptz default now())
returns table (
  check_id uuid, deliverable_id uuid, object_label text, rule public.check_rule,
  result_id uuid, state text, assurance public.assurance_level, value_num text, value_den text,
  value_decimal text, unit text, requirement_version_id uuid, result_at timestamptz,
  revalidation_reason text, rule_version integer, indicative boolean
)
language sql stable security invoker set search_path = '' as $$
  select c.id, c.deliverable_id, c.object_label, c.rule, r.id,
    case when v.id is not null then 'to_revalidate'
      else public.displayed_check_state(r.state::text, r.rule, r.rule_version) end,
    r.assurance, r.value_num, r.value_den, r.value_decimal, r.unit, r.requirement_version_id,
    r.created_at, v.reason, r.rule_version,
    r.rule_version is not null
      and public.subject_status('rule', r.rule::text, r.rule_version) <> 'validated'
  from public.rule_check c
  left join lateral (
    select x.* from public.check_result x
    where x.check_id = c.id and x.created_at <= p_as_of order by x.seq desc limit 1
  ) r on true
  left join lateral (
    select y.* from public.check_revalidation y
    where y.check_id = c.id and y.result_id = r.id and y.created_at <= p_as_of
    order by y.seq desc limit 1
  ) v on true
  where c.project_id = p_project_id and c.created_at <= p_as_of and c.deliverable_id is not null
  order by c.created_at, c.id;
$$;
revoke execute on function public.checks_as_of from public, anon;
grant execute on function public.checks_as_of to authenticated;

-- The dashboard counts displayed states (dashboard_items reads checks_as_of above).
create or replace function public.dashboard_counts(p_project_id uuid)
returns table (metric text, key text, count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_role(p_project_id, array['management', 'change_manager',
    'compliance_officer', 'producer', 'checker', 'approver']::public.project_role[]);
  return query
  select 'remarks_by_signal', coalesce(x.contract_status::text, 'not_assessed'), count(*)
  from public.comment c
  left join lateral (
    select a.contract_status from public.assessment a where a.comment_id = c.id
    order by a.seq desc limit 1
  ) x on true
  where c.project_id = p_project_id
  group by 2
  union all
  select 'checks_by_state', y.state || '/' || coalesce(y.assurance::text, 'none'), count(*)
  from (
    select case when exists (
        select 1 from public.check_revalidation v where v.result_id = r.id
      ) then 'to_revalidate'
      else public.displayed_check_state(r.state::text, r.rule, r.rule_version) end as state,
      r.assurance
    from public.rule_check k
    left join lateral (
      select z.* from public.check_result z where z.check_id = k.id order by z.seq desc limit 1
    ) r on true
    where k.project_id = p_project_id and k.deliverable_id is not null
  ) y
  group by 2
  union all
  select 'revisions_by_stage', t.stage::text, count(*)
  from public.revision r
  join lateral (
    select q.stage from public.revision_transition q where q.revision_id = r.id
    order by q.seq desc limit 1
  ) t on true
  where r.project_id = p_project_id
  group by 2
  union all
  select 'to_revalidate', 'check', count(*)
  from public.rule_check k
  join lateral (
    select z.id from public.check_result z where z.check_id = k.id order by z.seq desc limit 1
  ) r on true
  where k.project_id = p_project_id
    and exists (select 1 from public.check_revalidation v where v.result_id = r.id)
  having count(*) > 0;
end;
$$;

-- 5. Feedback on a result, and bug reports. Stored here only, read by the project's
--    administrators and the operator; the author does not read it back.
create type public.result_kind as enum ('check_result', 'assessment', 'requirement_version');
create type public.feedback_category as enum ('wrong', 'missed', 'unclear');

/** The number of a prompt version such as "assess-5"; null when it has none. */
create function public.prompt_number(p_prompt_version text) returns integer
language sql immutable set search_path = '' as $$
  select (substring(p_prompt_version from '^[a-z]+-([0-9]{1,6})$'))::integer;
$$;

create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  subject_kind public.result_kind not null,
  subject_id uuid not null,
  -- The rule or feature that produced the result, stamped by send_feedback.
  validation_kind public.subject_kind generated always as (
    case when subject_kind = 'check_result' then 'rule'::public.subject_kind
      else 'feature'::public.subject_kind end
  ) stored,
  subject_key text not null,
  subject_version integer,
  category public.feedback_category not null,
  comment text check (comment is null or char_length(btrim(comment)) between 1 and 4000),
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (validation_kind, subject_key, subject_version)
    references public.validation_subject (kind, key, version),
  unique (id, project_id)
);
create index feedback_project_idx on public.feedback (project_id, seq);

-- A deployment-level row: project_id is optional and not a foreign key, so that the deletion of a
-- project (operator only) never has to touch an insert-only report.
create table public.bug_report (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid,
  screen text not null check (screen ~ '^/[A-Za-z0-9_$./-]{0,199}$'),
  action text check (action is null or char_length(btrim(action)) between 1 and 500),
  comment text not null check (char_length(btrim(comment)) between 1 and 4000),
  app_version text not null check (app_version ~ '^[0-9A-Za-z.+-]{1,40}$'),
  author_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);
create index bug_report_project_idx on public.bug_report (project_id, seq);

create type public.triage_decision as enum ('confirmed', 'rejected', 'duplicate');

create table public.feedback_triage (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  feedback_id uuid not null,
  decision public.triage_decision not null,
  -- The comment may leave the deployment in an export only once an administrator reviewed it.
  comment_reviewed boolean not null default false,
  -- The fabricated regression test a confirmed report became.
  regression_test text check (
    regression_test ~ '^tests/[A-Za-z0-9_./-]+\.(test|spec)\.ts$' and regression_test !~ '\.\.'
  ),
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (feedback_id, project_id) references public.feedback (id, project_id),
  check (regression_test is null or decision = 'confirmed')
);
create index feedback_triage_feedback_idx on public.feedback_triage (feedback_id, seq desc);

create view public.current_feedback_triage with (security_invoker = true) as
select distinct on (t.feedback_id) t.*
from public.feedback_triage t
order by t.feedback_id, t.seq desc;

-- The project and the producing subject of a result, from its own row: the caller never names
-- the project. Absent and not a member are one answer (42501).
create function public.send_feedback(
  p_subject_kind public.result_kind,
  p_subject_id uuid,
  p_category public.feedback_category,
  p_comment text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_key text;
  v_version integer;
  v_id uuid;
begin
  case p_subject_kind
    when 'check_result' then
      select r.project_id, r.rule::text, r.rule_version into v_project, v_key, v_version
      from public.check_result r where r.id = p_subject_id;
    when 'assessment' then
      select a.project_id, 'assessment', public.prompt_number(a.prompt_version)
      into v_project, v_key, v_version
      from public.assessment a where a.id = p_subject_id;
    when 'requirement_version' then
      select v.project_id, 'requirement_proposal', public.prompt_number(v.prompt_version)
      into v_project, v_key, v_version
      from public.requirement_version v where v.id = p_subject_id;
    else
      raise exception 'result not found' using errcode = 'insufficient_privilege';
  end case;
  if auth.uid() is null or v_project is null or not public.is_member(v_project) then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.feedback (project_id, subject_kind, subject_id, subject_key, subject_version,
    category, comment, author_id)
  values (v_project, p_subject_kind, p_subject_id, v_key, v_version, p_category,
    nullif(btrim(p_comment), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.report_bug(
  p_project_id uuid, p_screen text, p_action text, p_comment text, p_app_version text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or (p_project_id is not null and not public.is_member(p_project_id)) then
    raise exception 'project not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.bug_report (project_id, screen, action, comment, app_version, author_id)
  values (p_project_id, p_screen, nullif(btrim(p_action), ''), p_comment, p_app_version,
    auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.triage_feedback(
  p_feedback_id uuid,
  p_decision public.triage_decision,
  p_comment_reviewed boolean default false,
  p_regression_test text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
begin
  select f.project_id into v_project from public.feedback f where f.id = p_feedback_id;
  perform public.require_role(v_project, array['administrator']::public.project_role[]);
  insert into public.feedback_triage (project_id, feedback_id, decision, comment_reviewed,
    regression_test, author_id)
  values (v_project, p_feedback_id, p_decision, p_comment_reviewed,
    nullif(btrim(p_regression_test), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- What may leave the deployment: counts by result kind, subject, category and triage decision;
-- with p_reviewed_comments, also the comments an administrator marked reviewed, and no other.
create function public.feedback_export(p_project_id uuid, p_reviewed_comments boolean default false)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_counts jsonb;
  v_comments jsonb;
begin
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
  select coalesce(jsonb_agg(jsonb_build_object(
      'subject_kind', g.subject_kind, 'subject_key', g.subject_key,
      'subject_version', g.subject_version, 'category', g.category,
      'triage', g.decision, 'count', g.n
    ) order by g.subject_kind, g.subject_key, g.subject_version, g.category, g.decision), '[]')
  into v_counts
  from (
    select f.subject_kind, f.subject_key, f.subject_version, f.category,
      coalesce(t.decision::text, 'untriaged') as decision, count(*) as n
    from public.feedback f
    left join public.current_feedback_triage t on t.feedback_id = f.id
    where f.project_id = p_project_id
    group by 1, 2, 3, 4, 5
  ) g;
  if p_reviewed_comments then
    select coalesce(jsonb_agg(jsonb_build_object(
        'subject_kind', f.subject_kind, 'subject_key', f.subject_key,
        'subject_version', f.subject_version, 'category', f.category, 'triage', t.decision,
        'comment', f.comment
      ) order by f.seq), '[]')
    into v_comments
    from public.feedback f
    join public.current_feedback_triage t on t.feedback_id = f.id
    where f.project_id = p_project_id and t.comment_reviewed and f.comment is not null;
  end if;
  return jsonb_build_object(
    'feedback', v_counts,
    'bug_reports', (select count(*) from public.bug_report b where b.project_id = p_project_id)
  ) || case when p_reviewed_comments then jsonb_build_object('comments', v_comments)
    else '{}'::jsonb end;
end;
$$;

-- 6. Insert-only, never truncated, in the audit trail. Deployment-level tables refuse every
--    deletion; project-level ones leave only with their project.
create trigger validation_subject_refuse_update before update on public.validation_subject
for each row execute function public.refuse_update();
create trigger validation_subject_refuse_delete before delete on public.validation_subject
for each row execute function public.audit_refuse_delete();
create trigger validation_subject_refuse_truncate before truncate on public.validation_subject
for each statement execute function public.refuse_truncate();

create trigger validator_grant_refuse_update before update on public.validator_grant
for each row execute function public.refuse_update();
create trigger validator_grant_refuse_delete before delete on public.validator_grant
for each row execute function public.audit_refuse_delete();
create trigger validator_grant_refuse_truncate before truncate on public.validator_grant
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.validator_grant
for each row execute function public.audit_row();

create trigger validation_decision_refuse_update before update on public.validation_decision
for each row execute function public.refuse_update();
create trigger validation_decision_refuse_delete before delete on public.validation_decision
for each row execute function public.audit_refuse_delete();
create trigger validation_decision_refuse_truncate before truncate on public.validation_decision
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.validation_decision
for each row execute function public.audit_row();

create trigger feedback_refuse_update before update on public.feedback
for each row execute function public.refuse_update();
create trigger feedback_refuse_delete before delete on public.feedback
for each row execute function public.refuse_delete();
create trigger feedback_refuse_truncate before truncate on public.feedback
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.feedback
for each row execute function public.audit_row();

create trigger bug_report_refuse_update before update on public.bug_report
for each row execute function public.refuse_update();
create trigger bug_report_refuse_delete before delete on public.bug_report
for each row execute function public.audit_refuse_delete();
create trigger bug_report_refuse_truncate before truncate on public.bug_report
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.bug_report
for each row execute function public.audit_row();

create trigger feedback_triage_refuse_update before update on public.feedback_triage
for each row execute function public.refuse_update();
create trigger feedback_triage_refuse_delete before delete on public.feedback_triage
for each row execute function public.refuse_delete();
create trigger feedback_triage_refuse_truncate before truncate on public.feedback_triage
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.feedback_triage
for each row execute function public.audit_row();

-- 7. Privileges: deny by default; reads under row-level security, writes through the functions.
revoke all on public.validation_subject, public.validator_grant, public.validation_decision,
  public.current_validation, public.displayed_check_result, public.feedback, public.bug_report,
  public.feedback_triage, public.current_feedback_triage from anon, authenticated;
revoke all on sequence public.validator_grant_seq_seq, public.validation_decision_seq_seq,
  public.feedback_seq_seq, public.bug_report_seq_seq, public.feedback_triage_seq_seq
  from anon, authenticated;
grant select on public.validation_subject, public.validator_grant, public.validation_decision,
  public.current_validation, public.displayed_check_result, public.feedback, public.bug_report,
  public.feedback_triage, public.current_feedback_triage to authenticated;
-- The operator grants and revokes validators and may add catalog rows; nobody but
-- decide_validation records a decision, and nobody but the functions writes feedback.
revoke update, delete, truncate on public.validation_subject, public.validator_grant
  from service_role;
revoke insert, update, delete, truncate on public.validation_decision, public.feedback,
  public.bug_report, public.feedback_triage from service_role;

alter table public.validation_subject enable row level security;
alter table public.validator_grant enable row level security;
alter table public.validation_decision enable row level security;
alter table public.feedback enable row level security;
alter table public.bug_report enable row level security;
alter table public.feedback_triage enable row level security;
create policy validation_subject_select on public.validation_subject for select to authenticated
  using (true);
create policy validation_decision_select on public.validation_decision for select to authenticated
  using (true);
create policy validator_grant_select on public.validator_grant for select to authenticated
  using (user_id = (select auth.uid()));
create policy feedback_select on public.feedback for select to authenticated
  using (public.has_role(project_id, array['administrator']::public.project_role[]));
create policy bug_report_select on public.bug_report for select to authenticated
  using (project_id is not null
    and public.has_role(project_id, array['administrator']::public.project_role[]));
create policy feedback_triage_select on public.feedback_triage for select to authenticated
  using (public.has_role(project_id, array['administrator']::public.project_role[]));

-- Events of feedback, bug reports and triage are read by the project's administrators only.
drop policy audit_event_select on public.audit_event;
create policy audit_event_select on public.audit_event for select to authenticated
  using (project_id is not null and public.is_member(project_id) and (
    table_name not in ('feedback', 'bug_report', 'feedback_triage')
    or public.has_role(project_id, array['administrator']::public.project_role[])
  ));

revoke execute on function public.subject_status, public.decide_validation, public.no_gap_hidden,
  public.displayed_check_state, public.prompt_number, public.send_feedback, public.report_bug,
  public.triage_feedback, public.feedback_export from public, anon;
grant execute on function public.subject_status, public.no_gap_hidden,
  public.displayed_check_state, public.decide_validation, public.send_feedback,
  public.report_bug, public.triage_feedback, public.feedback_export to authenticated;
