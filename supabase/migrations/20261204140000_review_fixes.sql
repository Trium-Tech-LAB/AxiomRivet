-- Fixes from the expert reviews of 2026-12-04: R5a (validation status, fire safety masking,
-- feedback), R5b (sampled audit) and R1a (model settings). Earlier migrations stay as applied.

-- R5a.1 A result not shown under the fire safety exception shows nothing that would let a reader
-- tell that it found no gap: no raw state, value, bound, reason, certificate, proof, engine output
-- or snapshot. This is a display rule for screens, exports and the dashboard, not an access rule:
-- a project member may still select public.check_result and its input values directly.
drop view public.displayed_check_result;
create view public.displayed_check_result with (security_invoker = true) as
select r.id, r.seq, r.project_id, r.check_id, r.assurance, r.requirement_version_id, r.input_ids,
  r.snapshot_digest, r.rule, r.rule_version, r.actor_id, r.created_at,
  case when m.masked then null else r.reason end as reason,
  case when m.masked then null else r.snapshot end as snapshot,
  case when m.masked then null else r.value_num end as value_num,
  case when m.masked then null else r.value_den end as value_den,
  case when m.masked then null else r.value_decimal end as value_decimal,
  case when m.masked then null else r.unit end as unit,
  case when m.masked then null else r.certificate end as certificate,
  case when m.masked then null else r.engine_output end as engine_output,
  case when m.masked then null else r.proof end as proof,
  case when r.rule_version is not null
    then public.subject_status('rule', r.rule::text, r.rule_version) end as validation_status,
  r.rule_version is not null
    and public.subject_status('rule', r.rule::text, r.rule_version) <> 'validated' as indicative,
  d.displayed_state,
  -- Under a not_applicable decision, the computed result it sets aside, as shown.
  k.displayed_state as displayed_computed_state,
  k.indicative as computed_indicative,
  not exists (
    select 1 from public.check_result y where y.check_id = r.check_id and y.seq > r.seq
  ) as is_current
from public.check_result r
cross join lateral (
  select public.displayed_check_state(r.state::text, r.rule, r.rule_version) as displayed_state
) d
cross join lateral (select d.displayed_state = 'not_shown_fire_safety' as masked) m
left join lateral (
  select public.displayed_check_state(x.state::text, x.rule, x.rule_version) as displayed_state,
    x.rule_version is not null
      and public.subject_status('rule', x.rule::text, x.rule_version) <> 'validated' as indicative
  from public.check_result x
  where r.state = 'not_applicable' and x.check_id = r.check_id and x.seq < r.seq
    and x.state <> 'not_applicable'
  order by x.seq desc limit 1
) k on true;
revoke all on public.displayed_check_result from anon, authenticated;
grant select on public.displayed_check_result to authenticated;

-- Reading as of a date masks the same way.
create or replace function public.checks_as_of(p_project_id uuid, p_as_of timestamptz default now())
returns table (
  check_id uuid, deliverable_id uuid, object_label text, rule public.check_rule,
  result_id uuid, state text, assurance public.assurance_level, value_num text, value_den text,
  value_decimal text, unit text, requirement_version_id uuid, result_at timestamptz,
  revalidation_reason text, rule_version integer, indicative boolean
)
language sql stable security invoker set search_path = '' as $$
  select c.id, c.deliverable_id, c.object_label, c.rule, r.id,
    case when v.id is not null then 'to_revalidate' else d.displayed_state end,
    r.assurance,
    case when d.masked then null else r.value_num end,
    case when d.masked then null else r.value_den end,
    case when d.masked then null else r.value_decimal end,
    case when d.masked then null else r.unit end,
    r.requirement_version_id, r.created_at, v.reason, r.rule_version,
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
  cross join lateral (
    select s.state as displayed_state, s.state = 'not_shown_fire_safety' as masked
    from (select public.displayed_check_state(r.state::text, r.rule, r.rule_version) as state) s
  ) d
  where c.project_id = p_project_id and c.created_at <= p_as_of and c.deliverable_id is not null
  order by c.created_at, c.id;
$$;

-- R5a.2 Validators and catalog rows are written by the database owner only, through SQL, like the
-- deployment administrators of R1a: the server holds the service-role key at run time, so the
-- service role must not be able to make an account a validator. docs/DEPLOY.md gives the SQL:
--
--   insert into public.validator_grant (user_id, action, fire_safety, display_name,
--     granted_by_name)
--   values ((select id from auth.users where email = 'validator@example.org'), 'grant', false,
--     'Display Name', 'Operator name');
revoke insert on public.validator_grant, public.validation_subject from service_role;

-- R5a.4 Catalog rows in the audit trail, under an id of their own (audit_row reads `id`).
alter table public.validation_subject add column id uuid not null default gen_random_uuid() unique;
create trigger audit after insert on public.validation_subject
for each row execute function public.audit_row();

-- R5a.5 Setting a subject back to not_validated states why, like a withdrawal. Rows written
-- before this migration are left as they are.
alter table public.validation_decision
  add constraint validation_decision_not_validated_basis
    check (status <> 'not_validated' or char_length(btrim(coalesce(basis, ''))) > 0) not valid;

-- R5a.6 A regression test path is bounded like every other text of the triage.
alter table public.feedback_triage
  add constraint feedback_triage_regression_test_length
    check (char_length(regression_test) <= 200);
