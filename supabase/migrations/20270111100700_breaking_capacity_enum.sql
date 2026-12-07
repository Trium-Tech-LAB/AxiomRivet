-- R53: breaking capacity against the short-circuit current, stated or recomputed from impedances
-- (own migration: a new enum value is usable only once committed).
alter type public.check_rule add value 'breaking_capacity_vs_short_circuit';
alter type public.check_rule add value 'breaking_capacity_vs_impedance';
