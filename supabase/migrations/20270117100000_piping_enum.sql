-- R71 to R77 (docs/RULES-PIPING.md): the piping rules and the quantity kind of a loss per metre of
-- an insulated pipe. Their own migration: a new enum value cannot be used in the transaction that
-- adds it. Flows, velocities, pressures, powers, volumes, diameters and a slope reuse the kinds
-- that exist (`volume_flow`, `velocity`, `pressure`, `power`, `volume`, `length`, `ratio`).
alter type public.check_rule add value 'transported_power_vs_emitters';
alter type public.check_rule add value 'pump_pressure_vs_network';
alter type public.check_rule add value 'expansion_vessel';
alter type public.check_rule add value 'domestic_simultaneity';
alter type public.check_rule add value 'gravity_flow';
alter type public.check_rule add value 'insulation_heat_loss_consistency';
alter type public.quantity_kind add value 'power_per_length';
