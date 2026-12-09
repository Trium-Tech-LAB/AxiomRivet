-- R107 to R114 (docs/ROADMAP.md, "Calculation models after the 1.7 audit"; docs/RULES-HVAC.md,
-- docs/RULES-CFO.md, docs/RULES-PIPING.md, docs/RULES-SPRINKLER.md): a coil's power from the
-- enthalpies of the air, the voltage drop cumulated from the origin, a valve's drop from its Kv,
-- the sprinkler demand from the heads in operation, sound levels band by band against an NR curve,
-- the thermal withstand of a conductor and the section of a neutral or protective conductor
-- against a table. R107, the specific fan power, is `ratio_max` over a power and a flow, which the
-- engine's closed table of quotients now names.
--
-- No figure of a standard is written anywhere: the NR curve's limits, the factor k and the minimum
-- sections come from the tables a deployment imports (R17), each value through a person. Not
-- validated by any practitioner (R5a): ordinary `not_validated` subjects, except the sprinkler
-- demand, a fire safety rule that shows only possible gaps until validated. Each rule that is not
-- fire safety has its fire safety alias (audit fix lot 3) at the same version.

insert into public.validation_subject (kind, key, version, fire_safety, enabled, rule) values
  ('rule', 'coil_enthalpy_consistency', 1, false, true, 'coil_enthalpy_consistency'),
  ('rule', 'cumulated_voltage_drop', 1, false, true, 'cumulated_voltage_drop'),
  ('rule', 'valve_pressure_drop_consistency', 1, false, true, 'valve_pressure_drop_consistency'),
  ('rule', 'sprinkler_heads_flow', 1, true, true, 'sprinkler_heads_flow'),
  ('rule', 'nr_band_limit', 1, false, true, 'nr_band_limit'),
  ('rule', 'conductor_thermal_withstand', 1, false, true, 'conductor_thermal_withstand'),
  ('rule', 'conductor_section_vs_table', 1, false, true, 'conductor_section_vs_table'),
  ('rule', 'fire_safety_coil_enthalpy_consistency', 1, true, true,
    'fire_safety_coil_enthalpy_consistency'),
  ('rule', 'fire_safety_cumulated_voltage_drop', 1, true, true, 'fire_safety_cumulated_voltage_drop'),
  ('rule', 'fire_safety_valve_pressure_drop_consistency', 1, true, true,
    'fire_safety_valve_pressure_drop_consistency'),
  ('rule', 'fire_safety_nr_band_limit', 1, true, true, 'fire_safety_nr_band_limit'),
  ('rule', 'fire_safety_conductor_thermal_withstand', 1, true, true,
    'fire_safety_conductor_thermal_withstand'),
  ('rule', 'fire_safety_conductor_section_vs_table', 1, true, true,
    'fire_safety_conductor_section_vs_table');

-- R111: the sprinkler demand from its heads is a fire safety rule.
create or replace function public.is_fire_safety_rule(p_rule public.check_rule) returns boolean
language sql immutable set search_path = '' as $$
  select p_rule in ('emergency_illuminance', 'power_budget', 'battery_autonomy', 'loop_capacity',
      'sprinkler_design_flow', 'head_discharge', 'sprinkler_pressure_vs_path',
      'hazen_williams_consistency', 'water_supply_vs_demand', 'tank_volume',
      -- R111: a sprinkler rule is a fire safety rule.
      'sprinkler_heads_flow')
    or p_rule::text like 'fire\_safety\_%'
    or public.is_smoke_rule(p_rule);
$$;

-- Required single inputs.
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
      'initial_pressure', 'final_pressure', 'atmospheric_pressure']
    when 'domestic_simultaneity' then array['design_flow', 'coefficient', 'count']
    when 'gravity_flow' then array['flow', 'strickler', 'wetted_area', 'hydraulic_radius', 'slope']
    when 'insulation_heat_loss_consistency' then array['conductivity', 'temperature_difference',
      'outer_diameter', 'inner_diameter', 'stated']
    -- R108 to R114: the calculation models after the 1.7 audit.
    when 'coil_enthalpy_consistency' then array['flow', 'density', 'enthalpy_in', 'enthalpy_out',
      'stated']
    when 'valve_pressure_drop_consistency' then array['flow', 'kv', 'stated']
    when 'sprinkler_heads_flow' then array['design_flow']
    when 'conductor_thermal_withstand' then array['adiabatic_factor', 'cross_section']
    when 'conductor_section_vs_table' then array['cross_section', 'minimum_section']
    else array[]::text[]
  end;
$$;

-- Optional single inputs.
create or replace function public.rule_optional_inputs(p_rule public.check_rule) returns text[]
language sql immutable set search_path = '' as $$
  select case public.engine_rule(p_rule)
    when 'fan_pressure_vs_network' then array['density']
    when 'sprinkler_pressure_vs_path' then array['density']
    when 'pump_pressure_vs_network' then array['density']
    when 'power_balance' then array['power_factor']
    when 'permissible_current_vs_device' then array['device_factor']
    when 'voltage_drop' then array['phase_to_neutral_voltage', 'line_voltage']
    when 'heat_loss_consistency' then array['air_flow', 'air_heat_capacity']
    -- R106: the outer surface coefficient h.
    when 'insulation_heat_loss_consistency' then array['surface_coefficient']
    -- R113: the let-through energy, or the fault current and the breaking time (the engine
    -- refuses both and a part).
    when 'conductor_thermal_withstand' then array['let_through_energy', 'fault_current',
      'breaking_time']
    else array[]::text[]
  end;
$$;

-- List inputs.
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
    -- R106: groups of identical outlets, a base flow and a number each.
    when 'domestic_simultaneity' then array['outlet', 'group.flow', 'group.outlets']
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
    -- R106: the temperature on the far side of a wall or a bridge, optional.
    when 'heat_loss_consistency' then array['wall.transmittance', 'wall.area',
      'wall.temperature_beyond', 'bridge.transmittance', 'bridge.length',
      'bridge.temperature_beyond']
    when 'power_budget' then array['device.consumption', 'device.count']
    when 'battery_autonomy' then array['load.current', 'load.duration']
    when 'loop_capacity' then array['device']
    -- R109: the drop of each section from the origin. R111: groups of heads in operation and
    -- the allowances. R112: each band's level and the curve's limit for it.
    when 'cumulated_voltage_drop' then array['section']
    when 'sprinkler_heads_flow' then array['head_group.flow', 'head_group.heads', 'allowance']
    when 'nr_band_limit' then array['band.level', 'band.limit']
    else array[]::text[]
  end;
$$;

-- The requirements each rule applies to.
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
          -- R107: a specific fan power is a quotient of the closed table.
          when 'ratio_min' then v.comparator in ('ge', 'gt') and v.quantity_kind in ('ratio',
            'flow_per_occupant', 'flow_per_area', 'air_change_rate', 'power_per_area',
            'pressure_per_length', 'specific_fan_power')
          when 'ratio_max' then v.comparator in ('le', 'lt') and v.quantity_kind in ('ratio',
            'flow_per_occupant', 'flow_per_area', 'air_change_rate', 'power_per_area',
            'pressure_per_length', 'specific_fan_power')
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
          -- R108: a deviation of the stated power, in W or as a ratio.
          when 'coil_enthalpy_consistency' then v.comparator in ('le', 'lt')
            and v.quantity_kind in ('power', 'ratio')
          -- R109: a maximum drop, in volts or as a share of the voltage (as the sections state it).
          when 'cumulated_voltage_drop' then v.comparator in ('le', 'lt')
            and v.quantity_kind in ('voltage', 'ratio')
          -- R110: a deviation of the stated drop, as a pressure or a ratio.
          when 'valve_pressure_drop_consistency' then v.comparator in ('le', 'lt')
            and v.quantity_kind in ('pressure', 'ratio')
          -- R111: a reserve of the design flow over the heads in operation, a flow or a ratio.
          when 'sprinkler_heads_flow' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('volume_flow', 'ratio')
          -- R112: a margin over the curve, at most, in unweighted decibels.
          when 'nr_band_limit' then v.comparator = 'le' and v.quantity_kind = 'sound_level'
            and regexp_replace(lower(coalesce(v.unit, '')), '\s', '', 'g') = 'db'
          -- R113: a margin on the energy of the fault, as an energy or a ratio.
          when 'conductor_thermal_withstand' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('let_through_energy', 'ratio')
          -- R114: a reserve over the table's minimum, as a section or a ratio.
          when 'conductor_section_vs_table' then v.comparator in ('ge', 'gt')
            and v.quantity_kind in ('area', 'ratio')
          else false
        end
      end
    )
  );
$$;
