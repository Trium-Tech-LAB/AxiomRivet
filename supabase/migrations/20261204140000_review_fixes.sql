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

-- R5b, as confirmed by the expert (evals/AUDIT.md).
--
-- Whether the seed was given by the operator rather than drawn by the database. A given seed can
-- be chosen until a convenient sample comes up, so its campaign is not valid for a MEASUREMENT
-- document. Campaigns drawn before this column existed may have had a seed chosen by any
-- auditor: they count as given.
alter table public.sampled_audit add column seed_given boolean not null default true;
alter table public.sampled_audit alter column seed_given drop default;

-- The population of each (subject, stratum) as counted at the draw, so that the report never
-- depends on the live population (a subject disabled since, results added since).
create table public.sampled_audit_stratum (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  audit_id uuid not null,
  subject_kind public.subject_kind not null,
  subject_key text not null,
  subject_version integer not null,
  stratum public.audit_stratum not null,
  population integer not null check (population > 0),
  foreign key (audit_id, project_id) references public.sampled_audit (id, project_id)
    on delete cascade,
  foreign key (subject_kind, subject_key, subject_version)
    references public.validation_subject (kind, key, version),
  unique (audit_id, subject_kind, subject_key, subject_version, stratum)
);

-- Campaigns drawn before this migration: their population as counted now, the closest record
-- there is (every campaign of R5b predates any release).
insert into public.sampled_audit_stratum (project_id, audit_id, subject_kind, subject_key,
  subject_version, stratum, population)
select a.project_id, a.id, p.subject_kind, p.subject_key, p.subject_version, p.stratum, count(*)
from public.sampled_audit a
cross join lateral public.audit_population(a.project_id, a.period_start, a.period_end) p
group by 1, 2, 3, 4, 5, 6;

create trigger sampled_audit_stratum_refuse_update before update on public.sampled_audit_stratum
for each row execute function public.refuse_update();
create trigger sampled_audit_stratum_refuse_delete before delete on public.sampled_audit_stratum
for each row execute function public.refuse_delete();
create trigger sampled_audit_stratum_refuse_truncate before truncate
on public.sampled_audit_stratum
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.sampled_audit_stratum
for each row execute function public.audit_row();

revoke all on public.sampled_audit_stratum from anon, authenticated;
grant select on public.sampled_audit_stratum to authenticated;
revoke insert, update, delete, truncate on public.sampled_audit_stratum from service_role;
alter table public.sampled_audit_stratum enable row level security;
create policy sampled_audit_stratum_select on public.sampled_audit_stratum for select
  to authenticated
  using (public.has_role(project_id,
    array['administrator', 'compliance_officer']::public.project_role[]));

/**
 * Draws a campaign. The seed comes from gen_random_uuid(); only the operator (service role,
 * `pnpm audit:sample --seed`) may give one, recorded as given. The period starts by default where
 * the project's previous campaign ended (at the project's creation for the first one) and ends
 * by default now; an end in the future is cut at now, so that the recorded period and seed redraw
 * the recorded sample. Sizes per stratum default to evals/AUDIT.md's. Within each (subject,
 * stratum), results are ranked by SHA-256 of the seed and the result id and the first
 * `sizes[stratum]` are drawn; a smaller stratum is drawn whole. The population and the draw are
 * read in one statement, so that the frozen counts and the drawn items agree.
 */
drop function public.create_sampled_audit(uuid, timestamptz, timestamptz, bigint, jsonb);
create function public.create_sampled_audit(
  p_project_id uuid,
  p_period_start timestamptz default null,
  p_period_end timestamptz default null,
  p_seed bigint default null,
  p_sizes jsonb default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_operator boolean := (select auth.uid()) is null
    and coalesce((select auth.jwt()) ->> 'role', '') = 'service_role';
  v_seed bigint;
  v_sizes jsonb := coalesce(p_sizes,
    '{"finding": 15, "no_gap": 30, "not_found": 30, "other": 5}'::jsonb);
  v_start timestamptz;
  v_end timestamptz := least(coalesce(p_period_end, now()), now());
  v_id uuid;
begin
  if not public.may_audit(p_project_id) then
    raise exception 'this action needs the administrator or compliance officer role'
      using errcode = 'insufficient_privilege';
  end if;
  if p_seed is not null and not v_operator then
    raise exception 'the seed is drawn by the database; only the operator may give one'
      using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(v_sizes) <> 'object' or exists (
    select 1 from jsonb_each(v_sizes) e
    where e.key not in (select unnest(enum_range(null::public.audit_stratum))::text)
      or jsonb_typeof(e.value) <> 'number' or e.value::numeric <> trunc(e.value::numeric)
      or e.value::numeric not between 0 and 1000
  ) then
    raise exception 'sizes are whole numbers from 0 to 1000 per stratum'
      using errcode = 'invalid_parameter_value';
  end if;
  -- 52 random bits of a version 4 UUID (its last 13 hex digits): a JavaScript safe integer.
  v_seed := coalesce(p_seed,
    ('x' || substr(replace(gen_random_uuid()::text, '-', ''), 20, 13))::bit(52)::bigint);
  v_start := coalesce(p_period_start,
    (select a.period_end from public.sampled_audit a where a.project_id = p_project_id
     order by a.seq desc limit 1),
    (select p.created_at from public.project p where p.id = p_project_id));
  insert into public.sampled_audit (project_id, period_start, period_end, seed, seed_given, sizes,
    created_by)
  values (p_project_id, v_start, v_end, v_seed, p_seed is not null, v_sizes, auth.uid())
  returning id into v_id;
  with population as (
    select p.*, sha256(convert_to(v_seed::text || ':' || p.result_id::text, 'UTF8')) as draw_key
    from public.audit_population(p_project_id, v_start, v_end) p
  ), strata as (
    insert into public.sampled_audit_stratum (project_id, audit_id, subject_kind, subject_key,
      subject_version, stratum, population)
    select p_project_id, v_id, x.subject_kind, x.subject_key, x.subject_version, x.stratum,
      count(*)
    from population x
    group by x.subject_kind, x.subject_key, x.subject_version, x.stratum
  )
  insert into public.sampled_audit_item (project_id, audit_id, result_kind, result_id,
    subject_kind, subject_key, subject_version, stratum, drawn_order)
  select p_project_id, v_id, d.result_kind, d.result_id, d.subject_kind, d.subject_key,
    d.subject_version, d.stratum, row_number() over (order by d.draw_key)
  from (
    select x.*, row_number() over (
        partition by x.subject_kind, x.subject_key, x.subject_version, x.stratum
        order by x.draw_key
      ) as rank
    from population x
  ) d
  where d.rank <= coalesce((v_sizes ->> d.stratum::text)::integer, 0);
  return v_id;
end;
$$;

/**
 * Counts only, per subject and stratum, from the campaign's own rows: the population frozen at
 * the draw, the drawn items, those reviewed, each latest verdict, and the items whose verdict was
 * revised (more than one verdict row). No result, passage, name or file name.
 */
drop function public.sampled_audit_report(uuid);
create function public.sampled_audit_report(p_audit_id uuid)
returns table (
  subject_kind public.subject_kind, subject_key text, subject_version integer,
  stratum public.audit_stratum, population bigint, drawn bigint, reviewed bigint, agreed bigint,
  wrong bigint, missed bigint, revised bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_audit public.sampled_audit;
begin
  select * into v_audit from public.sampled_audit a where a.id = p_audit_id;
  if not public.may_audit(v_audit.project_id) then
    raise exception 'this action needs the administrator or compliance officer role'
      using errcode = 'insufficient_privilege';
  end if;
  return query
  select s.subject_kind, s.subject_key, s.subject_version, s.stratum, s.population::bigint,
    count(i.id), count(v.verdict),
    count(*) filter (where v.verdict = 'agreed'), count(*) filter (where v.verdict = 'wrong'),
    count(*) filter (where v.verdict = 'missed'), count(*) filter (where v.n > 1)
  from public.sampled_audit_stratum s
  left join public.sampled_audit_item i
    on i.audit_id = s.audit_id and i.subject_kind = s.subject_kind
    and i.subject_key = s.subject_key and i.subject_version = s.subject_version
    and i.stratum = s.stratum
  left join lateral (
    select (array_agg(x.verdict order by x.seq desc))[1] as verdict, count(*) as n
    from public.sampled_audit_verdict x where x.item_id = i.id
  ) v on true
  where s.audit_id = v_audit.id
  group by s.subject_kind, s.subject_key, s.subject_version, s.stratum, s.population
  order by 1, 2, 3, 4;
end;
$$;

revoke execute on function public.create_sampled_audit, public.sampled_audit_report
  from public, anon;
grant execute on function public.create_sampled_audit, public.sampled_audit_report
  to authenticated, service_role;

-- R1a review. A saved API key belongs to the origin it was entered for: the server binds its
-- ciphertext to that origin (AES-GCM associated data), and a save that keeps the key while the
-- base URL moves to another origin is refused (AR011), so that a key is never sent to a host the
-- administrator did not enter it for. A base URL carries no credentials and no query string.

/** scheme://host[:port] of a URL, lower-cased, without a default port; null when not http(s). */
create function public.url_origin(p_url text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(lower(substring(p_url from '^[A-Za-z][A-Za-z0-9+.-]*://[^/?#]*')),
    '^(https://[^/]*):443$|^(http://[^/]*):80$', '\1\2');
$$;
revoke execute on function public.url_origin from public, anon;

alter table public.model_settings
  add constraint model_settings_base_url_plain
    check (base_url !~ '^[A-Za-z][A-Za-z0-9+.-]*://[^/?#]*@' and strpos(base_url, '?') = 0)
    not valid;

create or replace function public.save_model_settings(
  p_base_url text,
  p_default_model text,
  p_task_models jsonb default '{}',
  p_monthly_call_cap integer default null,
  -- keep: the key of the latest row, on the same origin; replace: p_key_ciphertext; remove: none.
  p_key_action text default 'keep',
  p_key_ciphertext text default null,
  p_key_fingerprint text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_previous public.model_settings;
  v_ciphertext text;
  v_fingerprint text;
  v_task text;
  v_model jsonb;
  v_id uuid;
begin
  if v_uid is null or not public.is_deployment_admin() then
    raise exception 'model settings are changed by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  if p_key_action not in ('keep', 'replace', 'remove') then
    raise exception 'unknown key action %', p_key_action using errcode = 'invalid_parameter_value';
  end if;
  if (p_key_action = 'replace') <> (p_key_ciphertext is not null and p_key_fingerprint is not null)
  then
    raise exception 'a replaced key comes with its ciphertext and fingerprint'
      using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_typeof(coalesce(p_task_models, '{}')) <> 'object' then
    raise exception 'task models must be an object' using errcode = 'invalid_parameter_value';
  end if;
  for v_task, v_model in select * from jsonb_each(coalesce(p_task_models, '{}')) loop
    if v_task = 'default' or not v_task = any(enum_range(null::public.model_task)::text[]) then
      raise exception 'unknown task %', v_task using errcode = 'invalid_parameter_value';
    end if;
    if jsonb_typeof(v_model) <> 'string'
       or char_length(btrim(v_model #>> '{}')) not between 1 and 200 then
      raise exception 'the model of task % is a name of 1 to 200 characters', v_task
        using errcode = 'invalid_parameter_value';
    end if;
  end loop;

  -- One writer at a time, so that "keep" copies the key of the row it follows.
  perform pg_advisory_xact_lock(726174);
  select * into v_previous from public.model_settings s order by s.seq desc limit 1;
  if p_base_url is not null then
    if p_key_action = 'replace' then
      v_ciphertext := p_key_ciphertext;
      v_fingerprint := p_key_fingerprint;
    elsif p_key_action = 'keep' and v_previous.seq is not null then
      select k.ciphertext into v_ciphertext from public.model_settings_secret k
      where k.settings_id = v_previous.id;
      if v_ciphertext is not null and public.url_origin(btrim(p_base_url))
          is distinct from public.url_origin(v_previous.base_url) then
        raise exception 'the API key is entered again when the provider''s origin changes'
          using errcode = 'AR011';
      end if;
      v_fingerprint := case when v_ciphertext is null then null else v_previous.key_fingerprint end;
    end if;
  end if;

  insert into public.model_settings (base_url, default_model, task_models, monthly_call_cap,
    key_fingerprint, created_by)
  values (nullif(btrim(p_base_url), ''), nullif(btrim(p_default_model), ''),
    case when p_base_url is null then '{}' else coalesce(p_task_models, '{}') end,
    p_monthly_call_cap, v_fingerprint, v_uid)
  returning id into v_id;
  if v_ciphertext is not null then
    insert into public.model_settings_secret (settings_id, ciphertext) values (v_id, v_ciphertext);
  end if;
  return v_id;
end;
$$;
