-- Audit lot 3 (P1-3): a fire safety alias for every rule of the engine, so that a fire safety
-- requirement of any work package takes any rule, under a fire safety subject of its own. Six
-- generic rules had one (migration 20270116100600); these are the others, each named
-- `fire_safety_` followed by its engine rule. Their own migration: a new enum value cannot be
-- used in the transaction that adds it.
alter type public.check_rule add value 'fire_safety_duct_air_velocity_max';
alter type public.check_rule add value 'fire_safety_supply_extract_overpressure';
alter type public.check_rule add value 'fire_safety_supply_extract_underpressure';
alter type public.check_rule add value 'fire_safety_fan_pressure_vs_network';
alter type public.check_rule add value 'fire_safety_installed_power_vs_load';
alter type public.check_rule add value 'fire_safety_stated_duct_velocity';
alter type public.check_rule add value 'fire_safety_coil_power_consistency';
alter type public.check_rule add value 'fire_safety_water_flow_consistency';
alter type public.check_rule add value 'fire_safety_heat_recovery_efficiency';
alter type public.check_rule add value 'fire_safety_power_balance';
alter type public.check_rule add value 'fire_safety_device_rating_vs_design_current';
alter type public.check_rule add value 'fire_safety_permissible_current_vs_device';
alter type public.check_rule add value 'fire_safety_voltage_drop';
alter type public.check_rule add value 'fire_safety_breaking_capacity_vs_short_circuit';
alter type public.check_rule add value 'fire_safety_breaking_capacity_vs_impedance';
alter type public.check_rule add value 'fire_safety_sound_level_sum';
alter type public.check_rule add value 'fire_safety_sound_room_level';
alter type public.check_rule add value 'fire_safety_sound_attenuation_chain';
alter type public.check_rule add value 'fire_safety_friction_loss_consistency';
alter type public.check_rule add value 'fire_safety_heat_loss_consistency';
alter type public.check_rule add value 'fire_safety_transported_power_vs_emitters';
alter type public.check_rule add value 'fire_safety_pump_pressure_vs_network';
alter type public.check_rule add value 'fire_safety_expansion_vessel';
alter type public.check_rule add value 'fire_safety_domestic_simultaneity';
alter type public.check_rule add value 'fire_safety_gravity_flow';
alter type public.check_rule add value 'fire_safety_insulation_heat_loss_consistency';
