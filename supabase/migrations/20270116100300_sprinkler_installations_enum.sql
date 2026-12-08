-- R68 (docs/RULES-SPRINKLER.md): feedback on an item of the reconciliation of the heads and
-- installations of a sprinkler work package. Its own migration: a new enum value cannot be used in
-- the transaction that adds it.
alter type public.result_kind add value 'sprinkler_reconciliation_item';
