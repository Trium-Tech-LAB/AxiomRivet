-- R50: the power balance rule (engine/src/kinds.rs `power_balance`). Its own migration: a new
-- enum value cannot be used in the transaction that adds it.
alter type public.check_rule add value 'power_balance';
