-- R100, part 2 (docs/ROADMAP.md, version 1.9): the enum values of the control points list, apart
-- from their use (a new enum value cannot be used in the transaction that adds it).
--   points_list: a register entry whose file is a list of control points (building management
--     system), an execution document read one fragment per row (src/lib/points/sheet.ts).
--   points_reconciliation_item: the feedback on an item of its reconciliation.

alter type public.register_kind add value 'points_list';
alter type public.result_kind add value 'points_reconciliation_item';
