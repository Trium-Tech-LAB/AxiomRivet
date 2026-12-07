-- R52: the voltage drop (own migration: a new enum value is usable only once committed).
alter type public.check_rule add value 'voltage_drop';
