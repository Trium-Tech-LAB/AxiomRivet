-- R90: the two enum values the offer assumptions register uses, apart from their first use (a new
-- enum value cannot be used in the transaction that adds it).

-- The model task of the register's proposals, for the model settings and the call log (R1a).
alter type public.model_task add value 'offer_item_proposal';
-- The kind of result feedback names (R5a) for a proposed item.
alter type public.result_kind add value 'tender_item';
