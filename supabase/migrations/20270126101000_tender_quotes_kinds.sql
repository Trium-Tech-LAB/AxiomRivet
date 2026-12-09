-- R91 (docs/ROADMAP.md, version 1.8): the values of the enumerations the next migration uses.
-- Apart from it: a value added to an enumeration cannot be used in the transaction that adds it.

alter type public.tender_pass add value 'priced_equipment';
alter type public.tender_finding_kind add value 'priced_value_differs';
alter type public.tender_finding_kind add value 'priced_value_to_compare';
alter type public.tender_finding_kind add value 'priced_requirement_unanswered';
alter type public.result_kind add value 'tender_quote_row';
