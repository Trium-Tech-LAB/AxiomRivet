-- Review of 1.5 (2026-12-08): the generic rules under fire safety subjects of their own, for the
-- checks of a sprinkler or low-current work package. Their own migration: a new enum value cannot
-- be used in the transaction that adds it.
alter type public.check_rule add value 'fire_safety_threshold';
alter type public.check_rule add value 'fire_safety_ratio_min';
alter type public.check_rule add value 'fire_safety_ratio_max';
alter type public.check_rule add value 'fire_safety_sum_balance';
alter type public.check_rule add value 'fire_safety_class_match';
alter type public.check_rule add value 'fire_safety_pipe_velocity';
