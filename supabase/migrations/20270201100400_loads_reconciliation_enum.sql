-- R100 (docs/ROADMAP.md, version 1.9): feedback on an item of the reconciliation of electrical
-- loads between trades. Its own migration: a new enum value cannot be used in the transaction that
-- adds it.
alter type public.result_kind add value 'load_reconciliation_item';
