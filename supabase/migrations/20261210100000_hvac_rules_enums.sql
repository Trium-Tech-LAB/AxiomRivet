-- 0.9 (R20, R23 to R25, R27, R29): the rules the engine and Lean already check
-- (docs/RULES-HVAC.md) become rules a check can be set up with. Postgres refuses a new enum value
-- in the transaction that adds it, so the values come first, in their own migration; the next
-- migration uses them.

-- The generic kinds of R20 and the HVAC rules of R24, R25 and R29, under the engine's own names.
alter type public.check_rule add value 'ratio_min';
alter type public.check_rule add value 'ratio_max';
alter type public.check_rule add value 'sum_balance';
alter type public.check_rule add value 'supply_extract_overpressure';
alter type public.check_rule add value 'supply_extract_underpressure';
alter type public.check_rule add value 'fan_pressure_vs_network';
alter type public.check_rule add value 'installed_power_vs_load';
alter type public.check_rule add value 'stated_duct_velocity';
alter type public.check_rule add value 'coil_power_consistency';
alter type public.check_rule add value 'water_flow_consistency';
alter type public.check_rule add value 'heat_recovery_efficiency';
alter type public.check_rule add value 'classification_match';

-- Smoke control (R27): the same engine computations under rules of their own, so that each is a
-- fire safety subject of the validation catalog (R5a). A result of one of them shows only
-- possible gaps until a validator granted fire safety validates it; validating the generic rule
-- for ventilation never validates its use for smoke control.
alter type public.check_rule add value 'smoke_threshold';
alter type public.check_rule add value 'smoke_ratio_min';
alter type public.check_rule add value 'smoke_ratio_max';
alter type public.check_rule add value 'smoke_opening_velocity';
alter type public.check_rule add value 'smoke_class_match';

-- Thresholds of the new rules (R23): quotients of the engine's closed table, and plain ratios.
alter type public.quantity_kind add value 'ratio';
alter type public.quantity_kind add value 'flow_per_occupant';
alter type public.quantity_kind add value 'flow_per_area';
alter type public.quantity_kind add value 'air_change_rate';
alter type public.quantity_kind add value 'power_per_area';
alter type public.quantity_kind add value 'pressure_per_length';
