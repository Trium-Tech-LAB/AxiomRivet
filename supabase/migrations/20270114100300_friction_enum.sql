-- R25a (docs/RULES-HVAC.md): the linear pressure loss recomputed through Colebrook's equation
-- (engine/src/friction.rs). Its own migration: a new enum value cannot be used in the transaction
-- that adds it.
alter type public.check_rule add value 'friction_loss_consistency';
