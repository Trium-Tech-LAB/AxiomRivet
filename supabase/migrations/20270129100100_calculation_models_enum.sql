-- R107 to R114 (docs/ROADMAP.md, "Calculation models after the 1.7 audit"): the new rules, the
-- fire safety alias of each one that is not fire safety itself (audit fix lot 3), and the
-- quantity kinds of a specific fan power, a specific enthalpy, the factor k of a conductor and a
-- let-through energy. Their own migration: a new enum value cannot be used in the transaction
-- that adds it. R107 (the specific fan power) is `ratio_max` over a power and a flow.
alter type public.check_rule add value 'coil_enthalpy_consistency';
alter type public.check_rule add value 'cumulated_voltage_drop';
alter type public.check_rule add value 'valve_pressure_drop_consistency';
alter type public.check_rule add value 'sprinkler_heads_flow';
alter type public.check_rule add value 'nr_band_limit';
alter type public.check_rule add value 'conductor_thermal_withstand';
alter type public.check_rule add value 'conductor_section_vs_table';
alter type public.check_rule add value 'fire_safety_coil_enthalpy_consistency';
alter type public.check_rule add value 'fire_safety_cumulated_voltage_drop';
alter type public.check_rule add value 'fire_safety_valve_pressure_drop_consistency';
alter type public.check_rule add value 'fire_safety_nr_band_limit';
alter type public.check_rule add value 'fire_safety_conductor_thermal_withstand';
alter type public.check_rule add value 'fire_safety_conductor_section_vs_table';
alter type public.quantity_kind add value 'specific_fan_power';
alter type public.quantity_kind add value 'specific_enthalpy';
alter type public.quantity_kind add value 'adiabatic_factor';
alter type public.quantity_kind add value 'let_through_energy';
