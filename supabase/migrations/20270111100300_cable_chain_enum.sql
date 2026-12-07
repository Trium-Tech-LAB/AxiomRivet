-- R51: the two links of the cable sizing chain (own migration: a new enum value is usable only
-- once committed).
alter type public.check_rule add value 'device_rating_vs_design_current';
alter type public.check_rule add value 'permissible_current_vs_device';
