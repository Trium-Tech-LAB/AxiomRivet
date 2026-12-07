-- R54: an item of the emergency lighting reconciliation is reported like a smoke control item
-- (computed when read, through send_item_feedback). Own migration: a new enum value is usable only
-- once committed.
alter type public.result_kind add value 'lighting_reconciliation_item';
