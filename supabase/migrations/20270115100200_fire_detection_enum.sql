-- R61 (docs/RULES-CFA.md): feedback on an item of the reconciliation of the fire safety system's
-- correspondence table with smoke control. Its own migration: a new enum value cannot be used in
-- the transaction that adds it.
alter type public.result_kind add value 'fire_detection_reconciliation_item';
