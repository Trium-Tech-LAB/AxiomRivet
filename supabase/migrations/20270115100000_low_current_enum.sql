-- R57 to R60 (docs/RULES-CFA.md): the low-current rules and the quantity kinds of the low-current
-- dictionary. Their own migration: a new enum value cannot be used in the transaction that adds it.
-- A number of devices, ports or addresses is a `device_count` (never a number of occupants), a
-- battery's standby or alarm time a `duration`, its capacity an `electric_charge`.
alter type public.check_rule add value 'power_budget';
alter type public.check_rule add value 'battery_autonomy';
alter type public.check_rule add value 'loop_capacity';
alter type public.quantity_kind add value 'device_count';
alter type public.quantity_kind add value 'duration';
alter type public.quantity_kind add value 'electric_charge';
