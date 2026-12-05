-- R40 (docs/ROADMAP.md; step 49 of docs/PLAN-v3.md): the enum values the calibration uses, in a
-- migration of their own so that the next one can use them.

-- The durations calibrated from the project's history (decision D8, the proposed list; the
-- maintainer's answer on which durations calibrate themselves is still awaited). R40 calibrates
-- the three with stated dates; the others are recorded only by recording dates (see the next
-- migration's header).
alter type public.project_duration add value if not exists 'reply_time';
alter type public.project_duration add value if not exists 'review_cycles';

-- An entered duration set by the contract (D5), with its citation.
alter type public.project_duration_source add value if not exists 'contract';

-- The remark due date counted from the return with the calibrated reply time.
alter type public.remark_due_basis add value if not exists 'calibrated';
