-- R29a (docs/RULES-HVAC.md): the heat loss of a room recomputed. Its own migration: a new enum
-- value cannot be used in the transaction that adds it.
alter type public.check_rule add value 'heat_loss_consistency';
