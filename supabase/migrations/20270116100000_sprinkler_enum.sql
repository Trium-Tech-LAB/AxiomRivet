-- R64 to R67 (docs/RULES-SPRINKLER.md): the sprinkler rules and the quantity kinds of the sprinkler
-- dictionary. Their own migration: a new enum value cannot be used in the transaction that adds it.
-- A K factor is a `k_factor`, a tank's or a reserve's volume a `volume`; densities, flows,
-- pressures and durations reuse the kinds that exist (`flow_per_area`, `volume_flow`, `pressure`,
-- `duration`).
alter type public.check_rule add value 'sprinkler_design_flow';
alter type public.check_rule add value 'head_discharge';
alter type public.check_rule add value 'sprinkler_pressure_vs_path';
alter type public.check_rule add value 'hazen_williams_consistency';
alter type public.check_rule add value 'water_supply_vs_demand';
alter type public.check_rule add value 'tank_volume';
alter type public.quantity_kind add value 'k_factor';
alter type public.quantity_kind add value 'volume';
