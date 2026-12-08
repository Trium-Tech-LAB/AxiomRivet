-- R79 to R85 (docs/ROADMAP.md, "Contract baseline review"): feedback on a finding of a review run.
-- Its own migration: a new enum value cannot be used in the transaction that adds it.
alter type public.result_kind add value 'baseline_finding';
