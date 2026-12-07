-- R49 (docs/ROADMAP.md, trade package 2): the quantity kinds of the electrical power dictionary.
-- A cross-section is an `area`, a cable length a `length`, a power factor or a uniformity a
-- `ratio`, a short-circuit current or a breaking capacity a `current`; an apparent power is never
-- an active `power` (no power factor is assumed). The engine converts their units
-- (engine/src/units.rs).
alter type public.quantity_kind add value 'current';
alter type public.quantity_kind add value 'voltage';
alter type public.quantity_kind add value 'apparent_power';
alter type public.quantity_kind add value 'illuminance';

-- The requirement prompt speaks of any building services package and offers these kinds
-- (src/lib/requirements/prompt.ts "requirement-4"). A new version starts not validated; the
-- catalog is insert-only, so version 3 keeps its row and its results stay sampled.
insert into public.validation_subject (kind, key, version, enabled, rule) values
  ('feature', 'requirement_proposal', 4, true, null);
