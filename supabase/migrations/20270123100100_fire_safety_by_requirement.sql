-- Audit lot 3 (P1-3). Fire safety followed the single trade of the work package: a smoke
-- extraction flow checked in a package declared HVAC showed `satisfied` under a rule nobody
-- validated, while a smoke control package refused the fan pressure rule and a low-current one
-- the voltage drop. Fire safety is now a matter of the requirement:
--
--   * a requirement is a fire safety one by its work package (smoke control, sprinkler, low
--     current, as before), by a person's mark, or, when no person decided, by the terms of its
--     validated text, read as the datasheets of R28 are;
--   * every rule of the engine has a fire safety alias, a validation subject of its own, and a
--     check of a fire safety requirement is set up and recorded under it: no rule is refused;
--   * a result recorded under a rule that is not a fire safety one, on a requirement that is one
--     now (marked since, moved since, or recorded before this migration), is displayed as a fire
--     safety result nobody validated and asks for another run.

-- 1. The aliases ------------------------------------------------------------------------------
-- Each alias carries the version of the engine rule it runs: the engine returns that version
-- with the result, and a result names a subject that exists (check_result_rule_subject).
insert into public.validation_subject (kind, key, version, fire_safety, enabled, rule)
select 'rule', 'fire_safety_' || s.key, s.version, true, true,
  ('fire_safety_' || s.key)::public.check_rule
from public.validation_subject s
where s.kind = 'rule' and s.enabled and s.key in (
  'duct_air_velocity_max', 'supply_extract_overpressure', 'supply_extract_underpressure',
  'fan_pressure_vs_network', 'installed_power_vs_load', 'stated_duct_velocity',
  'coil_power_consistency', 'water_flow_consistency', 'heat_recovery_efficiency',
  'power_balance', 'device_rating_vs_design_current', 'permissible_current_vs_device',
  'voltage_drop', 'breaking_capacity_vs_short_circuit', 'breaking_capacity_vs_impedance',
  'sound_level_sum', 'sound_room_level', 'sound_attenuation_chain',
  'friction_loss_consistency', 'heat_loss_consistency', 'transported_power_vs_emitters',
  'pump_pressure_vs_network', 'expansion_vessel', 'domestic_simultaneity', 'gravity_flow',
  'insulation_heat_loss_consistency');

create or replace function public.engine_rule(p_rule public.check_rule) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_rule = 'smoke_threshold' then 'threshold'
    when p_rule = 'smoke_ratio_min' then 'ratio_min'
    when p_rule = 'smoke_ratio_max' then 'ratio_max'
    when p_rule = 'smoke_opening_velocity' then 'duct_air_velocity_max'
    when p_rule = 'smoke_class_match' then 'classification_match'
    when p_rule = 'emergency_illuminance' then 'threshold'
    when p_rule = 'fire_safety_class_match' then 'classification_match'
    when p_rule = 'fire_safety_pipe_velocity' then 'pipe_water_velocity_max'
    -- Every other alias is named after the engine rule it runs.
    when p_rule::text like 'fire\_safety\_%' then substr(p_rule::text, 13)
    else p_rule::text
  end;
$$;

create or replace function public.is_fire_safety_rule(p_rule public.check_rule) returns boolean
language sql immutable set search_path = '' as $$
  select p_rule in ('emergency_illuminance', 'power_budget', 'battery_autonomy', 'loop_capacity',
      'sprinkler_design_flow', 'head_discharge', 'sprinkler_pressure_vs_path',
      'hazen_williams_consistency', 'water_supply_vs_demand', 'tank_volume')
    or p_rule::text like 'fire\_safety\_%'
    or public.is_smoke_rule(p_rule);
$$;

-- The fire safety alias of a rule that is not a fire safety one, or null.
create or replace function public.fire_safety_alias(p_rule public.check_rule)
returns public.check_rule
language sql stable set search_path = '' as $$
  select case
    when public.is_fire_safety_rule(p_rule) then null
    when p_rule = 'classification_match' then 'fire_safety_class_match'
    when p_rule = 'pipe_water_velocity_max' then 'fire_safety_pipe_velocity'
    else 'fire_safety_' || p_rule::text
  end::public.check_rule;
$$;

-- The smoke control rule that runs a generic rule (R27), or null: the five of smoke control keep
-- their own subjects, which a smoke control practitioner validates.
create function public.smoke_alias(p_rule public.check_rule) returns public.check_rule
language sql immutable set search_path = '' as $$
  select case p_rule
    when 'threshold' then 'smoke_threshold'
    when 'ratio_min' then 'smoke_ratio_min'
    when 'ratio_max' then 'smoke_ratio_max'
    when 'duct_air_velocity_max' then 'smoke_opening_velocity'
    when 'classification_match' then 'smoke_class_match'
  end::public.check_rule;
$$;

-- No rule without a fire safety version, and each under the version its engine rule runs.
do $$
declare
  v_missing text;
begin
  select string_agg(e.enumlabel, ', ') into v_missing
  from pg_catalog.pg_enum e
  join pg_catalog.pg_type t on t.oid = e.enumtypid
  where t.typnamespace = 'public'::regnamespace and t.typname = 'check_rule'
    and not public.is_fire_safety_rule(e.enumlabel::public.check_rule)
    and not exists (
      select 1 from public.validation_subject g
      join public.validation_subject a
        on a.rule = public.fire_safety_alias(g.rule) and a.version = g.version
      where g.rule = e.enumlabel::public.check_rule and g.enabled and a.enabled
        and a.fire_safety
        and public.engine_rule(a.rule) = public.engine_rule(g.rule));
  if v_missing is not null then
    raise exception 'rules without a fire safety alias at their version: %', v_missing;
  end if;
end;
$$;

-- 2. The terms ----------------------------------------------------------------------------------
-- A text as src/lib/datasheet/fire-safety.ts folds it: accents and case folded, punctuation as
-- one space, each word of more than three letters without its plural ending, a space at both
-- ends.
create function public.fold_text(p_text text) returns text
language sql immutable set search_path = '' as $$
  select ' ' || btrim(regexp_replace(
    regexp_replace(
      lower(regexp_replace(normalize(coalesce(p_text, ''), NFKD), '[̀-ͯ]', '', 'g')),
      '[^a-z0-9]+', ' ', 'g'),
    '([a-z0-9]{3})[sx]\M', '\1', 'g')) || ' ';
$$;

-- Whether a text names fire safety, in French or English: everything a datasheet of R28 is read
-- by (a fire or smoke damper, emergency lighting, fire detection and alarm, sprinkler
-- equipment), and the words of fire and smoke themselves. The reading leans towards finding
-- one: a false positive only hides a result that finds no gap, and a person marks the
-- requirement either way.
-- The terms are written here as a person reads them and folded once, when the function is
-- created: it runs on every result displayed.
do $do$
declare
  v_terms constant text[] := array[
        -- fire and smoke
        'incendie', 'feu', 'fumée', 'flamme', 'fire', 'smoke', 'exutoire', 'DENFC',
        'cantonnement', 'compartimentage', 'extincteur', 'extinction automatique à eau',
        'dispositif actionné de sécurité', 'DAS', 'issue de secours',
        -- dampers
        'coupe feu', 'pare flamme', 'clapet CF', 'CCF',
        -- emergency lighting
        'BAES', 'BAEH', 'bloc autonome', 'éclairage de sécurité', 'éclairage sécurité',
        'éclairage d''évacuation', 'éclairage évacuation', 'anti panique', 'antipanique',
        -- fire detection and alarm
        'équipement de contrôle et de signalisation', 'SSI', 'CMSI', 'déclencheur manuel',
        'diffuseur sonore', 'diffuseur lumineux', 'dispositif sonore d''alarme',
        'alimentation électrique de sécurité', 'AES', 'UGA', 'unité de gestion d''alarme',
        'EN 54', 'manual call point', 'call point', 'sounder', 'heat detector', 'beam detector',
        -- sprinkler equipment
        'tête d''extinction', 'poste de contrôle', 'poste d''alarme', 'soupape d''alarme',
        'jockey pump', 'alarm valve', 'alarm valve set', 'deluge valve', 'wet pipe valve',
        'dry pipe valve'
      ];
  v_folded text[];
begin
  select array_agg(distinct public.fold_text(term)) into v_folded from unnest(v_terms) term;
  execute format($sql$
    create function public.names_fire_safety(p_text text) returns boolean
    language sql immutable set search_path = '' as $fn$
      select exists (select 1 from unnest(%L::text[]) term where strpos(f.folded, term) > 0)
        or f.folded ~ (' (desenfum[a-z]*|sprinkl[a-z]*'
          || '|(detecteur|detection|centrale|tableau|alarme|declencheur|diffuseur|systeme|equipement)'
          || '( [a-z0-9]+){0,3} (incendie|fumee|flamme)'
          -- Heat beside a detector only: a heat pump or a heat recovery is no fire safety.
          || '|(detecteur|detection|declencheur)( [a-z0-9]+){0,3} chaleur'
          || '|(emergency|escape|exit|safety)( [a-z0-9]+){0,2} (light|lighting|luminaire|sign)'
          || ') ')
      -- `offset 0`: folded once, not once for each term.
      from (select public.fold_text(p_text) as folded offset 0) f;
    $fn$
  $sql$, v_folded);
end
$do$;

-- 3. A person's mark ----------------------------------------------------------------------------
-- Insert-only, as the mark of a datasheet is (R28): the latest row of a requirement is current,
-- and a row with no value gives it back to the reading of its terms.
create table public.requirement_fire_safety (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  requirement_id uuid not null,
  -- true or false: a person's choice; null: back to the automatic reading.
  fire_safety boolean,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (requirement_id, project_id) references public.requirement (id, project_id)
);
create index requirement_fire_safety_requirement_idx
  on public.requirement_fire_safety (requirement_id, seq desc);

create trigger requirement_fire_safety_refuse_update before update
on public.requirement_fire_safety for each row execute function public.refuse_update();
create trigger requirement_fire_safety_refuse_delete before delete
on public.requirement_fire_safety for each row execute function public.refuse_delete();
create trigger requirement_fire_safety_refuse_truncate before truncate
on public.requirement_fire_safety for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.requirement_fire_safety
for each row execute function public.audit_row();

alter table public.requirement_fire_safety enable row level security;
create policy second_factor on public.requirement_fire_safety as restrictive for all
  to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- Our accounts, within their work packages: the requirement itself is read under its own policy.
create policy requirement_fire_safety_select on public.requirement_fire_safety for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and requirement_id in (select r.id from public.requirement r)));

revoke all on public.requirement_fire_safety from anon, authenticated;
grant select on public.requirement_fire_safety to authenticated;
revoke insert, update, delete, truncate on public.requirement_fire_safety from service_role;
revoke all on sequence public.requirement_fire_safety_seq_seq from anon, authenticated;

-- Why a requirement is a fire safety one: 'package' (smoke control, sprinkler, low current),
-- 'person' (marked so), 'term' (no person decided and its text names fire safety), or null. The
-- text is the one of the version given, or of the validated version in force.
create function public.fire_safety_reason(p_requirement_id uuid, p_version_id uuid default null)
returns text
language sql stable security definer set search_path = '' as $$
  select case
    when exists (
      select 1 from public.requirement r
      join public.work_package w on w.id = r.work_package_id
      where r.id = p_requirement_id and w.trade in ('smoke_control', 'sprinkler', 'low_current'))
      then 'package'
    when m.fire_safety then 'person'
    when m.fire_safety is false then null
    when exists (
      select 1 from public.requirement_version v
      where v.requirement_id = p_requirement_id
        and v.id = coalesce(p_version_id, public.validated_requirement_version(p_requirement_id))
        and public.names_fire_safety(v.text || ' ' || coalesce(v.passage, '')))
      then 'term'
  end
  from (select 1) one
  left join lateral (
    select x.fire_safety from public.requirement_fire_safety x
    where x.requirement_id = p_requirement_id order by x.seq desc limit 1
  ) m on true;
$$;

-- Why a check is a fire safety one: the work package of its deliverable, or its requirement.
create function public.check_fire_safety(p_deliverable_id uuid, p_requirement_id uuid,
  p_version_id uuid default null)
returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select 'package' from public.deliverable d
     join public.work_package w on w.id = d.work_package_id
     where d.id = p_deliverable_id and w.trade in ('smoke_control', 'sprinkler', 'low_current')),
    public.fire_safety_reason(p_requirement_id, p_version_id));
$$;

/**
 * Marks a requirement as a fire safety one (true), as not (false), or gives it back to the
 * reading of its terms (null). Saying it is one is open to the roles that set up and review
 * checks; lifting it, which may show results that find no gap, is not left to the producer of
 * the checks alone. A requirement of a smoke control, sprinkler or low-current work package
 * stays a fire safety one. Never an external party.
 */
create function public.set_requirement_fire_safety(p_requirement_id uuid, p_fire_safety boolean)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_requirement public.requirement;
  v_id uuid;
begin
  perform public.require_aal2();
  select r.* into v_requirement from public.requirement r where r.id = p_requirement_id;
  if v_requirement.id is null or public.access_level(v_requirement.project_id) is null
     or public.access_level(v_requirement.project_id) = 'external' then
    raise exception 'requirement % not found', p_requirement_id
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_scope_of('requirement', p_requirement_id);
  perform public.require_role(v_requirement.project_id, case
    when p_fire_safety then array['producer', 'change_manager', 'checker', 'approver']
    else array['change_manager', 'checker', 'approver']
  end::public.project_role[]);
  perform public.lock_project_access(v_requirement.project_id);
  -- The lock the guards of a check take: a mark and a check set up at once follow each other.
  perform pg_advisory_xact_lock(726177, hashtext(p_requirement_id::text));
  if p_fire_safety is not true and public.fire_safety_reason(p_requirement_id) = 'package' then
    raise exception 'a requirement of a fire safety work package is a fire safety requirement'
      using errcode = 'check_violation';
  end if;
  insert into public.requirement_fire_safety (project_id, requirement_id, fire_safety, author_id)
  values (v_requirement.project_id, p_requirement_id, p_fire_safety, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * The fire safety requirements of a project the caller reads, with the reason and the current
 * mark of a person (null: none), for the screens. A requirement a person marked as not fire
 * safety is listed too, with a null reason, so that its mark can be taken back.
 */
create function public.fire_safety_requirements(p_project_id uuid)
returns table (requirement_id uuid, reason text, marked boolean, marked_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if coalesce(public.access_level(p_project_id), 'external') = 'external' then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  return query
  select r.id, public.fire_safety_reason(r.id), m.fire_safety, m.created_at
  from public.requirement r
  left join lateral (
    select x.fire_safety, x.created_at from public.requirement_fire_safety x
    where x.requirement_id = r.id order by x.seq desc limit 1
  ) m on true
  where r.project_id = p_project_id
    and public.in_scope(r.project_id, r.work_package_id)
    and (m.fire_safety is not null or public.fire_safety_reason(r.id) is not null);
end;
$$;

-- 4. The guards ---------------------------------------------------------------------------------
drop trigger rule_check_fire_safety_package_guard on public.rule_check;
drop trigger check_result_fire_safety_package_guard on public.check_result;
drop function public.rule_check_fire_safety_package_guard();
drop function public.check_result_fire_safety_package_guard();
drop function public.check_in_fire_safety_package(uuid, uuid);

-- Whether the checks of a requirement are smoke control ones: its work package, the one of the
-- deliverable, or a smoke control check it already carries (R27).
create function public.check_is_smoke(p_deliverable_id uuid, p_requirement_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_smoke_package((select d.work_package_id from public.deliverable d
                                  where d.id = p_deliverable_id))
    or public.is_smoke_package((select r.work_package_id from public.requirement r
                                where r.id = p_requirement_id))
    or exists (select 1 from public.rule_check c
               where c.requirement_id = p_requirement_id and public.is_smoke_rule(c.rule));
$$;

-- The rule a check of this deliverable and requirement runs under: the rule itself when it is a
-- fire safety one or when nothing makes the check fire safety, else its smoke control rule
-- (smoke control, where one exists) or its fire safety alias.
create function public.fire_safety_rule_for(p_rule public.check_rule, p_deliverable_id uuid,
  p_requirement_id uuid, p_version_id uuid)
returns public.check_rule
language sql stable security definer set search_path = '' as $$
  select case
    when public.is_fire_safety_rule(p_rule) then p_rule
    when public.check_is_smoke(p_deliverable_id, p_requirement_id)
      then coalesce(public.smoke_alias(p_rule), public.fire_safety_alias(p_rule))
    when public.check_fire_safety(p_deliverable_id, p_requirement_id, p_version_id) is not null
      then public.fire_safety_alias(p_rule)
    else p_rule
  end;
$$;

-- At set-up. It runs after the emergency lighting guard and before the smoke control one
-- (triggers of a table fire in the order of their names).
create function public.rule_check_fire_safety_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- One lock per requirement, as the other guards take it, then the rows that decide, locked
  -- against a concurrent move.
  perform pg_advisory_xact_lock(726177, hashtext(new.requirement_id::text));
  if public.is_fire_safety_rule(new.rule) then
    return new;
  end if;
  perform 1 from public.deliverable d where d.id = new.deliverable_id for share;
  perform 1 from public.requirement r where r.id = new.requirement_id for share;
  new.rule := public.fire_safety_rule_for(new.rule, new.deliverable_id, new.requirement_id, null);
  if new.rule is null then
    raise exception 'this rule has no fire safety version' using errcode = 'AR041';
  end if;
  return new;
end;
$$;
create trigger rule_check_fire_safety_guard before insert on public.rule_check
for each row execute function public.rule_check_fire_safety_guard();

-- At each result: a check set up before its requirement became a fire safety one records its
-- result under the alias (same engine rule, same version).
create function public.check_result_fire_safety_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_check public.rule_check;
begin
  if new.state not in ('satisfied', 'violated', 'not_verifiable')
     or public.is_fire_safety_rule(new.rule) then
    return new;
  end if;
  select c.* into v_check from public.rule_check c where c.id = new.check_id;
  new.rule := public.fire_safety_rule_for(new.rule, v_check.deliverable_id,
    v_check.requirement_id, new.requirement_version_id);
  if new.rule is null then
    raise exception 'this rule has no fire safety version' using errcode = 'AR041';
  end if;
  return new;
end;
$$;
create trigger check_result_fire_safety_guard before insert on public.check_result
for each row execute function public.check_result_fire_safety_guard();

-- The smoke control guard no longer refuses a rule: the guard above has turned it into a fire
-- safety one. It keeps what only it knows: a smoke control check never joins checks whose
-- results show unmasked, and a deliverable says its work package in a project with smoke
-- control.
create or replace function public.rule_check_smoke_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_package uuid;
begin
  perform pg_advisory_xact_lock(726177, hashtext(new.requirement_id::text));
  select d.work_package_id into v_package from public.deliverable d
  where d.id = new.deliverable_id for share;
  perform 1 from public.requirement r where r.id = new.requirement_id for share;
  if public.is_smoke_rule(new.rule) then
    -- The first smoke control check makes its requirement a smoke control requirement: it does
    -- not join a check with a rule that is not a fire safety one whose results show unmasked.
    -- A check that a smoke control package already covers (its deliverable or its requirement
    -- moved there with it) is displayed masked (5) and refuses nothing: it keeps its rule for
    -- good, and would close its requirement to every later check (automated review).
    if exists (select 1 from public.rule_check c
               where c.requirement_id = new.requirement_id
                 and not public.is_fire_safety_rule(c.rule)
                 and not public.check_is_smoke(c.deliverable_id, c.requirement_id))
    then
      raise exception 'requirement % already has checks with a rule other than smoke control',
        new.requirement_id using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if public.is_fire_safety_rule(new.rule) then
    return new;
  end if;
  if public.check_is_smoke(new.deliverable_id, new.requirement_id) then
    raise exception 'a check on a smoke control work package uses a smoke control rule'
      using errcode = 'check_violation';
  end if;
  -- In a project with a smoke control work package, a deliverable says which package it belongs
  -- to before it takes a check with a rule that is not a fire safety one.
  if new.deliverable_id is not null and v_package is null and exists (
    select 1 from public.work_package w
    where w.project_id = new.project_id and w.trade = 'smoke_control'
  ) then
    raise exception 'deliverable % has no work package in a project with smoke control',
      new.deliverable_id using errcode = 'AR040';
  end if;
  return new;
end;
$$;

-- A deliverable or a requirement moves into a smoke control package with its checks: those of a
-- rule that is not a fire safety one are displayed as fire safety results nobody validated (5)
-- and record their next result under a fire safety rule.
drop trigger work_package_smoke_guard on public.deliverable;
drop trigger work_package_smoke_guard on public.requirement;
drop function public.work_package_smoke_guard();

-- 5. What is displayed --------------------------------------------------------------------------
-- A result recorded under a rule that is not a fire safety one, on a check that is one now.
create function public.result_outside_fire_safety(p_check_id uuid, p_rule public.check_rule,
  p_version_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select not public.is_fire_safety_rule(p_rule) and coalesce((
    select public.check_is_smoke(c.deliverable_id, c.requirement_id)
      or public.check_fire_safety(c.deliverable_id, c.requirement_id, p_version_id) is not null
    from public.rule_check c where c.id = p_check_id), false);
$$;

-- The state of a result as displayed: the one of its rule (displayed_check_state), and, for a
-- result outside fire safety on a fire safety check, the one of a fire safety rule nobody
-- validated, whatever the status of the rule it was recorded under.
create function public.displayed_result_state(p_check_id uuid, p_state text,
  p_rule public.check_rule, p_rule_version integer, p_version_id uuid)
returns text
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select case
    when p_state in ('satisfied', 'violated')
      and public.result_outside_fire_safety(p_check_id, p_rule, p_version_id)
      then case p_state when 'satisfied' then 'not_shown_fire_safety' else 'possible_gap' end
    else public.displayed_check_state(p_state, p_rule, p_rule_version)
  end;
$$;

create or replace view public.displayed_check_result with (security_invoker = true) as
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
  k.displayed_state as displayed_computed_state,
  k.indicative as computed_indicative,
  not exists (
    select 1 from public.check_result y where y.check_id = r.check_id and y.seq > r.seq
  ) as is_current
from public.check_result r
cross join lateral (
  select public.displayed_result_state(r.check_id, r.state::text, r.rule, r.rule_version,
    r.requirement_version_id) as displayed_state
) d
cross join lateral (select d.displayed_state = 'not_shown_fire_safety' as masked) m
left join lateral (
  select public.displayed_result_state(x.check_id, x.state::text, x.rule, x.rule_version,
      x.requirement_version_id) as displayed_state,
    x.rule_version is not null
      and public.subject_status('rule', x.rule::text, x.rule_version) <> 'validated' as indicative
  from public.check_result x
  where r.state = 'not_applicable' and x.check_id = r.check_id and x.seq < r.seq
    and x.state <> 'not_applicable'
  order by x.seq desc limit 1
) k on true;

-- Such a result is to run again: the next one is recorded under the fire safety rule.
create or replace function public.result_stale(p_result_id uuid, p_as_of timestamptz default now())
returns boolean
language sql stable set search_path = '' as $$
  select exists (
      select 1 from public.check_revalidation x
      where x.result_id = p_result_id and x.created_at <= p_as_of)
    or coalesce((
      select r.requirement_version_id is distinct from public.requirement_version_applicable(
          c.requirement_id, (p_as_of at time zone 'utc')::date, p_as_of)
      from public.check_result r
      join public.rule_check c on c.id = r.check_id
      where r.id = p_result_id and r.requirement_version_id is not null), false)
    or coalesce((
      select public.rule_superseded(r.rule, r.rule_version, p_as_of)
        -- As it stands now, whatever the date asked: a mark carries no retroactive reading.
        or (r.state in ('satisfied', 'violated', 'not_verifiable')
          and public.result_outside_fire_safety(r.check_id, r.rule, r.requirement_version_id))
      from public.check_result r where r.id = p_result_id), false);
$$;

create or replace function public.checks_as_of(p_project_id uuid, p_as_of timestamptz default now())
returns table (check_id uuid, deliverable_id uuid, object_label text, rule public.check_rule,
  result_id uuid, state text, assurance public.assurance_level, value_num text, value_den text,
  value_decimal text, unit text, requirement_version_id uuid, result_at timestamptz,
  revalidation_reason text, rule_version integer, indicative boolean)
language sql stable set search_path = '' as $$
  select c.id, c.deliverable_id, c.object_label, c.rule, r.id,
    case when v.id is not null or t.stale then 'to_revalidate' else d.displayed_state end,
    r.assurance,
    case when d.masked then null else r.value_num end,
    case when d.masked then null else r.value_den end,
    case when d.masked then null else r.value_decimal end,
    case when d.masked then null else r.unit end,
    r.requirement_version_id, r.created_at,
    coalesce(v.reason, case
      when not t.stale then null
      when public.rule_superseded(r.rule, r.rule_version, p_as_of)
        then 'the rule was revised since this result'
      when public.result_outside_fire_safety(c.id, r.rule, r.requirement_version_id)
        then 'the requirement is a fire safety one since this result'
      else 'requirement version in force changed' end),
    r.rule_version,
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
    select r.id is not null and public.result_stale(r.id, p_as_of) as stale
  ) t
  cross join lateral (
    select s.state as displayed_state, s.state = 'not_shown_fire_safety' as masked
    from (select public.displayed_result_state(c.id, r.state::text, r.rule, r.rule_version,
      r.requirement_version_id) as state) s
  ) d
  where c.project_id = p_project_id and c.created_at <= p_as_of and c.deliverable_id is not null
  order by c.created_at, c.id;
$$;

create or replace function public.blocking_results(p_revision_id uuid) returns setof uuid
language sql stable set search_path = '' as $$
  select (c ->> 'result_id')::uuid
  from public.revision r
  cross join lateral jsonb_array_elements(r.content) c
  left join public.check_result x on x.id = (c ->> 'result_id')::uuid
  left join lateral (
    select y.rule, y.rule_version, y.requirement_version_id from public.check_result y
    where y.check_id = x.check_id and y.seq < x.seq and y.state <> 'not_applicable'
    order by y.seq desc limit 1
  ) k on true
  where r.id = p_revision_id
    and (
      c ->> 'result_id' is null
      or public.displayed_result_state(x.check_id, c ->> 'state', x.rule, x.rule_version,
          x.requirement_version_id)
        not in ('satisfied', 'not_applicable')
      or ((c ->> 'state') = 'not_applicable' and (
        (c ->> 'computed_state') <> 'satisfied'
        or public.no_gap_hidden(coalesce(k.rule, x.rule), k.rule_version)
        or public.result_outside_fire_safety(x.check_id, coalesce(k.rule, x.rule),
          k.requirement_version_id)
      ))
      -- Computed by a version of the rule that has since been revised, or set aside as not
      -- applicable on top of such a result.
      or public.rule_superseded(x.rule, x.rule_version)
      or ((c ->> 'state') = 'not_applicable' and public.rule_superseded(k.rule, k.rule_version))
    )
    and not exists (
      select 1 from public.derogation d
      where d.revision_id = r.id and d.result_id = (c ->> 'result_id')::uuid
    );
$$;

-- The dashboard, the sampled audit and the inventory of a note display the same state: one
-- expression changes in each.
do $$
declare
  v_function regprocedure;
  v_definition text;
  v_old constant text := 'public.displayed_check_state(r.state::text, r.rule, r.rule_version)';
  v_new constant text := 'public.displayed_result_state(r.check_id, r.state::text, r.rule, '
    || 'r.rule_version, r.requirement_version_id)';
begin
  foreach v_function in array array[
    'public.dashboard_counts(uuid)'::regprocedure,
    'public.audit_population(uuid, timestamptz, timestamptz)'::regprocedure,
    'public.note_items(uuid)'::regprocedure
  ] loop
    v_definition := pg_get_functiondef(v_function);
    if position(v_old in v_definition) = 0 then
      raise exception '% no longer holds the expression this migration replaces', v_function;
    end if;
    execute replace(v_definition, v_old, v_new);
  end loop;
end;
$$;

-- A revision is not submitted on such a result: it is run again first.
create or replace function public.submit_revision(p_deliverable_id uuid, p_label text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_content jsonb;
  v_digest text;
  v_check jsonb;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('deliverable', p_deliverable_id);
  select d.project_id into v_project_id from public.deliverable d where d.id = p_deliverable_id;
  perform public.require_role(v_project_id, array['producer']::public.project_role[]);
  perform 1 from public.deliverable d where d.id = p_deliverable_id for update;
  v_content := public.deliverable_content(p_deliverable_id);
  if jsonb_array_length(v_content) = 0 then
    raise exception 'deliverable % has no check to submit', p_deliverable_id using errcode = 'AR005';
  end if;
  -- The automatic controls: every check has a result computed on its current inputs.
  for v_check in select value from jsonb_array_elements(v_content) loop
    if v_check ->> 'result_id' is null or (v_check ->> 'state') not in ('not_applicable')
       and (v_check ->> 'result_snapshot') is distinct from public.snapshot_digest(
         public.check_snapshot((v_check ->> 'check_id')::uuid)) then
      raise exception 'check % has no result on its current inputs: run it before submitting',
        v_check ->> 'check_id' using errcode = 'AR005';
    end if;
    -- And by the version of its rule the application runs now. A check set aside as not
    -- applicable carries no version of its own: the result it rests on does.
    if exists (
      select 1 from public.check_result x
      left join lateral (
        select y.rule, y.rule_version from public.check_result y
        where y.check_id = x.check_id and y.seq < x.seq and y.state <> 'not_applicable'
        order by y.seq desc limit 1
      ) k on true
      where x.id = (v_check ->> 'result_id')::uuid
        and (public.rule_superseded(x.rule, x.rule_version)
          or (x.state = 'not_applicable' and public.rule_superseded(k.rule, k.rule_version)))
    ) then
      raise exception
        'check % was computed by an earlier version of its rule: run it again before submitting',
        v_check ->> 'check_id' using errcode = 'AR005';
    end if;
    -- And under a fire safety rule when its requirement is a fire safety one: a result recorded
    -- before the requirement became one is run again, as is the result a check set aside rests on.
    if exists (
      select 1 from public.check_result x
      left join lateral (
        select y.rule, y.requirement_version_id from public.check_result y
        where y.check_id = x.check_id and y.seq < x.seq and y.state <> 'not_applicable'
        order by y.seq desc limit 1
      ) k on true
      where x.id = (v_check ->> 'result_id')::uuid
        and case
          when x.state in ('satisfied', 'violated', 'not_verifiable')
            then public.result_outside_fire_safety(x.check_id, x.rule, x.requirement_version_id)
          when x.state = 'not_applicable' and k.rule is not null
            then public.result_outside_fire_safety(x.check_id, k.rule, k.requirement_version_id)
          else false
        end
    ) then
      raise exception
        'check % was computed before its requirement was a fire safety one: run it again before submitting',
        v_check ->> 'check_id' using errcode = 'AR005';
    end if;
  end loop;
  v_digest := public.snapshot_digest(v_content);
  insert into public.revision (project_id, deliverable_id, label, content, content_digest,
    submitted_by)
  values (v_project_id, p_deliverable_id, p_label, v_content, v_digest, auth.uid())
  returning id into v_id;
  insert into public.revision_transition (project_id, revision_id, action, stage, author_id,
    content_digest)
  values (v_project_id, v_id, 'submit', 'checking', auth.uid(), v_digest);
  return v_id;
end;
$$;

revoke execute on function public.smoke_alias, public.fold_text, public.names_fire_safety,
  public.fire_safety_reason, public.check_fire_safety, public.check_is_smoke,
  public.fire_safety_rule_for, public.rule_check_fire_safety_guard,
  public.check_result_fire_safety_guard, public.result_outside_fire_safety,
  public.displayed_result_state, public.set_requirement_fire_safety,
  public.fire_safety_requirements from public, anon, authenticated;
grant execute on function public.set_requirement_fire_safety, public.fire_safety_requirements
  to authenticated;
-- Called by the view and by functions that run with the caller's rights. They answer one
-- question, whether a check is a fire safety one, and return nothing of a project's content.
grant execute on function public.result_outside_fire_safety, public.displayed_result_state
  to authenticated;
