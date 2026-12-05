-- R17 (step 67 of docs/PLAN-v3.md): regulations and standards imported per deployment. Three piece
-- kinds and the phase of their fragments. Alone in their migration: a new enum value is usable only
-- once committed.
alter type public.piece_kind add value if not exists 'regulation';
alter type public.piece_kind add value if not exists 'mandatory_standard';
alter type public.piece_kind add value if not exists 'voluntary_standard';
alter type public.fragment_phase add value if not exists 'reference';
