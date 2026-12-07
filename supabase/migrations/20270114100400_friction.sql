-- R25a with R25b (docs/RULES-HVAC.md): the loss per metre of a straight section as the note
-- states it, against the one recomputed from the velocity, diameter, roughness, kinematic
-- viscosity and density it states: 64 / Re below the laminar limit the governing text gives,
-- Colebrook's equation above it, its root bracketed by witnesses Lean checks with integer powers.
-- A deviation too close to the threshold to decide is `not_verifiable` (`too_close_to_decide`).
-- No roughness, viscosity or limit is written here. Not validated by any practitioner (R5a).

insert into public.validation_subject (kind, key, version, fire_safety, enabled, rule) values
  ('rule', 'friction_loss_consistency', 1, false, true, 'friction_loss_consistency');

-- Required single inputs (unchanged for earlier rules).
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
    else array[]::text[]
  end;
$$;

-- Which rule binds which requirement: unchanged but for the friction loss.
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
          else false
        end
      end
    )
  );
$$;
