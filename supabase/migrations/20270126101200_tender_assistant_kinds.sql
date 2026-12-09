-- R92b (docs/ROADMAP.md, version 1.8): the value of the enumeration the next migration uses.
-- Apart from it: a value added to an enumeration cannot be used in the transaction that adds it.

-- The kind of result feedback and the sampled audit name (R5a, R5b) for an exchange with the
-- assistant that used the offer.
alter type public.result_kind add value 'tender_assistant_exchange';
