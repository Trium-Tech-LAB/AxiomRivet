-- R74 and R76 (docs/RULES-PIPING.md): the expansion coefficient of water and the Strickler
-- coefficient are pure numbers a note writes without a unit (e = 0,031, K = 71): the pattern of
-- the inputs the engine reads as a pure number gains `expansion` and `strickler`. Mirrored by
-- PURE_NUMBER_INPUT in src/lib/checks/rules.ts, which a unit test compares with this file and
-- with the engine's sources. The slope of a gravity pipe is NOT one (a bare "1,2" is a percentage
-- as often as a ratio): it must carry a unit, the engine refuses a bare number for it.
create or replace function public.pure_number_input_pattern() returns text
language sql immutable set search_path = '' as $$
  select '^(coefficient|power_factor|phase_factor|device_factor|laminar_limit|directivity'
    || '|expansion|strickler'
    || '|fitting\.[1-9][0-9]*\.zeta|consumer\.[1-9][0-9]*\.(utilisation|simultaneity)'
    || '|correction\.[1-9][0-9]*|factor\.[1-9][0-9]*)$'
$$;
