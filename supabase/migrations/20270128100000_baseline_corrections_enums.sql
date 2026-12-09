-- Audit lot 5: the two enum values its corrections need. Alone in their file: a new enum value
-- cannot be used in the transaction that adds it.

-- J1. The list of equipment of a contract is its own kind of piece. `schedule` is the works
-- planning (dates and durations). Until now the readers of equipment tags (R21, R80) and of the
-- project manager's tables (R82) read the pieces of that kind, so a planning was read for
-- equipment and a real equipment list had no kind of its own. The new kind is read by those
-- readers; `schedule` no longer is.
alter type public.piece_kind add value if not exists 'equipment_schedule' after 'schedule';

-- J15. A change order can state that a requirement no longer applies: a decision of its own,
-- neither a rejection of the reading (the requirement was read correctly) nor a new value.
alter type public.requirement_status add value if not exists 'withdrawn';
