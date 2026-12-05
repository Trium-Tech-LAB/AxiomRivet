-- 0.9 (R20, R23 to R25, R27, R29): checks set up with the rules of docs/RULES-HVAC.md.
--
-- 1. The validation catalog (R5a) gains each new rule version, and the smoke control rules as
--    fire safety subjects.
-- 2. Inputs: list items (`supply.1`, `section.2.length`), optional inputs, labels for a stated
--    class, and negative temperatures in degrees Celsius.
-- 3. Requirements: a required class with its scales, validated by a person as one requirement
--    version.
-- 4. Which rule binds which requirement, and the frozen snapshot of a run.
-- 5. A check on a smoke control work package uses a smoke control rule only.
--
-- No value of any trade is written here: thresholds, margins, densities, heat capacities and
-- class scales come from requirements and values a person validated.

-- 1. Catalog. Versions are those of engine/src/kinds.rs and engine/src/lib.rs; a smoke control
--    rule has the version of the engine rule it runs. Pipe velocity version 3 (minimum velocity)
--    came with the engine of PR 16 and had no catalog row yet: without it a pipe check could not
--    record its result.
insert into public.validation_subject (kind, key, version, fire_safety, enabled, rule) values
  ('rule', 'pipe_water_velocity_max', 3, false, true, 'pipe_water_velocity_max'),
  ('rule', 'ratio_min', 1, false, true, 'ratio_min'),
  ('rule', 'ratio_max', 1, false, true, 'ratio_max'),
  ('rule', 'sum_balance', 1, false, true, 'sum_balance'),
  ('rule', 'supply_extract_overpressure', 1, false, true, 'supply_extract_overpressure'),
  ('rule', 'supply_extract_underpressure', 1, false, true, 'supply_extract_underpressure'),
  ('rule', 'fan_pressure_vs_network', 1, false, true, 'fan_pressure_vs_network'),
  ('rule', 'installed_power_vs_load', 1, false, true, 'installed_power_vs_load'),
  ('rule', 'stated_duct_velocity', 1, false, true, 'stated_duct_velocity'),
  ('rule', 'coil_power_consistency', 1, false, true, 'coil_power_consistency'),
  ('rule', 'water_flow_consistency', 1, false, true, 'water_flow_consistency'),
  ('rule', 'heat_recovery_efficiency', 1, false, true, 'heat_recovery_efficiency'),
  ('rule', 'classification_match', 1, false, true, 'classification_match'),
  ('rule', 'smoke_threshold', 2, true, true, 'smoke_threshold'),
  ('rule', 'smoke_ratio_min', 1, true, true, 'smoke_ratio_min'),
  ('rule', 'smoke_ratio_max', 1, true, true, 'smoke_ratio_max'),
  ('rule', 'smoke_opening_velocity', 2, true, true, 'smoke_opening_velocity'),
  ('rule', 'smoke_class_match', 1, true, true, 'smoke_class_match');

-- A smoke control rule is a fire safety subject in every version, so that a later version can never
-- be added unmasked (expert review).
create function public.is_smoke_rule(p_rule public.check_rule) returns boolean
language sql immutable set search_path = '' as $$
  select p_rule::text like 'smoke\_%';
$$;
alter table public.validation_subject add constraint validation_subject_smoke_fire_safety
  check (rule is null or not public.is_smoke_rule(rule) or fire_safety);

-- The engine rule a check rule runs: a smoke control rule runs a generic one.
create function public.engine_rule(p_rule public.check_rule) returns text
language sql immutable set search_path = '' as $$
  select case p_rule
    when 'smoke_threshold' then 'threshold'
    when 'smoke_ratio_min' then 'ratio_min'
    when 'smoke_ratio_max' then 'ratio_max'
    when 'smoke_opening_velocity' then 'duct_air_velocity_max'
    when 'smoke_class_match' then 'classification_match'
    else p_rule::text
  end;
$$;

-- 2. Inputs.
-- Required single inputs, in the order the snapshot lists them (unchanged for the first three
-- rules, so that their snapshots and digests stay as they were).
create or replace function public.rule_inputs(p_rule public.check_rule) returns text[]
language sql immutable set search_path = '' as $$
  select case public.engine_rule(p_rule)
    when 'duct_air_velocity_max' then array['flow', 'area']
    when 'pipe_water_velocity_max' then array['flow', 'diameter']
    when 'threshold' then array['value']
    when 'ratio_min' then array['numerator', 'denominator']
    when 'ratio_max' then array['numerator', 'denominator']
    when 'sum_balance' then array['total']
    when 'fan_pressure_vs_network' then array['fan_available']
    when 'stated_duct_velocity' then array['flow', 'area', 'stated']
    when 'coil_power_consistency' then array['flow', 'density', 'heat_capacity', 'temperature_in',
      'temperature_out', 'stated']
    when 'water_flow_consistency' then array['power', 'density', 'heat_capacity',
      'temperature_supply', 'temperature_return', 'stated']
    when 'heat_recovery_efficiency' then array['temperature_outdoor', 'temperature_extract',
      'temperature_supply']
    else array[]::text[]
  end;
$$;

-- Optional single inputs: read when present (the density of the fittings' dynamic pressure).
create function public.rule_optional_inputs(p_rule public.check_rule) returns text[]
language sql immutable set search_path = '' as $$
  select case public.engine_rule(p_rule)
    when 'fan_pressure_vs_network' then array['density']
    else array[]::text[]
  end;
$$;

-- List inputs, as `prefix` (items named prefix.N) or `prefix.field` (items prefix.N.field), N from
-- 1 to 100 (the engine's limit). The engine refuses a list with a gap.
create function public.rule_list_inputs(p_rule public.check_rule) returns text[]
language sql immutable set search_path = '' as $$
  select case public.engine_rule(p_rule)
    when 'sum_balance' then array['part']
    when 'supply_extract_overpressure' then array['supply', 'extract']
    when 'supply_extract_underpressure' then array['supply', 'extract']
    when 'installed_power_vs_load' then array['installed', 'load']
    when 'fan_pressure_vs_network' then array['section.loss_per_m', 'section.length',
      'fitting.zeta', 'fitting.velocity', 'component']
    when 'classification_match' then array['stated_class']
    else array[]::text[]
  end;
$$;

-- The list entry (`prefix` or `prefix.field`) an input name is an item of, or null.
create function public.list_entry_of(p_rule public.check_rule, p_name text) returns text
language sql immutable set search_path = '' as $$
  select e from unnest(public.rule_list_inputs(p_rule)) e
  where p_name ~ ('^' || split_part(e, '.', 1) || '\.([1-9][0-9]?|100)'
    || case when strpos(e, '.') > 0 then '\.' || split_part(e, '.', 2) else '' end || '$')
  limit 1;
$$;

create function public.rule_input_allowed(p_rule public.check_rule, p_name text) returns boolean
language sql immutable set search_path = '' as $$
  select p_name = any (public.rule_inputs(p_rule) || public.rule_optional_inputs(p_rule))
    or public.list_entry_of(p_rule, p_name) is not null;
$$;

-- A stated class component is a label, every other input a value with its unit.
create function public.is_label_input(p_name text) returns boolean
language sql immutable set search_path = '' as $$
  select p_name ~ '^stated_class\.';
$$;

-- A temperature in degrees Celsius may be negative, with a hyphen-minus or a minus sign (U+2212),
-- as the engine reads it; no other value may.
create function public.is_celsius(p_unit text) returns boolean
language sql immutable set search_path = '' as $$
  select lower(regexp_replace(p_unit, '\s', '', 'g')) in ('°c', 'degc');
$$;

alter table public.check_input
  add column label text check (char_length(btrim(label)) between 1 and 40 and label !~ '[[:cntrl:]]'),
  alter column value drop not null,
  alter column unit drop not null,
  drop constraint check_input_value_check,
  add constraint check_input_value_check check (
    value is null or public.is_written_value(value)
    or (public.is_celsius(unit) and left(value, 1) in ('-', U&'\2212')
      and public.is_written_value(substr(value, 2)))
  ),
  add constraint check_input_value_or_label check (
    (label is null) = (value is not null) and (value is null) = (unit is null)
  );

create or replace view public.current_check_input with (security_invoker = true) as
select distinct on (i.check_id, i.name) i.*
from public.check_input i
order by i.check_id, i.name, i.seq desc;

create or replace function public.check_input_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_rule public.check_rule := (select c.rule from public.rule_check c where c.id = new.check_id);
begin
  if not public.rule_input_allowed(v_rule, new.name) then
    raise exception 'input % is not read by the rule of check %', new.name, new.check_id
      using errcode = 'check_violation';
  end if;
  if public.is_label_input(new.name) <> (new.label is not null) then
    raise exception 'input % takes a %', new.name,
      case when public.is_label_input(new.name) then 'label' else 'value and unit' end
      using errcode = 'check_violation';
  end if;
  if new.source = 'passage' and not exists (
    select 1 from public.fragment f
    where f.id = new.fragment_id and f.project_id = new.project_id
      and strpos(f.text, new.passage) > 0
  ) then
    raise exception 'value passage is not an exact substring of its fragment'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- A label entered by a person (a component of a stated class), with its source: proposed until a
-- person validates it. The same checks as enter_check_input.
create function public.enter_check_label(
  p_check_id uuid,
  p_name text,
  p_label text,
  p_source public.value_source,
  p_fragment_id uuid default null,
  p_passage text default null,
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('rule_check', p_check_id),
    public.require_scope_of('fragment', p_fragment_id);
  select c.project_id into v_project_id from public.rule_check c where c.id = p_check_id;
  if v_project_id is null
     or not public.has_role(v_project_id, array['producer']::public.project_role[]) then
    raise exception 'check % not found', p_check_id using errcode = 'insufficient_privilege';
  end if;
  if p_source = 'drawing_zone' then
    raise exception 'a label comes from a passage or a person' using errcode = 'check_violation';
  end if;
  insert into public.check_input (project_id, check_id, name, status, label, source,
    fragment_id, passage, note, author_id)
  values (v_project_id, p_check_id, p_name, 'proposed', btrim(p_label), p_source, p_fragment_id,
    p_passage, p_note, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- The decision copies the label too.
create or replace function public.decide_check_input(
  p_revises_id uuid, p_status public.requirement_status
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.check_input;
  v_current uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('check_input', p_revises_id);
  select * into v_row from public.check_input i where i.id = p_revises_id;
  if v_row.id is null or not public.has_role(v_row.project_id,
      array['producer','checker']::public.project_role[]) then
    raise exception 'input % not found', p_revises_id using errcode = 'insufficient_privilege';
  end if;
  if p_status = 'proposed' then
    raise exception 'a decision validates or rejects' using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.rule_check c where c.id = v_row.check_id for update;
  select i.id into v_current from public.check_input i
  where i.check_id = v_row.check_id and i.name = v_row.name order by i.seq desc limit 1;
  if v_current <> p_revises_id then
    raise exception 'input % is no longer the current one', p_revises_id using errcode = 'AR003';
  end if;
  if v_row.status = p_status then
    return v_row.id;
  end if;
  insert into public.check_input (project_id, check_id, name, revises_id, status, value, unit,
    label, source, fragment_id, passage, document_id, page, rect, note, author_id)
  values (v_row.project_id, v_row.check_id, v_row.name, v_row.id, p_status, v_row.value,
    v_row.unit, v_row.label, v_row.source, v_row.fragment_id, v_row.passage, v_row.document_id,
    v_row.page, v_row.rect, v_row.note, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 3. A required class. One row per requirement version, written with the version by
--    decide_class_requirement: the person who validates the version validates the required
--    class and the order of each scale, from lowest to highest. Never updated.
create table public.requirement_class (
  requirement_version_id uuid primary key,
  project_id uuid not null references public.project (id) on delete cascade,
  -- At most 6 components, the engine's limit (MAX_CLASS_COMPONENTS in engine/src/kinds.rs).
  required text[] not null check (cardinality(required) between 1 and 6),
  -- One array of labels per component, from lowest to highest.
  scales jsonb not null check (jsonb_typeof(scales) = 'array'),
  created_at timestamptz not null default now(),
  foreign key (requirement_version_id, project_id)
    references public.requirement_version (id, project_id),
  check (jsonb_array_length(scales) = cardinality(required))
);

create trigger requirement_class_refuse_update before update on public.requirement_class
for each row execute function public.refuse_update();
create trigger requirement_class_refuse_delete before delete on public.requirement_class
for each row execute function public.refuse_delete();
create trigger requirement_class_refuse_truncate before truncate on public.requirement_class
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.requirement_class
for each row execute function public.audit_row();

-- A label as the engine compares it: no white space, lower case.
create function public.fold_label(p_label text) returns text
language sql immutable set search_path = '' as $$
  select lower(regexp_replace(p_label, '\s', '', 'g'));
$$;

-- Validates a requirement as a required class: a new validated version (unquantified) and its
-- class, in one step. Each scale holds 2 to 30 distinct labels of 1 to 40 characters, and the
-- required label of each component is on its scale. The same roles and scope as
-- decide_requirement.
create function public.decide_class_requirement(
  p_revises_id uuid,
  p_text text,
  p_passage text,
  p_required text[],
  p_scales jsonb,
  p_fragment_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_revised public.requirement_version;
  v_current uuid;
  v_version integer;
  v_id uuid;
  v_scale jsonb;
  v_labels text[];
  v_i integer;
begin
  perform public.require_aal2();
  perform public.require_scope_of('requirement_version', p_revises_id),
    public.require_scope_of('fragment', p_fragment_id);
  select * into v_revised from public.requirement_version v where v.id = p_revises_id;
  if v_revised.id is null or not public.has_role(v_revised.project_id,
      array['change_manager','approver','compliance_officer']::public.project_role[]) then
    raise exception 'requirement version % not found', p_revises_id
      using errcode = 'insufficient_privilege';
  end if;
  if p_required is null or cardinality(p_required) not between 1 and 6 or p_scales is null
     or jsonb_typeof(p_scales) <> 'array'
     or jsonb_array_length(p_scales) <> cardinality(p_required) then
    raise exception 'one scale per component of the required class, 1 to 6 components'
      using errcode = 'check_violation';
  end if;
  for v_i in 1 .. cardinality(p_required) loop
    v_scale := p_scales -> (v_i - 1);
    if jsonb_typeof(v_scale) <> 'array' or jsonb_array_length(v_scale) not between 2 and 30
       or exists (select 1 from jsonb_array_elements(v_scale) e where jsonb_typeof(e) <> 'string')
    then
      raise exception 'scale % holds 2 to 30 labels', v_i using errcode = 'check_violation';
    end if;
    v_labels := array(select e from jsonb_array_elements_text(v_scale) e);
    if exists (select 1 from unnest(v_labels) l
               where char_length(btrim(l)) not between 1 and 40 or l ~ '[[:cntrl:]]')
       or (select count(distinct public.fold_label(l)) from unnest(v_labels) l)
          <> cardinality(v_labels) then
      raise exception 'scale % repeats a label or holds an empty one', v_i
        using errcode = 'check_violation';
    end if;
    if p_required[v_i] is null or public.fold_label(p_required[v_i]) <> all (
      array(select public.fold_label(l) from unnest(v_labels) l)
    ) then
      raise exception 'the required label of component % is not on its scale', v_i
        using errcode = 'check_violation';
    end if;
  end loop;
  -- Serialises decisions on one requirement so that version numbers stay unique.
  perform 1 from public.requirement r where r.id = v_revised.requirement_id for update;
  select v.id into v_current from public.requirement_version v
  where v.requirement_id = v_revised.requirement_id order by v.seq desc limit 1;
  if v_current <> p_revises_id then
    raise exception 'requirement version % is no longer the current one', p_revises_id
      using errcode = 'AR003';
  end if;
  select coalesce(max(v.version), 0) + 1 into v_version
  from public.requirement_version v where v.requirement_id = v_revised.requirement_id;
  insert into public.requirement_version (project_id, requirement_id, fragment_id, revises_id,
    status, version, text, passage, origin, author_id)
  values (v_revised.project_id, v_revised.requirement_id,
    coalesce(p_fragment_id, v_revised.fragment_id), p_revises_id, 'validated', v_version, p_text,
    p_passage, 'human', auth.uid())
  returning id into v_id;
  insert into public.requirement_class (requirement_version_id, project_id, required, scales)
  values (v_id, v_revised.project_id, array(select btrim(x) from unnest(p_required) x), p_scales);
  return v_id;
end;
$$;

-- 4. Which rule binds which requirement. Each rule names its own condition.
create or replace function public.rule_applies(p_rule public.check_rule, p_version uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.requirement_version v
    where v.id = p_version and (
      case public.engine_rule(p_rule)
        when 'classification_match' then exists (
          select 1 from public.requirement_class k where k.requirement_version_id = v.id
        )
        else v.quantity_kind is not null and case public.engine_rule(p_rule)
          when 'threshold' then true
          when 'duct_air_velocity_max' then v.quantity_kind = 'velocity'
          -- Version 3 takes a minimum as well as a maximum.
          when 'pipe_water_velocity_max' then v.quantity_kind = 'velocity'
          when 'ratio_min' then v.comparator in ('ge', 'gt') and v.quantity_kind in ('ratio',
            'flow_per_occupant', 'flow_per_area', 'air_change_rate', 'power_per_area',
            'pressure_per_length')
          when 'ratio_max' then v.comparator in ('le', 'lt') and v.quantity_kind in ('ratio',
            'flow_per_occupant', 'flow_per_area', 'air_change_rate', 'power_per_area',
            'pressure_per_length')
          when 'sum_balance' then v.comparator in ('le', 'lt')
            and v.quantity_kind <> 'sound_level'
          when 'supply_extract_overpressure' then v.quantity_kind in ('volume_flow', 'ratio')
          when 'supply_extract_underpressure' then v.quantity_kind in ('volume_flow', 'ratio')
          when 'installed_power_vs_load' then v.quantity_kind in ('power', 'ratio')
          when 'fan_pressure_vs_network' then v.quantity_kind in ('pressure', 'ratio')
          when 'stated_duct_velocity' then v.comparator in ('le', 'lt')
            and v.quantity_kind in ('velocity', 'ratio')
          when 'coil_power_consistency' then v.comparator in ('le', 'lt')
            and v.quantity_kind in ('power', 'ratio')
          when 'water_flow_consistency' then v.comparator in ('le', 'lt')
            and v.quantity_kind in ('volume_flow', 'ratio')
          when 'heat_recovery_efficiency' then v.quantity_kind = 'ratio'
          else false
        end
      end
    )
  );
$$;

-- The frozen inputs of a run. The first three rules keep their snapshot exactly (so the digests of
-- their results stay as they were). The other rules add their optional inputs when present, and
-- their list items: every current item not rejected, in list order then item number; an item
-- still proposed refuses the run (AR001), a rejected one is left out. A class requirement adds
-- its required class and scales.
create or replace function public.check_snapshot(p_check_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_check public.rule_check;
  v_version public.requirement_version;
  v_class public.requirement_class;
  v_inputs jsonb := '[]';
  v_name text;
  v_input public.check_input;
  v_entries text[];
begin
  select * into v_check from public.rule_check c where c.id = p_check_id;
  if v_check.id is null then
    raise exception 'check % not found', p_check_id using errcode = 'foreign_key_violation';
  end if;
  select * into v_version from public.requirement_version v
  where v.id = public.validated_requirement_version(v_check.requirement_id);
  if v_version.id is null then
    raise exception 'requirement of check % is not validated', p_check_id using errcode = 'AR001';
  end if;
  -- A requirement decided again in another form (a class, another quantity) no longer fits a rule
  -- of 0.9: a named refusal rather than an engine error. The first three rules keep their
  -- behaviour (the engine answers not verifiable).
  if v_check.rule not in ('duct_air_velocity_max', 'pipe_water_velocity_max', 'threshold')
     and not public.rule_applies(v_check.rule, v_version.id) then
    raise exception 'the rule of check % no longer applies to its requirement', p_check_id
      using errcode = 'check_violation';
  end if;
  foreach v_name in array public.rule_inputs(v_check.rule) loop
    select * into v_input from public.check_input i
    where i.check_id = p_check_id and i.name = v_name order by i.seq desc limit 1;
    if v_input.id is null or v_input.status <> 'validated' then
      raise exception 'input % of check % is not validated', v_name, p_check_id
        using errcode = 'AR001';
    end if;
    v_inputs := v_inputs || jsonb_build_object(
      'id', v_input.id, 'name', v_input.name, 'value', v_input.value, 'unit', v_input.unit,
      'source', v_input.source
    );
  end loop;
  v_entries := public.rule_list_inputs(v_check.rule);
  for v_input in
    select c.* from public.current_check_input c
    where c.check_id = p_check_id and c.status <> 'rejected'
      and (c.name = any (public.rule_optional_inputs(v_check.rule))
        or public.list_entry_of(v_check.rule, c.name) is not null)
    order by array_position(v_entries, public.list_entry_of(v_check.rule, c.name)) nulls first,
      nullif(split_part(c.name, '.', 2), '')::integer nulls first, c.name
  loop
    if v_input.status <> 'validated' then
      raise exception 'input % of check % is not validated', v_input.name, p_check_id
        using errcode = 'AR001';
    end if;
    v_inputs := v_inputs || case when v_input.label is not null
      then jsonb_build_object('id', v_input.id, 'name', v_input.name, 'label', v_input.label,
        'source', v_input.source)
      else jsonb_build_object('id', v_input.id, 'name', v_input.name, 'value', v_input.value,
        'unit', v_input.unit, 'source', v_input.source)
    end;
  end loop;
  select * into v_class from public.requirement_class k
  where k.requirement_version_id = v_version.id;
  return jsonb_build_object(
    'check_id', v_check.id,
    'rule', v_check.rule,
    'object', v_check.object_label,
    'requirement', jsonb_build_object(
      'requirement_id', v_version.requirement_id, 'version_id', v_version.id,
      'version', v_version.version, 'comparator', v_version.comparator,
      'threshold', v_version.threshold, 'unit', v_version.unit,
      'quantity_kind', v_version.quantity_kind
    ) || case when v_version.tolerance is not null
      then jsonb_build_object('tolerance', v_version.tolerance) else '{}'::jsonb end
      || case when v_class.requirement_version_id is not null
      then jsonb_build_object('class', jsonb_build_object('required', to_jsonb(v_class.required),
        'scales', v_class.scales)) else '{}'::jsonb end,
    'inputs', v_inputs
  );
end;
$$;

-- 5. Fire safety. A check bound to a smoke control work package, by its deliverable or by its
--    requirement, uses a smoke control rule, so that it shows only possible gaps until a fire
--    safety validator validates that rule. A deliverable or a requirement holding checks with any
--    other rule cannot be moved into a smoke control work package.
create function public.is_smoke_package(p_work_package_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.work_package w where w.id = p_work_package_id and w.trade = 'smoke_control'
  );
$$;

create function public.rule_check_smoke_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_package uuid;
begin
  -- Two checks added to one requirement at once are judged one after the other: a lock per
  -- requirement for the transaction, taken first. A row lock on the requirement here deadlocked
  -- concurrent check creations upgrading their shared locks.
  perform pg_advisory_xact_lock(726177, hashtext(new.requirement_id::text));
  -- The rows whose work package decides, locked against a concurrent move (expert review).
  select d.work_package_id into v_package from public.deliverable d
  where d.id = new.deliverable_id for share;
  perform 1 from public.requirement r where r.id = new.requirement_id for share;
  if public.is_smoke_rule(new.rule) then
    -- The first smoke control check makes its requirement a smoke control requirement: a check
    -- with another rule already on it would keep showing results unmasked (automated review).
    if exists (select 1 from public.rule_check c
               where c.requirement_id = new.requirement_id and not public.is_smoke_rule(c.rule))
    then
      raise exception 'requirement % already has checks with a rule other than smoke control',
        new.requirement_id using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if public.is_smoke_package(v_package)
     or public.is_smoke_package((select r.work_package_id from public.requirement r
                                 where r.id = new.requirement_id))
     -- A requirement already checked by a smoke control rule is a smoke control requirement.
     or exists (select 1 from public.rule_check c
                where c.requirement_id = new.requirement_id and public.is_smoke_rule(c.rule))
  then
    raise exception 'a check on a smoke control work package uses a smoke control rule'
      using errcode = 'check_violation';
  end if;
  -- In a project with a smoke control work package, a deliverable says which package it belongs
  -- to before it takes a check with any other rule.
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
create trigger rule_check_smoke_guard before insert on public.rule_check
for each row execute function public.rule_check_smoke_guard();

create function public.work_package_smoke_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.work_package_id is distinct from old.work_package_id
     and public.is_smoke_package(new.work_package_id)
     and exists (
       select 1 from public.rule_check c
       where not public.is_smoke_rule(c.rule)
         and case tg_table_name when 'deliverable' then c.deliverable_id = new.id
           else c.requirement_id = new.id end
     ) then
    raise exception 'checks with a rule other than smoke control are bound to %', new.id
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger work_package_smoke_guard before update of work_package_id on public.deliverable
for each row execute function public.work_package_smoke_guard();
create trigger work_package_smoke_guard before update of work_package_id on public.requirement
for each row execute function public.work_package_smoke_guard();

-- A deliverable is created in its work package, so that a smoke control deliverable is one from the
-- start (the producer who creates it may not call set_work_package). The same checks as before,
-- plus the scope of the package.
drop function public.create_deliverable(uuid, text);
create function public.create_deliverable(
  p_project_id uuid, p_title text, p_work_package_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_full_access(p_project_id);
  if not public.has_role(p_project_id, array['producer']::public.project_role[]) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  if p_work_package_id is not null and not exists (
    select 1 from public.work_package w
    where w.id = p_work_package_id and w.project_id = p_project_id
  ) then
    raise exception 'work package % not found', p_work_package_id
      using errcode = 'insufficient_privilege';
  end if;
  insert into public.deliverable (project_id, title, work_package_id, created_by)
  values (p_project_id, p_title, p_work_package_id, auth.uid()) returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.create_deliverable from public, anon;
grant execute on function public.create_deliverable to authenticated;

-- Privileges: deny by default; reads under row-level security, writes through the functions.
-- Only decide_class_requirement writes a class: the server's own role reads it, never writes it,
-- so that a class the engine is told is validated is always one a person validated.
revoke all on public.requirement_class from anon, authenticated, service_role;
grant select on public.requirement_class to service_role;
grant select on public.requirement_class to authenticated;
grant select on public.current_check_input to authenticated;
alter table public.requirement_class enable row level security;
create policy requirement_class_member_select on public.requirement_class for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and requirement_version_id in (select v.id from public.requirement_version v)));

revoke execute on function public.engine_rule, public.rule_optional_inputs,
  public.rule_list_inputs, public.list_entry_of, public.rule_input_allowed,
  public.is_label_input, public.is_celsius, public.fold_label, public.is_smoke_rule,
  public.is_smoke_package, public.rule_check_smoke_guard, public.work_package_smoke_guard,
  public.enter_check_label, public.decide_class_requirement from public, anon, authenticated;
grant execute on function public.enter_check_label, public.decide_class_requirement
  to authenticated;
create policy second_factor on public.requirement_class as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));

-- 8. Change impact for list items, optional inputs and labels. A decided input changes what the
--    next run reads: a validated row replaces a value or adds an item (a list item or an
--    optional input the last snapshot did not have), and a rejected row leaves an item of the last
--    snapshot out. Either way the latest result no longer reflects the inputs and is flagged. A
--    proposed row changes nothing until a person decides on it (the run refuses it meanwhile).
create or replace function public.flag_input_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'proposed' then
    return new;
  end if;
  insert into public.check_revalidation (project_id, check_id, result_id, cause, cause_id, reason)
  select r.project_id, r.check_id, r.id, 'input_value', new.id,
    case
      when new.status = 'rejected' then format('%s rejected, left out of the next run', new.name)
      when not r.named then
        format('%s added: %s', new.name, coalesce(new.label, concat_ws(' ', new.value, new.unit)))
      when new.label is not null then format('label of %s replaced: %s', new.name, new.label)
      else format('value of %s replaced: %s %s', new.name, new.value, new.unit)
    end
  from (
    select x.*, exists (
        select 1 from jsonb_array_elements(x.snapshot -> 'inputs') i where i ->> 'name' = new.name
      ) as named
    from public.check_result x where x.check_id = new.check_id
    order by x.seq desc limit 1
  ) r
  where r.snapshot is not null and not (new.id = any (r.input_ids))
    and (new.status = 'validated' or r.named);
  return new;
end;
$$;
