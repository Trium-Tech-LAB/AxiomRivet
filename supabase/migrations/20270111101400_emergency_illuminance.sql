-- R54, maintainer's decision (2026-12-07, decision card): a stated emergency lighting
-- illuminance is treated as fire safety. Its checks run `threshold` under a rule of their own,
-- `emergency_illuminance`, a fire safety subject: until a fire safety validator validates it, a
-- result that finds no gap is never shown (`not_shown_fire_safety`), only possible gaps, as for
-- smoke control (R27).
--
-- Which requirement is one: a validated illuminance (by its kind or its unit) whose text or
-- cited passage names emergency, safety, anti-panic, evacuation or escape lighting, or any
-- illuminance a person checks with the rule. There, `threshold` becomes the emergency
-- illuminance rule, at set-up and at each result, and another rule that is not a fire safety one
-- is refused (AR041). The reading by terms errs towards fire safety: a lighting requirement that
-- only mentions safety shows possible gaps only.

insert into public.validation_subject (kind, key, version, fire_safety, enabled, rule) values
  ('rule', 'emergency_illuminance', 2, true, true, 'emergency_illuminance');
-- Every version of it stays a fire safety subject, as a smoke control rule does.
alter table public.validation_subject add constraint validation_subject_emergency_fire_safety
  check (rule is distinct from 'emergency_illuminance' or fire_safety);

create or replace function public.engine_rule(p_rule public.check_rule) returns text
language sql immutable set search_path = '' as $$
  select case p_rule
    when 'smoke_threshold' then 'threshold'
    when 'smoke_ratio_min' then 'ratio_min'
    when 'smoke_ratio_max' then 'ratio_max'
    when 'smoke_opening_velocity' then 'duct_air_velocity_max'
    when 'smoke_class_match' then 'classification_match'
    when 'emergency_illuminance' then 'threshold'
    else p_rule::text
  end;
$$;

create or replace function public.rule_applies(p_rule public.check_rule, p_version uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.requirement_version v
    where v.id = p_version
      -- The emergency illuminance: a bound of an illuminance, read from its kind or its unit
      -- (nothing ties one to the other, and the engine reads the unit, all spaces removed).
      and (p_rule <> 'emergency_illuminance' or v.quantity_kind = 'illuminance'
        or regexp_replace(lower(coalesce(v.unit, '')), '\s', '', 'g') in ('lx', 'lux'))
      and (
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
          -- R50: the supply power, or a margin on the demand.
          when 'power_balance' then v.quantity_kind in ('power', 'apparent_power', 'ratio')
          -- R51: a reserve on the design current or on the device, as a current or a ratio.
          when 'device_rating_vs_design_current' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('current', 'ratio')
          when 'permissible_current_vs_device' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('current', 'ratio')
          -- R52: a maximum drop, in volts or as a share of the voltage.
          when 'voltage_drop' then v.comparator in ('le', 'lt')
            and v.quantity_kind in ('voltage', 'ratio')
          -- R53: a margin on the short-circuit current, as a current or a ratio.
          when 'breaking_capacity_vs_short_circuit' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('current', 'ratio')
          when 'breaking_capacity_vs_impedance' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('current', 'ratio')
          else false
        end
      end
    )
  );
$$;

-- An illuminance, by its kind or its unit, whose text or cited passage names emergency, safety,
-- anti-panic, evacuation or escape lighting, in French or English. The terms lean towards fire
-- safety: an ordinary illuminance that mentions safety shows possible gaps only.
create function public.is_emergency_lighting_version(p_version_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select (v.quantity_kind = 'illuminance'
        or regexp_replace(lower(coalesce(v.unit, '')), '\s', '', 'g') in ('lx', 'lux'))
      and lower(normalize(coalesce(v.text, '') || ' ' || coalesce(v.passage, ''), NFC)) ~
        ('(s[ée]curit[ée]|secours|\mbaes\M|\mbaeh\M|balisage|[ée]vacuation|anti[- ]?pani'
          || '|emergency|escape|egress|evacuation|safety|\mexit\M)')
    from public.requirement_version v
    where v.id = p_version_id
  ), false);
$$;

-- A rule that shows only possible gaps until a fire safety validator validates it.
create function public.is_fire_safety_rule(p_rule public.check_rule) returns boolean
language sql immutable set search_path = '' as $$
  select p_rule = 'emergency_illuminance' or public.is_smoke_rule(p_rule);
$$;

-- Whether a version is one the emergency illuminance rule takes over from `threshold`: an
-- emergency lighting version, or any version of a requirement a person checks with that rule,
-- when the rule applies to it (an illuminance, whatever its bound: a maximum shows only possible
-- gaps too).
create function public.emergency_illuminance_takes(p_requirement_id uuid, p_version_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select public.rule_applies('emergency_illuminance', p_version_id) and (
    public.is_emergency_lighting_version(p_version_id)
    or exists (select 1 from public.rule_check c
               where c.requirement_id = p_requirement_id and c.rule = 'emergency_illuminance'));
$$;

-- A check set up on an emergency lighting requirement: `threshold` becomes the emergency
-- illuminance rule (so the screen, the datasheet comparison and any caller get the fire safety
-- rule without knowing the terms); another rule that is not a fire safety one is refused. A
-- person may choose the rule on any illuminance whose checks are all fire safety ones.
create function public.rule_check_emergency_lighting_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_version uuid := public.validated_requirement_version(new.requirement_id);
begin
  -- One lock per requirement, as the smoke control guard takes it, so that two checks added at
  -- once are judged one after the other.
  perform pg_advisory_xact_lock(726177, hashtext(new.requirement_id::text));
  if new.rule = 'emergency_illuminance' then
    if not public.is_emergency_lighting_version(v_version) and exists (
      select 1 from public.rule_check c
      where c.requirement_id = new.requirement_id and not public.is_fire_safety_rule(c.rule))
    then
      raise exception 'requirement % already has checks with another rule', new.requirement_id
        using errcode = 'AR041';
    end if;
    return new;
  end if;
  -- `smoke_threshold` too outside a smoke control package (a datasheet the fire safety exception
  -- covers sends it, R28): emergency lighting is its own fire safety subject.
  if public.emergency_illuminance_takes(new.requirement_id, v_version) and (
    new.rule = 'threshold'
    or (new.rule = 'smoke_threshold'
      and not public.is_smoke_package((select r.work_package_id from public.requirement r
                                       where r.id = new.requirement_id))
      and not public.is_smoke_package((select d.work_package_id from public.deliverable d
                                       where d.id = new.deliverable_id))))
  then
    new.rule := 'emergency_illuminance';
    return new;
  end if;
  if not public.is_fire_safety_rule(new.rule)
     and public.emergency_illuminance_takes(new.requirement_id, v_version)
  then
    raise exception 'an emergency lighting requirement is checked with the emergency illuminance rule'
      using errcode = 'AR041';
  end if;
  return new;
end;
$$;
create trigger rule_check_emergency_lighting_guard before insert on public.rule_check
for each row execute function public.rule_check_emergency_lighting_guard();

-- A result is recorded against the version it read. When the emergency illuminance rule takes
-- that version over (a requirement revised into an emergency lighting one, by a person or by a
-- change order, after its `threshold` checks were set up), a `threshold` result is recorded under
-- the emergency illuminance rule, the same engine rule and version, a fire safety subject: it
-- shows only possible gaps. Any other rule that is not a fire safety one is refused.
create function public.check_result_emergency_lighting_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_requirement uuid;
begin
  if new.state not in ('satisfied', 'violated', 'not_verifiable')
     or public.is_fire_safety_rule(new.rule) then
    return new;
  end if;
  select c.requirement_id into v_requirement from public.rule_check c where c.id = new.check_id;
  if not public.emergency_illuminance_takes(v_requirement, new.requirement_version_id) then
    return new;
  end if;
  if new.rule = 'threshold' then
    new.rule := 'emergency_illuminance';
    return new;
  end if;
  raise exception 'an emergency lighting requirement is checked with the emergency illuminance rule'
    using errcode = 'AR041';
end;
$$;
create trigger check_result_emergency_lighting_guard before insert on public.check_result
for each row execute function public.check_result_emergency_lighting_guard();

revoke execute on function public.is_emergency_lighting_version,
  public.emergency_illuminance_takes, public.rule_check_emergency_lighting_guard,
  public.check_result_emergency_lighting_guard from public, anon, authenticated;
