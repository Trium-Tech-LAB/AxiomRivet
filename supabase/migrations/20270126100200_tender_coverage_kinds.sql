-- R88 (docs/ROADMAP.md, "Tender file"): the pricing coverage. Its pass and its kinds of finding,
-- in a migration of their own: an enum value cannot be used in the transaction that adds it.

alter type public.tender_pass add value 'pricing_coverage';

-- A DPGF row or a CCTP article whose number no row of the pricing study carries.
alter type public.tender_finding_kind add value 'article_without_pricing_line';
-- A matched row of the pricing study whose price cell is empty.
alter type public.tender_finding_kind add value 'pricing_line_without_price';
-- Listed, not a gap: a matched row whose price cell holds a mention ("PM").
alter type public.tender_finding_kind add value 'pricing_line_with_mention';
-- Listed, not a gap: a row of the pricing study whose number no article of the baseline carries.
alter type public.tender_finding_kind add value 'pricing_line_without_article';
-- Two written quantities of one article that differ, set side by side.
alter type public.tender_finding_kind add value 'quantity_differs';
-- Listed, not compared: units that are not of one kind, a quantity that is not one number.
alter type public.tender_finding_kind add value 'quantity_units_differ';
alter type public.tender_finding_kind add value 'pricing_quantity_not_compared';
