-- Audit lot 5 (J1): the list of equipment of a contract is its own kind of piece.
--
-- `schedule` is the works planning (dates and durations). Until now the readers of equipment tags
-- (R21, R80) and of the project manager's tables (R82) read the pieces of that kind, so a planning
-- was read for equipment and a real equipment list had no kind of its own. The new kind is read by
-- those readers; `schedule` no longer is. Alone in its file: a new enum value cannot be used in
-- the transaction that adds it.
alter type public.piece_kind add value if not exists 'equipment_schedule' after 'schedule';
