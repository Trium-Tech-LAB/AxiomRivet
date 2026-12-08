-- R78: the datasheet comparison reads the piping units of R71 (step R78 of docs/ROADMAP.md).
--
-- datasheet_unit gains mCE (a metre of water column, exactly 9.80665 kPa, so 9806.65 of the base unit
-- Pa; also written "m CE": the unit is folded without its spaces), l (the litre of a vessel, a volume,
-- compared with a volume only: both cases of the L are the litre) and W/m (a loss per metre of
-- insulated pipe, a dimension of its own: it compares with another loss per metre and with nothing
-- else). A capital M before a letter is a mega prefix, refused by datasheet_unit as before, and now
-- with the spaces that may sit between ("M CE"). The citation trigger reads a piping unit like any
-- folded unit, with the mask of the mega prefix in the passage now covering the spaces ("5 M CE"),
-- lets a metre of water column carry one space inside ("12 m CE"), refuses a unit that goes on
-- ("0.035 W/m.K", "5 l-1") and refuses a length "m" that is the start of "m CE". PN 16, DN 50, a
-- thread size and a temperature are never next to a unit, so nothing here reads them.
-- Mirrors compare.ts (readValue, FACTORS, flagOf). The prompt changes (datasheet-5, which names the
-- piping works): a new, not validated, version of the feature, and of its fire safety counterpart
-- (every version of the comparison has one: the piping package is not fire safety, and its
-- datasheets follow the ordinary exception rules).

/** The dimension and factor to the base unit of a unit of the engine's list (compare.ts). */
create or replace function public.datasheet_unit(p_unit text, out dimension text, out factor numeric)
language sql immutable set search_path = '' as $$
  select x.d, x.f
  from (values ('m', 'length', 1::numeric), ('cm', 'length', 0.01), ('mm', 'length', 0.001),
    ('m2', 'area', 1), ('cm2', 'area', 0.0001), ('mm2', 'area', 0.000001),
    ('m3/h', 'volume_flow', 1), ('m3/s', 'volume_flow', 3600), ('l/s', 'volume_flow', 3.6),
    ('l/h', 'volume_flow', 0.001), ('m/s', 'velocity', 1), ('pa', 'pressure', 1),
    ('kpa', 'pressure', 1000), ('bar', 'pressure', 100000), ('w', 'power', 1),
    ('kw', 'power', 1000), ('db(a)', 'sound_level', 1),
    ('a', 'current', 1), ('ka', 'current', 1000), ('ma', 'current', 0.001),
    ('v', 'voltage', 1), ('kv', 'voltage', 1000), ('va', 'apparent_power', 1),
    ('kva', 'apparent_power', 1000), ('lx', 'illuminance', 1), ('lux', 'illuminance', 1),
    ('ah', 'electric_charge', 1), ('mah', 'electric_charge', 0.001),
    ('h', 'duration', 60), ('min', 'duration', 1),
    ('l/min', 'volume_flow', 0.06), ('mm/min', 'flow_per_area', 1),
    ('l/min/m2', 'flow_per_area', 1), ('l/min/bar0.5', 'k_factor', 1),
    ('l/min/bar^0.5', 'k_factor', 1), ('mbar', 'pressure', 100),
    ('pa/m', 'pressure_per_length', 1), ('kpa/m', 'pressure_per_length', 1000),
    ('bar/m', 'pressure_per_length', 100000), ('mbar/m', 'pressure_per_length', 100),
    ('mce', 'pressure', 9806.65), ('l', 'volume', 1), ('w/m', 'power_per_length', 1)) x (u, d, f)
  where x.u = regexp_replace(lower(normalize(p_unit, NFKC)), '\s', '', 'g')
    and normalize(p_unit, NFKC) !~ '^\s*M\s*[[:alpha:]]';
$$;

create or replace function public.datasheet_row_citations() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_comparison public.datasheet_comparison;
begin
  select c.* into v_comparison from public.datasheet_comparison c where c.id = new.comparison_id;
  if new.fragment_id is not null and not exists (
    select 1 from public.fragment f
    where f.id = new.fragment_id and f.document_id = v_comparison.document_id
      and strpos(f.text, new.passage) > 0 and public.passage_letters(new.passage) >= 20
  ) then
    raise exception 'a characteristic cites a passage of the compared datasheet'
      using errcode = 'check_violation';
  end if;
  -- The value next to its unit, on number boundaries, as src/lib/datasheet/compare.ts reads it:
  -- not the tail of a grouped number, not a unit that goes on (NFKC folds no-break spaces).
  -- R55, R62: an electrical or low-current unit only as written, in its case, in the passage as
  -- written; any other unit folded, except one the passage writes with a mega prefix (a capital M
  -- before a letter, masked before folding), which would fold to milli. R69: a sprinkler unit is
  -- folded too, and never read when it goes on.
  if new.value is not null and (
    (select f.dimension from public.datasheet_unit(new.unit) f) is null
    or case when lower(regexp_replace(normalize(new.unit, NFKC), '\s', '', 'g'))
        in ('a', 'ka', 'ma', 'v', 'kv', 'va', 'kva', 'lx', 'lux', 'ah', 'mah', 'h', 'min')
      then normalize(new.unit, NFKC)
          not in ('A', 'kA', 'mA', 'V', 'kV', 'VA', 'kVA', 'lx', 'lux', 'Ah', 'mAh', 'h', 'min')
        or normalize(new.passage, NFKC) !~ (
          -- Not the tail of a number, nor of a fraction ("1½ h" is NFKC "11⁄2 h").
          '(?<![0-9.,⁄/])(?<![0-9] )'
          -- "1 h 30 min": minutes right after hours are one compound duration, whatever spaces.
          || case when normalize(new.unit, NFKC) = 'min'
            then '(?<![0-9]\s*h\s*)' else '' end
          || regexp_replace(normalize(new.value, NFKC), '([.])', '\\\1', 'g')
          || '\s*' || normalize(new.unit, NFKC) || '(?![[:alnum:]/])'
          -- A unit that goes on is another unit: an exponent or a joining mark before a letter
          -- or digit ("min-1", "h⁻¹" is NFKC "h−1", "A.h", "A·h").
          || '(?!\s*[-‐‑−^·.][[:alnum:]])'
          -- An ampere followed by an hour is a charge ("17 A h"); "24 h sur 24" a schedule.
          || case when normalize(new.unit, NFKC) in ('A', 'mA')
            then '(?![\s.·]*h(?![[:alpha:]]))' else '' end
          || case when normalize(new.unit, NFKC) = 'h' then '(?!\s*sur\M)' else '' end
          -- "3 A 4 SEMAINES", "14 h 30": a capital A, an h or a min before a number is the
          -- French range word or a clock time.
          || case when normalize(new.unit, NFKC) in ('A', 'h', 'min')
            then '(?!\s*[0-9])' else '' end)
      -- The mask is a letter of no unit, so that the unit is still seen to go on ("16 mMol").
      else lower(regexp_replace(normalize(new.passage, NFKC), 'M(\s*)([[:alpha:]])', 'q\1\2', 'g')) !~ (
          '(?<![0-9.,])(?<![0-9] )'
          || regexp_replace(normalize(new.value, NFKC), '([.])', '\\\1', 'g')
          || '\s*'
          || case when lower(regexp_replace(normalize(new.unit, NFKC), '\s', '', 'g')) = 'mce'
            then 'm ?ce'
            else regexp_replace(regexp_replace(lower(normalize(new.unit, NFKC)), '\s', '', 'g'),
              '([()/.^])', '\\\1', 'g') end
          || '(?![[:alnum:]/])'
          -- R78: "12 m CE" is a head, never twelve metres.
          || case when lower(regexp_replace(normalize(new.unit, NFKC), '\s', '', 'g')) = 'm'
            then '(?!\s*ce(?![[:alnum:]]))' else '' end
          -- R69, R78: a sprinkler or piping unit that goes on is another unit ("5 l/min.m2", "0.035 W/m.K").
          || case when lower(regexp_replace(normalize(new.unit, NFKC), '\s', '', 'g')) in
            ('l/min', 'mm/min', 'l/min/m2', 'l/min/bar0.5', 'l/min/bar^0.5', 'mbar', 'pa/m',
             'kpa/m', 'bar/m', 'mbar/m', 'mce', 'l', 'w/m')
            then '(?!\s*[-‐‑−^·.][[:alnum:]])' else '' end)
      end
  ) then
    raise exception 'a value is written in its passage, next to a known unit'
      using errcode = 'check_violation';
  end if;
  if new.requirement_id is not null and not exists (
    select 1
    from public.requirement_version v
    join public.requirement r on r.id = v.requirement_id
    join public.fragment f on f.id = v.fragment_id
    where v.id = new.requirement_version_id and v.requirement_id = new.requirement_id
      and v.id = public.validated_requirement_version(v.requirement_id)
      and strpos(v.passage, new.requirement_passage) > 0
      and public.passage_letters(new.requirement_passage) >= 20
      and (r.work_package_id is null
        or r.work_package_id is not distinct from v_comparison.work_package_id)
      and f.phase = 'contract'
      and f.document_id in (
        select b.document_id from public.baseline_in_force(v_comparison.project_id) b)
  ) then
    raise exception 'a requirement is the validated version in force of the baseline, cited'
      using errcode = 'check_violation';
  end if;
  if new.kind = 'pair'
     and new.flag <> public.datasheet_flag_of(new.value, new.unit, new.requirement_version_id) then
    raise exception 'the flag of a pair is the comparison of its value with the requirement''s bound'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

insert into public.validation_subject (kind, key, version, enabled) values
  ('feature', 'datasheet_comparison', 5, true);
-- Its fire safety version too (every version of the comparison has one, R28 review M1), which alone
-- lifts the exception on a fire safety datasheet's comparisons made with prompt datasheet-5.
insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'datasheet_comparison_fire_safety', 5, true, true);
