-- R89 (docs/ROADMAP.md, "Tender file"): feedback on a finding of the tender file.
-- Its own migration: a new enum value cannot be used in the transaction that adds it.
alter type public.result_kind add value 'tender_finding';
