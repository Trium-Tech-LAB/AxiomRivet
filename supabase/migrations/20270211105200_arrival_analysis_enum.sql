-- R143 (docs/ROADMAP.md, "Documents added by the design office, read on arrival"): feedback on a
-- finding of an analysis run on a design office's deposit. Its own migration: a new enum value
-- cannot be used in the transaction that adds it.
alter type public.result_kind add value 'arrival_finding';
