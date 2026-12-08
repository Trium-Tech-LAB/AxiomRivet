-- R58 to R60 (docs/RULES-CFA.md), low-current systems: the budget of a PoE switch or a power supply
-- against the consumptions of its devices, a battery's capacity against the charge of its loads
-- (current x duration of each state), a loop's devices against its panel's capacity. Each is the
-- capacity against the demand plus a validated reserve; all rational: Lean. Not validated by any
-- practitioner (R5a).
--
-- Fire safety subjects, all three (the most cautious choice): a fire detection rule is a fire
-- safety rule (CLAUDE.md), and the same rule checks a fire alarm panel's battery or loop, or the
-- power supply of operated safety devices, as well as a PoE switch of a camera network. Until a
-- fire safety validator validates them, their results show only possible gaps.

insert into public.validation_subject (kind, key, version, fire_safety, enabled, rule) values
  ('rule', 'power_budget', 1, true, true, 'power_budget'),
  ('rule', 'battery_autonomy', 1, true, true, 'battery_autonomy'),
  ('rule', 'loop_capacity', 1, true, true, 'loop_capacity');

-- The fire safety rules, as the emergency lighting guards read them: these three may stand on a
-- requirement beside the emergency illuminance rule (rule_applies still decides which bind).
create or replace function public.is_fire_safety_rule(p_rule public.check_rule) returns boolean
language sql immutable set search_path = '' as $$
  select p_rule in ('emergency_illuminance', 'power_budget', 'battery_autonomy', 'loop_capacity')
    or public.is_smoke_rule(p_rule);
$$;

-- Required single inputs (unchanged for earlier rules): the capacity side of R58 to R60.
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
    when 'device_rating_vs_design_current' then array['device_rating', 'design_current']
    when 'permissible_current_vs_device' then array['tabulated_current', 'device_rating']
    when 'voltage_drop' then array['phase_factor', 'current', 'length', 'cross_section', 'resistivity',
      'reactance', 'power_factor']
    when 'breaking_capacity_vs_short_circuit' then array['breaking_capacity',
      'short_circuit_current']
    when 'breaking_capacity_vs_impedance' then array['breaking_capacity', 'voltage',
      'loop_resistance', 'loop_reactance']
    when 'sound_room_level' then array['directivity', 'distance', 'room_constant']
    when 'sound_attenuation_chain' then array['source_level']
    when 'friction_loss_consistency' then array['velocity', 'diameter', 'roughness', 'viscosity',
      'density', 'stated', 'laminar_limit']
    when 'heat_loss_consistency' then array['temperature_inside', 'temperature_outside', 'stated']
    when 'power_budget' then array['budget']
    when 'battery_autonomy' then array['capacity']
    when 'loop_capacity' then array['capacity']
    else array[]::text[]
  end;
$$;

-- Optional single inputs (unchanged).
create or replace function public.rule_optional_inputs(p_rule public.check_rule) returns text[]
language sql immutable set search_path = '' as $$
  select case public.engine_rule(p_rule)
    when 'fan_pressure_vs_network' then array['density']
    when 'power_balance' then array['power_factor']
    when 'permissible_current_vs_device' then array['device_factor']
    when 'voltage_drop' then array['voltage']
    when 'heat_loss_consistency' then array['air_flow', 'air_heat_capacity']
    else array[]::text[]
  end;
$$;

-- List inputs: the devices of a budget (a device's number is optional), the loads of a battery,
-- the devices of a loop's lines.
create or replace function public.rule_list_inputs(p_rule public.check_rule) returns text[]
language sql immutable set search_path = '' as $$
  select case public.engine_rule(p_rule)
    when 'sum_balance' then array['part']
    when 'supply_extract_overpressure' then array['supply', 'extract']
    when 'supply_extract_underpressure' then array['supply', 'extract']
    when 'installed_power_vs_load' then array['installed', 'load']
    when 'fan_pressure_vs_network' then array['section.loss_per_m', 'section.length',
      'fitting.zeta', 'fitting.velocity', 'component']
    when 'classification_match' then array['stated_class']
    when 'power_balance' then array['source', 'consumer.power', 'consumer.utilisation',
      'consumer.simultaneity']
    when 'permissible_current_vs_device' then array['correction']
    when 'breaking_capacity_vs_impedance' then array['factor']
    -- R26: a band's weighting is optional (zero when absent) and may be negative.
    when 'sound_level_sum' then array['band.level', 'band.weighting']
    when 'sound_room_level' then array['band.level', 'band.weighting']
    when 'sound_attenuation_chain' then array['attenuation']
    when 'heat_loss_consistency' then array['wall.transmittance', 'wall.area',
      'bridge.transmittance', 'bridge.length']
    when 'power_budget' then array['device.consumption', 'device.count']
    when 'battery_autonomy' then array['load.current', 'load.duration']
    when 'loop_capacity' then array['device']
    else array[]::text[]
  end;
$$;

-- Which rule binds which requirement: unchanged but for the low-current rules, each a minimum
-- reserve of its capacity, absolute or relative.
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
          -- R26: a maximum or minimum level in decibels.
          when 'sound_level_sum' then v.quantity_kind = 'sound_level'
          when 'sound_room_level' then v.quantity_kind = 'sound_level'
          when 'sound_attenuation_chain' then v.quantity_kind = 'sound_level'
          -- R25a: a deviation of the stated loss per metre, in Pa/m or as a ratio.
          when 'friction_loss_consistency' then v.comparator in ('le', 'lt')
            and v.quantity_kind in ('pressure_per_length', 'ratio')
          -- R29a: a deviation of the stated loss, in W or as a ratio.
          when 'heat_loss_consistency' then v.comparator in ('le', 'lt')
            and v.quantity_kind in ('power', 'ratio')
          -- R58: a reserve of the budget, in watts, amperes or as a ratio.
          when 'power_budget' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('power', 'current', 'ratio')
          -- R59: the governing text's coefficient as a ratio, or a reserve in ampere-hours.
          when 'battery_autonomy' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('electric_charge', 'ratio')
          -- R60: a reserve of addresses, as a number of devices or a ratio.
          when 'loop_capacity' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('device_count', 'ratio')
          else false
        end
      end
    )
  );
$$;
