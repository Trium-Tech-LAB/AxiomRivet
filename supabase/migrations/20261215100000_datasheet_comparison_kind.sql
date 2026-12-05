-- R22 (step 63 of docs/PLAN-v3.md): a row of a datasheet comparison is a result that takes
-- feedback and the sampled audit (R5a, R5b). Alone in its migration: a new enum value is usable
-- only once committed.
alter type public.result_kind add value if not exists 'datasheet_row';
