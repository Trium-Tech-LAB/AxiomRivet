-- The maintainer's decision of 2026-12-12 (docs/MEASUREMENT-v3.md, "Decision"): the trade
-- glossary (R115) and the reformulation (R117) are on by default; the questions written at
-- indexing (R116) stay off. The measurement of R118 had left every arm off (rule 4 of
-- evals/RETRIEVAL.md); the maintainer chose otherwise, for the vocabulary gaps the arms close.
--
-- A default applies only to an arm with no row: a server administrator's change, either way, is
-- the latest row and stays in force. No row is written here: the switches are one row per change
-- under a person's name, and nobody switched them. The two functions below are the only readers
-- of the switches, and each holds the same list of arms on by default.

/** The arms switched on: the latest row of each arm, its default when none. */
create or replace function public.search_arms() returns public.search_arm[]
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce(array_agg(a.arm order by a.arm), '{}'::public.search_arm[])
  from unnest(enum_range(null::public.search_arm)) a (arm)
  where coalesce((
    select s.enabled from public.search_arm_setting s
    where s.arm = a.arm order by s.seq desc limit 1
  ), a.arm in ('glossary', 'reformulation'));
$$;

/** Whether one search arm is switched on (R115's switches); for the database's own guards. */
create or replace function public.search_arm_on(p_arm public.search_arm) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select s.enabled from public.search_arm_setting s
    where s.arm = p_arm order by s.seq desc limit 1
  ), p_arm in ('glossary', 'reformulation'));
$$;
