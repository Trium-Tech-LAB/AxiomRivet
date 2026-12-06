-- Feedback on every result of a rule or model-based feature that is not validated (ROADMAP.md,
-- "Continuous improvement"): the result kinds that had no button. The values are added alone, in
-- their own migration, because a new enum value cannot be used in the transaction that adds it
-- (20270105100100 uses them).
--
-- Stored results: a model's proposal of a calculation-note item (R19), a precedence decided by the
-- rule (R18, R36), a reading of the tags of a drawing (R21). Computed results, shown when read and
-- never stored: a calibrated duration (R40), an item of the smoke control reconciliation (R27).
alter type public.result_kind add value if not exists 'note_item';
alter type public.result_kind add value if not exists 'precedence_decision';
alter type public.result_kind add value if not exists 'tag_reading';
alter type public.result_kind add value if not exists 'duration_value';
alter type public.result_kind add value if not exists 'smoke_reconciliation_item';
