-- Adversarial review of version 1.6 (piping), fixes M1 and M2/S1.
--
-- M1 (R74): the atmospheric pressure of an expansion vessel is a required input, an explicit 0
-- meaning that the pressures are already absolute. Optional, its absence silently took gauge
-- pressures as absolute (850 l, gauge 1.3 and 3.7 bar: 40.89 l required instead of 52.08 l). Only
-- rule_inputs and rule_optional_inputs change, from their latest definition (20270117100100): every
-- other branch is identical.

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
    else array[]::text[]
  end;
$$;

create or replace function public.rule_optional_inputs(p_rule public.check_rule) returns text[]
language sql immutable set search_path = '' as $$
  select case public.engine_rule(p_rule)
    when 'fan_pressure_vs_network' then array['density']
    when 'sprinkler_pressure_vs_path' then array['density']
    when 'pump_pressure_vs_network' then array['density']
    when 'power_balance' then array['power_factor']
    when 'permissible_current_vs_device' then array['device_factor']
    when 'voltage_drop' then array['voltage']
    when 'heat_loss_consistency' then array['air_flow', 'air_heat_capacity']
    else array[]::text[]
  end;
$$;
