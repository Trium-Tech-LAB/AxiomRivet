-- R142: a passage of the contract or of a standard proposed for a design office deliverable is a
-- result a person reports on (feedback) and the sampled audit draws. The value is added apart: a
-- new enum value cannot be used in the transaction that adds it.
alter type public.result_kind add value if not exists 'deliverable_pairing';
