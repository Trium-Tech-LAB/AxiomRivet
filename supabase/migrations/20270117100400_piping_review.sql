-- Adversarial review of version 1.6 (piping), fixes M1, M2 and S1.
--
-- M1 (R74): the atmospheric pressure of an expansion vessel is a required input, an explicit 0
-- meaning that the pressures are already absolute. Optional, its absence silently took gauge
-- pressures as absolute (850 l, gauge 1.3 and 3.7 bar: 40.89 l required instead of 52.08 l). Only
-- rule_inputs and rule_optional_inputs change, from their latest definition (20270117100100): every
-- other branch is identical.

create or replace function public.rule_inputs(p_rule public.check_rule) returns text[]
language sql immutable set search_path = '' as $$
  select case public.engine_rule(p_rule)
    when 'duct_air_velocity_max' then array['flow', 'area']
    when 'pipe_water_velocity_max' then array['flow', 'diameter']
    when 'threshold' then array['value']
    when 'ratio_min' then array['numerator', 'denominator']
    when 'ratio_max' then array['numerator', 'denominator']
    when 'sum_balance' then array['total']
    when 'fan_pressure_vs_network' then array['fan_available']
    when 'stated_duct_velocity' then array['flow', 'area', 'stated']
    when 'coil_power_consistency' then array['flow', 'density', 'heat_capacity', 'temperature_in',
      'temperature_out', 'stated']
    when 'water_flow_consistency' then array['power', 'density', 'heat_capacity',
      'temperature_supply', 'temperature_return', 'stated']
    when 'heat_recovery_efficiency' then array['temperature_outdoor', 'temperature_extract',
      'temperature_supply']
    when 'device_rating_vs_design_current' then array['device_rating', 'design_current']
    when 'permissible_current_vs_device' then array['tabulated_current', 'device_rating']
    when 'voltage_drop' then array['phase_factor', 'current', 'length', 'cross_section', 'resistivity',
      'reactance', 'power_factor']
    when 'breaking_capacity_vs_short_circuit' then array['breaking_capacity',
      'short_circuit_current']
    when 'breaking_capacity_vs_impedance' then array['breaking_capacity', 'voltage',
      'loop_resistance', 'loop_reactance']
    when 'sound_room_level' then array['directivity', 'distance', 'room_constant']
    when 'sound_attenuation_chain' then array['source_level']
    when 'friction_loss_consistency' then array['velocity', 'diameter', 'roughness', 'viscosity',
      'density', 'stated', 'laminar_limit']
    when 'heat_loss_consistency' then array['temperature_inside', 'temperature_outside', 'stated']
    when 'power_budget' then array['budget']
    when 'battery_autonomy' then array['capacity']
    when 'loop_capacity' then array['capacity']
    when 'sprinkler_design_flow' then array['design_flow']
    when 'head_discharge' then array['k_factor', 'pressure']
    when 'sprinkler_pressure_vs_path' then array['available_pressure']
    when 'hazen_williams_consistency' then array['flow', 'diameter', 'coefficient', 'stated']
    when 'water_supply_vs_demand' then array['supply_pressure', 'demand_pressure']
    when 'tank_volume' then array['tank_volume', 'flow', 'duration']
    -- R72 to R77, piping: the power a flow carries, the pump's pressure, the vessel, the outlets
    -- of a domestic network, a gravity pipe and an insulated pipe.
    when 'transported_power_vs_emitters' then array['flow', 'density', 'heat_capacity',
      'temperature_difference']
    when 'pump_pressure_vs_network' then array['pump_available']
    when 'expansion_vessel' then array['vessel_volume', 'water_volume', 'expansion',
      'initial_pressure', 'final_pressure', 'atmospheric_pressure']
    when 'domestic_simultaneity' then array['design_flow', 'coefficient', 'count']
    when 'gravity_flow' then array['flow', 'strickler', 'wetted_area', 'hydraulic_radius', 'slope']
    when 'insulation_heat_loss_consistency' then array['conductivity', 'temperature_difference',
      'outer_diameter', 'inner_diameter', 'stated']
    else array[]::text[]
  end;
$$;

create or replace function public.rule_optional_inputs(p_rule public.check_rule) returns text[]
language sql immutable set search_path = '' as $$
  select case public.engine_rule(p_rule)
    when 'fan_pressure_vs_network' then array['density']
    when 'sprinkler_pressure_vs_path' then array['density']
    when 'pump_pressure_vs_network' then array['density']
    when 'power_balance' then array['power_factor']
    when 'permissible_current_vs_device' then array['device_factor']
    when 'voltage_drop' then array['voltage']
    when 'heat_loss_consistency' then array['air_flow', 'air_heat_capacity']
    else array[]::text[]
  end;
$$;

-- M2 and S1 (R78): the citation trigger of the datasheet comparison, from its latest definition
-- (20270117100300), with four refusals added, mirrored by src/lib/datasheet/compare.ts (readValue)
-- and evals/lib/datasheet/score.ts: a thermal conductivity written "0.035 W/m K", "W/m°C" or
-- "W/m.°C" is no loss per metre; a head written "12 m WC", "12 m C.E.", "12 m H2O", "12 m de
-- colonne d'eau" or "12 m d'eau" is no length; a litre, a head or a loss per metre followed by a
-- slash ("5 l / min", "0.02 mCE / m") is another unit; "316 L" and "304 L" (steel grades) are no
-- litres.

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
          -- R78: "12 m CE" is a head, never twelve metres; nor "12 m WC", "12 m C.E.", "12 m H2O",
          -- "12 m de colonne d'eau", "12 m d'eau" (review of 1.6, S1).
          || case when lower(regexp_replace(normalize(new.unit, NFKC), '\s', '', 'g')) = 'm'
            then '(?!\s*(?:ce(?![[:alnum:]])|wc(?![[:alnum:]])|h2o(?![[:alnum:]])|c\.e'
              || '|d(?:e\s+(?:la\s+)?colonne|[''’]\s*eau)))' else '' end
          -- R69, R78: a sprinkler or piping unit that goes on is another unit ("5 l/min.m2", "0.035 W/m.K").
          || case when lower(regexp_replace(normalize(new.unit, NFKC), '\s', '', 'g')) in
            ('l/min', 'mm/min', 'l/min/m2', 'l/min/bar0.5', 'l/min/bar^0.5', 'mbar', 'pa/m',
             'kpa/m', 'bar/m', 'mbar/m', 'mce', 'l', 'w/m')
            then '(?!\s*[-‐‑−^·.][[:alnum:]])' else '' end
          -- Review of 1.6, S1: a litre, a head or a loss per metre followed by a slash is a flow or
          -- another quantity ("5 l / min", "0.02 mCE / m").
          || case when lower(regexp_replace(normalize(new.unit, NFKC), '\s', '', 'g')) in
            ('mce', 'l', 'w/m')
            then '(?!\s*/)' else '' end
          -- Review of 1.6, M2: a conductivity ("0.035 W/m K", "W/m°C", "W/m.°C", "W/m-K") is no
          -- loss per metre.
          || case when lower(regexp_replace(normalize(new.unit, NFKC), '\s', '', 'g')) = 'w/m'
            then '(?!\s*[-‐‑−^·.]?\s*(?:°|k(?![[:alnum:]])))' else '' end)
      end
    -- Review of 1.6, S1: a steel grade is no litre ("inox 316 L", "316L", "304 L").
    or (lower(regexp_replace(normalize(new.unit, NFKC), '\s', '', 'g')) = 'l'
      and regexp_replace(normalize(new.value, NFKC), '\s', '', 'g') in ('304', '316'))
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
