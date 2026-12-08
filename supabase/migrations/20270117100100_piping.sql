-- R71 to R77 (docs/RULES-PIPING.md), piping: the power a flow carries against the emitters it
-- feeds, the pump's pressure against the network (a fan's network, the capacity input being the
-- only difference), the volume of an expansion vessel, the probable flow of the outlets of a
-- domestic water network (decided by squaring), the flow of a gravity pipe (decided by sixth
-- powers) and the loss per metre of an insulated pipe (a logarithm bracketed by witnesses Lean
-- checks). Each is a capacity against a demand plus a validated reserve, or a deviation. No
-- coefficient (simultaneity, Strickler, expansion, conductivity) is written anywhere: each comes
-- from the note or from the requirement a person validated. Not validated by any practitioner
-- (R5a).
--
-- Piping is not fire safety: these rules are ordinary `not_validated` subjects, whose indicative
-- results show `satisfied` or `violated` with the label of R5a.

insert into public.validation_subject (kind, key, version, fire_safety, enabled, rule) values
  ('rule', 'transported_power_vs_emitters', 1, false, true, 'transported_power_vs_emitters'),
  ('rule', 'pump_pressure_vs_network', 1, false, true, 'pump_pressure_vs_network'),
  ('rule', 'expansion_vessel', 1, false, true, 'expansion_vessel'),
  ('rule', 'domestic_simultaneity', 1, false, true, 'domestic_simultaneity'),
  ('rule', 'gravity_flow', 1, false, true, 'gravity_flow'),
  ('rule', 'insulation_heat_loss_consistency', 1, false, true, 'insulation_heat_loss_consistency');

-- Required single inputs: the piping rules added to the latest definition (20270116100100).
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
    when 'sprinkler_design_flow' then array['design_flow']
    when 'head_discharge' then array['k_factor', 'pressure']
    when 'sprinkler_pressure_vs_path' then array['available_pressure']
    when 'hazen_williams_consistency' then array['flow', 'diameter', 'coefficient', 'stated']
    when 'water_supply_vs_demand' then array['supply_pressure', 'demand_pressure']
    when 'tank_volume' then array['tank_volume', 'flow', 'duration']
    -- R72 to R77, piping: the power a flow carries, the pump's pressure, the vessel, the outlets
    -- of a domestic network, a gravity pipe and an insulated pipe.
    when 'transported_power_vs_emitters' then array['flow', 'density', 'heat_capacity',
      'temperature_difference']
    when 'pump_pressure_vs_network' then array['pump_available']
    when 'expansion_vessel' then array['vessel_volume', 'water_volume', 'expansion',
      'initial_pressure', 'final_pressure']
    when 'domestic_simultaneity' then array['design_flow', 'coefficient', 'count']
    when 'gravity_flow' then array['flow', 'strickler', 'wetted_area', 'hydraulic_radius', 'slope']
    when 'insulation_heat_loss_consistency' then array['conductivity', 'temperature_difference',
      'outer_diameter', 'inner_diameter', 'stated']
    else array[]::text[]
  end;
$$;

-- Optional single inputs: the density of a pump network with fittings, the atmospheric pressure.
create or replace function public.rule_optional_inputs(p_rule public.check_rule) returns text[]
language sql immutable set search_path = '' as $$
  select case public.engine_rule(p_rule)
    when 'fan_pressure_vs_network' then array['density']
    when 'sprinkler_pressure_vs_path' then array['density']
    when 'pump_pressure_vs_network' then array['density']
    -- R74: the atmospheric pressure a note adds to gauge pressures.
    when 'expansion_vessel' then array['atmospheric_pressure']
    when 'power_balance' then array['power_factor']
    when 'permissible_current_vs_device' then array['device_factor']
    when 'voltage_drop' then array['voltage']
    when 'heat_loss_consistency' then array['air_flow', 'air_heat_capacity']
    else array[]::text[]
  end;
$$;

-- List inputs: the pump's network, the emitters and the outlets.
create or replace function public.rule_list_inputs(p_rule public.check_rule) returns text[]
language sql immutable set search_path = '' as $$
  select case public.engine_rule(p_rule)
    when 'sum_balance' then array['part']
    when 'supply_extract_overpressure' then array['supply', 'extract']
    when 'supply_extract_underpressure' then array['supply', 'extract']
    when 'installed_power_vs_load' then array['installed', 'load']
    when 'fan_pressure_vs_network' then array['section.loss_per_m', 'section.length',
      'fitting.zeta', 'fitting.velocity', 'component']
    -- R66: the same most remote path as a fan's network, against the pressure available.
    when 'sprinkler_pressure_vs_path' then array['section.loss_per_m', 'section.length',
      'fitting.zeta', 'fitting.velocity', 'component']
    -- R73: the pump's network, as a fan's or the most remote sprinkler path.
    when 'pump_pressure_vs_network' then array['section.loss_per_m', 'section.length',
      'fitting.zeta', 'fitting.velocity', 'component']
    -- R72: the power of each emitter or unit the flow feeds. R75: the base flow of each outlet.
    when 'transported_power_vs_emitters' then array['emitter']
    when 'domestic_simultaneity' then array['outlet']
    -- R65: each design area's density and area, and the allowances added to the demand.
    when 'sprinkler_design_flow' then array['design_area.density', 'design_area.area', 'allowance']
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

-- Which rule binds which requirement: unchanged but for the piping rules.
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
          -- R65: a reserve on the demand of the design area, as a flow or a ratio.
          when 'sprinkler_design_flow' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('volume_flow', 'ratio')
          -- R65: the minimum flow of a head. A ratio has no reference here: only a flow binds.
          when 'head_discharge' then v.comparator in ('ge', 'gt') and v.quantity_kind = 'volume_flow'
          -- R66: a reserve of the pressure available over the most remote path.
          when 'sprinkler_pressure_vs_path' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('pressure', 'ratio')
          -- R66: a deviation of the stated loss per metre, in Pa/m or as a ratio.
          when 'hazen_williams_consistency' then v.comparator in ('le', 'lt')
            and v.quantity_kind in ('pressure_per_length', 'ratio')
          -- R67: a reserve of the supply pressure over the demand, as a pressure or a ratio.
          when 'water_supply_vs_demand' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('pressure', 'ratio')
          -- R67: a reserve of the tank, as a volume or a ratio.
          when 'tank_volume' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('volume', 'ratio')
          -- R72: a reserve of the power carried over the emitters, in watts or as a ratio.
          when 'transported_power_vs_emitters' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('power', 'ratio')
          -- R73: a reserve of the pump's pressure over the network, as a pressure or a ratio.
          when 'pump_pressure_vs_network' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('pressure', 'ratio')
          -- R74: a reserve of the vessel over the volume required, as a volume or a ratio.
          when 'expansion_vessel' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('volume', 'ratio')
          -- R75: a reserve of the design flow over the probable flow, as a flow or a ratio.
          when 'domestic_simultaneity' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('volume_flow', 'ratio')
          -- R76: a reserve of the capacity over the flow to carry, as a flow or a ratio.
          when 'gravity_flow' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('volume_flow', 'ratio')
          -- R77: a deviation of the stated loss per metre, in W/m or as a ratio.
          when 'insulation_heat_loss_consistency' then v.comparator in ('le', 'lt')
            and v.quantity_kind in ('power_per_length', 'ratio')
          else false
        end
      end
    )
  );
$$;
