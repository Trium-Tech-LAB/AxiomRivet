-- R91 (docs/ROADMAP.md, version 1.8): the equipment priced in a quote, against the requirements.
--
-- A quote is a tender piece of kind `supplier_quote` or `subcontractor_quote` (R86). A person
-- records what the quote says of itself (the supplier's reference, its date, the day its prices
-- hold until), links it to lines of the equipment list (R22b) and may record, on a line, the
-- reference of the model priced. On a linked quote the datasheet comparison of R22 runs: the
-- same call, the same checks. Everything is kept in tables of the tender file: nothing here is
-- written on an equipment line, a register entry or a row that an account outside the tender
-- file reads.
--   - The one test of units and values. A row of a quote states a value under the test a row of
--     a datasheet passes: `datasheet_value_written`, which the trigger of `datasheet_row` now
--     calls too. Its text is the trigger's, moved, not copied.
--   - The model. A comparison is claimed before the call (`claim_tender_quote_call`) and
--     recorded after it (`record_tender_quote_comparison`); both rows are refused while the
--     deployment's setting is off (R90, AR124), so that no call is made and no answer kept.
--   - Fire safety. A quote linked to equipment of a smoke control or sprinkler work package
--     keeps no row that finds a value within its bound: the server counts such rows, and the
--     database refuses them.
--   - Findings. A reading of the pass `priced_equipment` is written with each comparison and
--     each change of a compared quote's links: from the latest comparison of each linked quote,
--     a value that differs, a value to compare by a person and a requirement the quote does not
--     answer are findings of the tender register (R89), citing the quote's passage and the
--     requirement. A row whose requirement changed since the comparison gives no finding and is
--     counted. A value within its bound is never a finding.
--   - No amount. A value is a number next to a unit of the engine's list, so never a price; a
--     reference a person records is refused when it holds an amount (R90's rule). A cited
--     passage is the quote's own text: it is stored exact and masked wherever it is shown.
-- Readers: the accounts that read the tender file (R86); writers, those that write it.
--
-- Error codes: 42501 refusal (the same words whether the quote exists or not); 22023 not a
-- quote, or a comparison under a prompt version outside the catalog; AR124 the setting is off;
-- AR128 a quote linked to no line of the equipment list is not compared.

-- 1. The test of units and values, shared ---------------------------------------------------------

/**
 * Whether a value is written in a passage next to its unit, as a row of a datasheet comparison
 * states it (R22, and each trade's units since): the one test of units and values, shared by the
 * rows of a datasheet and, from R91, by the rows of a quote of the tender file. Its text is the
 * test the trigger of `datasheet_row` held, moved here word for word.
 */
create function public.datasheet_value_written(p_passage text, p_value text, p_unit text)
returns boolean language sql immutable set search_path = '' as $$
  -- The value next to its unit, on number boundaries, as src/lib/datasheet/compare.ts reads it:
  -- not the tail of a grouped number, not a unit that goes on (NFKC folds no-break spaces).
  -- R55, R62: an electrical or low-current unit only as written, in its case, in the passage as
  -- written; any other unit folded, except one the passage writes with a mega prefix (a capital M
  -- before a letter, masked before folding), which would fold to milli. R69: a sprinkler unit is
  -- folded too, and never read when it goes on.
  select not coalesce((

    (select f.dimension from public.datasheet_unit(p_unit) f) is null
    or case when lower(regexp_replace(normalize(p_unit, NFKC), '\s', '', 'g'))
        in ('a', 'ka', 'ma', 'v', 'kv', 'va', 'kva', 'lx', 'lux', 'ah', 'mah', 'h', 'min')
      then normalize(p_unit, NFKC)
          not in ('A', 'kA', 'mA', 'V', 'kV', 'VA', 'kVA', 'lx', 'lux', 'Ah', 'mAh', 'h', 'min')
        or normalize(p_passage, NFKC) !~ (
          -- Not the tail of a number, nor of a fraction ("1½ h" is NFKC "11⁄2 h").
          '(?<![0-9.,⁄/])(?<![0-9] )'
          -- "1 h 30 min": minutes right after hours are one compound duration, whatever spaces.
          || case when normalize(p_unit, NFKC) = 'min'
            then '(?<![0-9]\s*h\s*)' else '' end
          || regexp_replace(normalize(p_value, NFKC), '([.])', '\\\1', 'g')
          || '\s*' || normalize(p_unit, NFKC) || '(?![[:alnum:]/])'
          -- A unit that goes on is another unit: an exponent or a joining mark before a letter
          -- or digit ("min-1", "h⁻¹" is NFKC "h−1", "A.h", "A·h").
          || '(?!\s*[-‐‑−^·.][[:alnum:]])'
          -- An ampere followed by an hour is a charge ("17 A h"); "24 h sur 24" a schedule.
          || case when normalize(p_unit, NFKC) in ('A', 'mA')
            then '(?![\s.·]*h(?![[:alpha:]]))' else '' end
          || case when normalize(p_unit, NFKC) = 'h' then '(?!\s*sur\M)' else '' end
          -- "3 A 4 SEMAINES", "14 h 30": a capital A, an h or a min before a number is the
          -- French range word or a clock time.
          || case when normalize(p_unit, NFKC) in ('A', 'h', 'min')
            then '(?!\s*[0-9])' else '' end)
      -- The mask is a letter of no unit, so that the unit is still seen to go on ("16 mMol").
      else lower(regexp_replace(normalize(p_passage, NFKC), 'M(\s*)([[:alpha:]])', 'q\1\2', 'g')) !~ (
          '(?<![0-9.,])(?<![0-9] )'
          || regexp_replace(normalize(p_value, NFKC), '([.])', '\\\1', 'g')
          || '\s*'
          || case when lower(regexp_replace(normalize(p_unit, NFKC), '\s', '', 'g')) = 'mce'
            then 'm ?ce'
            else regexp_replace(regexp_replace(lower(normalize(p_unit, NFKC)), '\s', '', 'g'),
              '([()/.^])', '\\\1', 'g') end
          || '(?![[:alnum:]/])'
          -- R78: "12 m CE" is a head, never twelve metres; nor "12 m WC", "12 m C.E.", "12 m H2O",
          -- "12 m de colonne d'eau", "12 m d'eau" (review of 1.6, S1).
          || case when lower(regexp_replace(normalize(p_unit, NFKC), '\s', '', 'g')) = 'm'
            then '(?!\s*(?:ce(?![[:alnum:]])|wc(?![[:alnum:]])|h2o(?![[:alnum:]])|c\.e'
              || '|d(?:e\s+(?:la\s+)?colonne|[''’]\s*eau)))' else '' end
          -- R69, R78: a sprinkler or piping unit that goes on is another unit ("5 l/min.m2", "0.035 W/m.K").
          || case when lower(regexp_replace(normalize(p_unit, NFKC), '\s', '', 'g')) in
            ('l/min', 'mm/min', 'l/min/m2', 'l/min/bar0.5', 'l/min/bar^0.5', 'mbar', 'pa/m',
             'kpa/m', 'bar/m', 'mbar/m', 'mce', 'l', 'w/m')
            then '(?!\s*[-‐‑−^·.][[:alnum:]])' else '' end
          -- Review of 1.6, S1: a litre, a head or a loss per metre followed by a slash is a flow or
          -- another quantity ("5 l / min", "0.02 mCE / m").
          || case when lower(regexp_replace(normalize(p_unit, NFKC), '\s', '', 'g')) in
            ('mce', 'l', 'w/m')
            then '(?!\s*/)' else '' end
          -- Review of 1.6, M2: a conductivity ("0.035 W/m K", "W/m°C", "W/m.°C", "W/m-K") is no
          -- loss per metre.
          || case when lower(regexp_replace(normalize(p_unit, NFKC), '\s', '', 'g')) = 'w/m'
            then '(?!\s*[-‐‑−^·.]?\s*(?:°|k(?![[:alnum:]])))' else '' end)
      end
    -- Review of 1.6, S1: a steel grade is no litre ("inox 316 L", "316L", "304 L").
    or (lower(regexp_replace(normalize(p_unit, NFKC), '\s', '', 'g')) = 'l'
      and regexp_replace(normalize(p_value, NFKC), '\s', '', 'g') in ('304', '316'))
    ), false);
$$;
revoke execute on function public.datasheet_value_written
  from public, anon, authenticated, service_role;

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
  if new.value is not null
     and not public.datasheet_value_written(new.passage, new.value, new.unit) then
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

-- 2. Tables ---------------------------------------------------------------------------------------

-- What a quote says of itself; the latest row of a quote is the one in force.
create table public.tender_quote_detail (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  piece_id uuid not null,
  supplier_reference text check (public.clean_label(supplier_reference, 100)
    and not public.tender_holds_amount(supplier_reference)),
  quoted_on date check (quoted_on between date '1990-01-01' and date '2199-12-31'),
  -- The day its prices hold until: a deadline of the accounts that read the tender file.
  valid_until date check (valid_until between date '1990-01-01' and date '2199-12-31'),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (piece_id, project_id) references public.tender_piece (id, project_id)
    on delete cascade,
  check (quoted_on is null or valid_until is null or valid_until >= quoted_on)
);
create index tender_quote_detail_piece_idx on public.tender_quote_detail (piece_id, seq desc);

-- A quote and a line of the equipment list, linked or no longer; the latest row decides.
create table public.tender_quote_line (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  piece_id uuid not null,
  equipment_id uuid not null,
  linked boolean not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (piece_id, project_id) references public.tender_piece (id, project_id)
    on delete cascade,
  foreign key (equipment_id, project_id) references public.equipment (id, project_id)
    on delete cascade
);
create index tender_quote_line_idx
  on public.tender_quote_line (piece_id, equipment_id, seq desc);

-- The reference of the model priced for a piece of equipment; null withdraws it.
create table public.tender_priced_reference (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  equipment_id uuid not null,
  reference text check (public.clean_label(reference, 100)
    and not public.tender_holds_amount(reference)),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (equipment_id, project_id) references public.equipment (id, project_id)
    on delete cascade
);
create index tender_priced_reference_idx
  on public.tender_priced_reference (equipment_id, seq desc);

-- A call of the model for one quote, claimed before it is made.
create table public.tender_quote_call (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  piece_id uuid not null,
  model text not null check (char_length(model) between 1 and 200),
  prompt_version text not null check (prompt_version ~ '^pricedequipment-[1-9][0-9]{0,5}$'),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (piece_id, project_id) references public.tender_piece (id, project_id)
    on delete cascade,
  unique (id, project_id)
);
create index tender_quote_call_piece_idx on public.tender_quote_call (piece_id, seq desc);

-- What a call gave, once the server checked it; the latest of a quote is the one shown.
create table public.tender_quote_comparison (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  piece_id uuid not null,
  call_id uuid not null unique,
  -- The lines linked when it was recorded, and their work packages: the requirements compared.
  equipment_ids uuid[] not null check (cardinality(equipment_ids) between 1 and 500),
  work_package_ids uuid[] not null check (cardinality(work_package_ids) >= 1),
  outcome public.datasheet_outcome not null,
  requirement_count integer not null check (requirement_count >= 0),
  removed integer not null check (removed >= 0),
  -- Values found within their bound and not kept: a quote of a fire safety trade (R28's rule).
  not_shown integer not null check (not_shown >= 0),
  model text not null,
  prompt_version text not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (piece_id, project_id) references public.tender_piece (id, project_id)
    on delete cascade,
  foreign key (call_id, project_id) references public.tender_quote_call (id, project_id)
    on delete cascade,
  unique (id, project_id)
);
create index tender_quote_comparison_piece_idx
  on public.tender_quote_comparison (piece_id, seq desc);

-- The rows of a comparison: the columns and the constraints of `datasheet_row`.
create table public.tender_quote_row (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  comparison_id uuid not null,
  ordinal integer not null check (ordinal > 0),
  kind public.datasheet_row_kind not null,
  fragment_id uuid,
  passage text check (btrim(passage) <> '' and char_length(passage) <= 4000),
  value text check (public.is_written_value(value)),
  unit text check (char_length(unit) between 1 and 20),
  requirement_id uuid,
  requirement_version_id uuid,
  requirement_passage text check (btrim(requirement_passage) <> ''
    and char_length(requirement_passage) <= 4000),
  flag public.datasheet_flag,
  foreign key (comparison_id, project_id)
    references public.tender_quote_comparison (id, project_id) on delete cascade,
  foreign key (fragment_id, project_id) references public.tender_fragment (id, project_id)
    on delete cascade,
  foreign key (requirement_id, project_id) references public.requirement (id, project_id)
    on delete cascade,
  foreign key (requirement_version_id, project_id)
    references public.requirement_version (id, project_id) on delete cascade,
  unique (comparison_id, ordinal),
  unique (id, project_id),
  check ((fragment_id is null) = (passage is null)),
  check ((value is null) = (unit is null) and (value is null or fragment_id is not null)),
  check ((requirement_id is null) = (requirement_version_id is null)
    and (requirement_id is null) = (requirement_passage is null)),
  check (case kind
    when 'pair' then fragment_id is not null and requirement_id is not null and flag is not null
    when 'no_requirement' then fragment_id is not null and requirement_id is null
      and value is not null and flag is null
    else fragment_id is null and requirement_id is not null and flag is null end),
  check (flag is null or flag = 'to_compare' or value is not null)
);
-- A requirement appears once in a comparison: a finding is known by its quote and requirement.
create unique index tender_quote_row_requirement_key
  on public.tender_quote_row (comparison_id, requirement_id) where requirement_id is not null;

-- A finding of the pass `priced_equipment` is the row it comes from.
alter table public.tender_finding add column quote_row_id uuid,
  add foreign key (quote_row_id, project_id) references public.tender_quote_row (id, project_id)
    on delete cascade;

-- 3. The guards of a row ---------------------------------------------------------------------------

create trigger tender_model_guard before insert on public.tender_quote_call
for each row execute function public.tender_model_guard();
create trigger tender_model_guard before insert on public.tender_quote_comparison
for each row execute function public.tender_model_guard();

/**
 * A row of a quote's comparison, as `datasheet_row_citations` checks a row of a datasheet: a
 * characteristic cites a passage of the quote compared, a value is written there next to its
 * unit (the one shared test), a requirement is the validated version in force of the baseline,
 * of a work package of the lines the quote was linked to or of none, and the flag is the
 * database's own comparison. And, for a fire safety trade, no value within its bound.
 */
create function public.tender_quote_row_citations() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_comparison public.tender_quote_comparison;
begin
  select c.* into v_comparison
  from public.tender_quote_comparison c where c.id = new.comparison_id;
  if new.fragment_id is not null and not exists (
    select 1 from public.tender_fragment f
    where f.id = new.fragment_id and f.piece_id = v_comparison.piece_id
      and strpos(f.text, new.passage) > 0 and public.passage_letters(new.passage) >= 20
  ) then
    raise exception 'a characteristic cites a passage of the compared quote'
      using errcode = 'check_violation';
  end if;
  if new.value is not null
     and not public.datasheet_value_written(new.passage, new.value, new.unit) then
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
        or r.work_package_id = any (v_comparison.work_package_ids))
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
  if new.flag = 'within' and exists (
    select 1 from public.work_package w
    where w.id = any (v_comparison.work_package_ids)
      and w.trade::text in ('smoke_control', 'sprinkler')
  ) then
    raise exception 'a quote of a fire safety trade keeps no value within its bound'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke execute on function public.tender_quote_row_citations
  from public, anon, authenticated, service_role;
create trigger tender_quote_row_citations before insert on public.tender_quote_row
for each row execute function public.tender_quote_row_citations();

-- 4. Insert-only, audit, row-level security -------------------------------------------------------

do $$
declare
  v_table text;
begin
  foreach v_table in array array['tender_quote_detail', 'tender_quote_line',
    'tender_priced_reference', 'tender_quote_call', 'tender_quote_comparison',
    'tender_quote_row']
  loop
    execute format('create trigger %I before update on public.%I
      for each row execute function public.refuse_update()', v_table || '_refuse_update', v_table);
    execute format('create trigger %I before delete on public.%I
      for each row execute function public.refuse_delete()', v_table || '_refuse_delete', v_table);
    execute format('create trigger %I before truncate on public.%I
      for each statement execute function public.refuse_truncate()',
      v_table || '_refuse_truncate', v_table);
    -- The chain records what a person recorded and that a comparison was made, never a row's
    -- text.
    if v_table <> 'tender_quote_row' then
      execute format('create trigger audit after insert on public.%I
        for each row execute function public.audit_row()', v_table);
    end if;
    execute format('alter table public.%I enable row level security', v_table);
    execute format('create policy second_factor on public.%I as restrictive for all
      to authenticated
      using ((select public.require_aal2())) with check ((select public.require_aal2()))',
      v_table);
    execute format('create policy %I on public.%I for select to authenticated
      using (project_id in (select public.tender_projects()))', v_table || '_select', v_table);
    execute format('revoke all on public.%I from anon, authenticated, service_role', v_table);
    execute format('grant select on public.%I to authenticated', v_table);
  end loop;
end;
$$;
revoke all on sequence public.tender_quote_detail_seq_seq, public.tender_quote_line_seq_seq,
  public.tender_priced_reference_seq_seq, public.tender_quote_call_seq_seq,
  public.tender_quote_comparison_seq_seq
  from anon, authenticated, service_role;


-- 5. What a person records -------------------------------------------------------------------------

/**
 * The quote a writer of the tender file names, or the refusal an unknown quote gets: the same
 * words, so that a quote's id tells nothing to an account that does not read the tender file.
 */
create function public.tender_quote_for_writer(p_piece_id uuid) returns public.tender_piece
language plpgsql stable security definer set search_path = '' as $$
declare
  v_piece public.tender_piece;
begin
  perform public.require_aal2();
  select p.* into v_piece from public.tender_piece p where p.id = p_piece_id;
  if v_piece.id is null or not coalesce(public.writes_tender(v_piece.project_id), false) then
    raise exception 'quote not found' using errcode = 'insufficient_privilege';
  end if;
  if v_piece.kind::text not in ('supplier_quote', 'subcontractor_quote') then
    raise exception 'this piece of the tender file is not a quote'
      using errcode = 'invalid_parameter_value';
  end if;
  return v_piece;
end;
$$;
revoke execute on function public.tender_quote_for_writer
  from public, anon, authenticated, service_role;

/** The lines of the equipment list each quote is linked to, as the latest rows say. */
create function public.tender_quote_links(p_project_id uuid)
returns table (piece_id uuid, equipment_id uuid)
language sql stable security invoker set search_path = '' as $$
  select l.piece_id, l.equipment_id from (
    select distinct on (q.piece_id, q.equipment_id) q.piece_id, q.equipment_id, q.linked
    from public.tender_quote_line q where q.project_id = p_project_id
    order by q.piece_id, q.equipment_id, q.seq desc
  ) l where l.linked;
$$;

/** The supplier's reference of a quote, its date and the day its prices hold until. */
create function public.record_tender_quote_detail(
  p_piece_id uuid, p_supplier_reference text default null, p_quoted_on date default null,
  p_valid_until date default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_piece public.tender_piece;
  v_id uuid;
begin
  perform public.require_aal2();
  v_piece := public.tender_quote_for_writer(p_piece_id);
  insert into public.tender_quote_detail (project_id, piece_id, supplier_reference, quoted_on,
    valid_until, author_id, created_at)
  values (v_piece.project_id, v_piece.id,
    nullif(normalize(btrim(coalesce(p_supplier_reference, '')), nfc), ''), p_quoted_on,
    p_valid_until, auth.uid(), clock_timestamp())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * Links a quote to a line of the equipment list, or takes the link away. When the quote was
 * compared, the findings follow: a new reading is written from what is linked now.
 */
create function public.set_tender_quote_line(p_piece_id uuid, p_equipment_id uuid,
  p_linked boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_piece public.tender_piece;
  v_now boolean;
begin
  perform public.require_aal2();
  v_piece := public.tender_quote_for_writer(p_piece_id);
  if p_linked is null or not exists (
    select 1 from public.equipment e
    where e.id = p_equipment_id and e.project_id = v_piece.project_id
  ) then
    raise exception 'a line of the equipment list of the project'
      using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('tender_pair:' || v_piece.project_id::text, 0));
  select q.linked into v_now from public.tender_quote_line q
  where q.piece_id = v_piece.id and q.equipment_id = p_equipment_id
  order by q.seq desc limit 1;
  if coalesce(v_now, false) = p_linked then
    return;
  end if;
  insert into public.tender_quote_line (project_id, piece_id, equipment_id, linked, author_id,
    created_at)
  values (v_piece.project_id, v_piece.id, p_equipment_id, p_linked, auth.uid(),
    clock_timestamp());
  if exists (select 1 from public.tender_quote_comparison c where c.piece_id = v_piece.id) then
    perform public.tender_priced_reading(v_piece.project_id);
  end if;
end;
$$;

/** The reference of the model priced for a piece of equipment; an empty one withdraws it. */
create function public.record_tender_priced_reference(p_equipment_id uuid, p_reference text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select e.project_id into v_project from public.equipment e where e.id = p_equipment_id;
  if v_project is null or not coalesce(public.writes_tender(v_project), false) then
    raise exception 'equipment not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.tender_priced_reference (project_id, equipment_id, reference, author_id,
    created_at)
  values (v_project, p_equipment_id,
    nullif(normalize(btrim(coalesce(p_reference, '')), nfc), ''), auth.uid(), clock_timestamp())
  returning id into v_id;
  return v_id;
end;
$$;

-- 6. A comparison: claimed, then recorded ---------------------------------------------------------

/**
 * Claims the one call a comparison of a quote makes. Refused while the deployment's setting is
 * off (the guard of the row, AR124), for a quote linked to no line (AR128) and under a prompt
 * version that is not a feature of the catalog: the server calls the model only with the id
 * this returns.
 */
create function public.claim_tender_quote_call(p_piece_id uuid, p_model text,
  p_prompt_version text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_piece public.tender_piece;
  v_id uuid;
begin
  perform public.require_aal2();
  v_piece := public.tender_quote_for_writer(p_piece_id);
  if coalesce(p_prompt_version, '') !~ '^pricedequipment-[1-9][0-9]{0,5}$' or not exists (
    select 1 from public.validation_subject s
    where s.kind = 'feature' and s.key = 'tender_priced_equipment' and s.enabled
      and s.version = public.prompt_number(p_prompt_version)
  ) then
    raise exception 'unknown prompt version' using errcode = 'invalid_parameter_value';
  end if;
  if not exists (
    select 1 from public.tender_quote_links(v_piece.project_id) l where l.piece_id = v_piece.id
  ) then
    raise exception 'a quote is compared once it is linked to a line of the equipment list'
      using errcode = 'AR128';
  end if;
  insert into public.tender_quote_call (project_id, piece_id, model, prompt_version, author_id,
    created_at)
  values (v_piece.project_id, v_piece.id, left(coalesce(nullif(btrim(p_model), ''), '?'), 200),
    p_prompt_version, auth.uid(), clock_timestamp())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * Records what a claimed call gave: the comparison, its rows as the server checked them (each
 * checked again by the trigger of the row), then the reading of the pass. By the account that
 * claimed the call, once; a call that failed is not recorded. `p_equipment_ids` are the lines
 * the server read the requirements from: refused (AR129) when the lines linked now differ, so
 * that a comparison never stands for lines whose requirements it was not given.
 */
create function public.record_tender_quote_comparison(
  p_call_id uuid, p_outcome public.datasheet_outcome, p_requirement_count integer,
  p_removed integer, p_not_shown integer, p_rows jsonb, p_equipment_ids uuid[]
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_call public.tender_quote_call;
  v_equipment uuid[];
  v_packages uuid[];
  v_id uuid;
  v_rows integer := coalesce(jsonb_array_length(p_rows), 0);
begin
  perform public.require_aal2();
  select c.* into v_call from public.tender_quote_call c where c.id = p_call_id;
  if v_call.id is null or v_call.author_id is distinct from auth.uid()
      or not coalesce(public.writes_tender(v_call.project_id), false) then
    raise exception 'call not found' using errcode = 'insufficient_privilege';
  end if;
  -- A call that gave no answer records nothing: the quote keeps its comparison, and its claim
  -- is the trace of the call.
  if p_outcome is null or p_outcome = 'model_error'
      or (p_outcome = 'compared') <> (v_rows > 0) or v_rows > 500 then
    raise exception 'a comparison has rows exactly when its outcome is compared'
      using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tender_pair:' || v_call.project_id::text, 0));
  select coalesce(array_agg(l.equipment_id order by l.equipment_id), '{}'),
    coalesce(array_agg(distinct e.work_package_id), '{}')
  into v_equipment, v_packages
  from public.tender_quote_links(v_call.project_id) l
  join public.equipment e on e.id = l.equipment_id
  where l.piece_id = v_call.piece_id;
  if cardinality(v_equipment) = 0 then
    raise exception 'a quote is compared once it is linked to a line of the equipment list'
      using errcode = 'AR128';
  end if;
  if p_equipment_ids is null or array_position(p_equipment_ids, null) is not null
      or v_equipment is distinct from (
        select array_agg(distinct x order by x) from unnest(p_equipment_ids) x) then
    raise exception 'the lines linked to the quote changed during the comparison: compare again'
      using errcode = 'AR129';
  end if;
  insert into public.tender_quote_comparison (project_id, piece_id, call_id, equipment_ids,
    work_package_ids, outcome, requirement_count, removed, not_shown, model, prompt_version,
    author_id, created_at)
  values (v_call.project_id, v_call.piece_id, v_call.id, v_equipment, v_packages, p_outcome,
    coalesce(p_requirement_count, 0), coalesce(p_removed, 0), coalesce(p_not_shown, 0),
    v_call.model, v_call.prompt_version, auth.uid(), clock_timestamp())
  returning id into v_id;
  insert into public.tender_quote_row (project_id, comparison_id, ordinal, kind, fragment_id,
    passage, value, unit, requirement_id, requirement_version_id, requirement_passage, flag)
  select v_call.project_id, v_id, x.ordinal, x.kind, x.fragment_id, x.passage, x.value, x.unit,
    (select v.requirement_id from public.requirement_version v
     where v.id = x.requirement_version_id),
    x.requirement_version_id, x.requirement_passage, x.flag
  from rows from (jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as (
    kind public.datasheet_row_kind, fragment_id uuid, passage text, value text, unit text,
    requirement_version_id uuid, requirement_passage text, flag public.datasheet_flag
  )) with ordinality as x (kind, fragment_id, passage, value, unit, requirement_version_id,
    requirement_passage, flag, ordinal);
  perform public.tender_priced_reading(v_call.project_id);
  return v_id;
end;
$$;

-- 7. The reading of the pass: findings of the tender register --------------------------------------

/**
 * Writes the reading of the pass `priced_equipment` from what the tables hold now: the latest
 * comparison of each quote that is linked to a line. Called by the functions above, under the
 * project's lock of readings, never by an account: a finding of this pass is a row the
 * database checked, not a statement of the server.
 */
create function public.tender_priced_reading(p_project_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := gen_random_uuid();
  v_now timestamptz := clock_timestamp();
  v_rows jsonb;
  v_counts jsonb;
begin
  with linked as (
    select l.piece_id, count(*) as lines, array_agg(distinct e.work_package_id) as packages
    from public.tender_quote_links(p_project_id) l
    join public.equipment e on e.id = l.equipment_id
    group by l.piece_id
  ), latest as (
    select distinct on (c.piece_id) c.*, k.packages as linked_packages
    from public.tender_quote_comparison c join linked k on k.piece_id = c.piece_id
    order by c.piece_id, c.seq desc
  ), listed as (
    select r.*, c.piece_id,
      -- A requirement decided again, a piece taken out of the baseline, or a work package the
      -- quote is no longer linked to by any line, since: no finding. A requirement common to
      -- every work package stays in scope, as the comparison selects it (selectRequirements).
      r.requirement_id is null or coalesce(
        r.requirement_version_id = public.validated_requirement_version(r.requirement_id)
        and exists (
          select 1 from public.requirement q where q.id = r.requirement_id
            and (q.work_package_id is null or q.work_package_id = any (c.linked_packages)))
        and exists (
          select 1 from public.requirement_version v join public.fragment f on f.id = v.fragment_id
          where v.id = r.requirement_version_id and f.document_id in (
            select b.document_id from public.baseline_in_force(p_project_id) b)), false)
        as current
    from public.tender_quote_row r join latest c on c.id = r.comparison_id
  ), found as (
    select l.*, case
        when l.kind = 'pair' and l.flag = 'gap' then 'priced_value_differs'
        when l.kind = 'pair' and l.flag = 'to_compare' then 'priced_value_to_compare'
        when l.kind = 'no_characteristic' then 'priced_requirement_unanswered' end as finding_kind,
      'quote:' || l.piece_id::text || ':requirement:' || l.requirement_id::text as object_key
    from listed l where l.current and l.requirement_id is not null
  )
  select
    coalesce((select jsonb_agg(jsonb_build_object(
        'id', gen_random_uuid(), 'row_id', f.id, 'kind', f.finding_kind,
        'piece_id', f.piece_id, 'object_key', f.object_key,
        'work_package_id', (select q.work_package_id from public.requirement q
          where q.id = f.requirement_id),
        'document_id', (select g.document_id from public.requirement_version v
          join public.fragment g on g.id = v.fragment_id where v.id = f.requirement_version_id),
        'baseline_fragment_id', (select v.fragment_id from public.requirement_version v
          where v.id = f.requirement_version_id),
        'fragment_id', f.fragment_id, 'passage', f.passage,
        'requirement_passage', f.requirement_passage,
        'detail', case when f.value is null then '{}'::jsonb
          else jsonb_build_object('value', left(f.value, 50), 'unit', f.unit) end,
        -- The same row found again by a later comparison is the same finding: its quote, its
        -- requirement as validated, and what the quote writes for it.
        'finding_key', encode(sha256(convert_to(jsonb_build_array(f.finding_kind, f.object_key,
          f.requirement_version_id, f.value, f.unit,
          encode(sha256(convert_to(coalesce(f.passage, ''), 'UTF8')), 'hex'))::text, 'UTF8')),
          'hex')) order by f.piece_id, f.ordinal)
      from found f where f.finding_kind is not null), '[]'),
    jsonb_build_object(
      'quotes_linked', (select count(*) from linked),
      'quotes_compared', (select count(*) from latest),
      'quote_rows', (select count(*) from listed),
      'pairs', (select count(*) from listed l where l.kind = 'pair'),
      'values_differing', (select count(*) from listed l where l.current and l.flag = 'gap'),
      'values_to_compare',
        (select count(*) from listed l where l.current and l.flag = 'to_compare'),
      'requirements_unanswered',
        (select count(*) from listed l where l.current and l.kind = 'no_characteristic'),
      'without_requirement', (select count(*) from listed l where l.kind = 'no_requirement'),
      'requirements_changed', (select count(*) from listed l where not l.current),
      'rows_not_kept', (select coalesce(sum(c.not_shown), 0) from latest c),
      'rows_removed', (select coalesce(sum(c.removed), 0) from latest c))
  into v_rows, v_counts;

  insert into public.tender_reading (id, project_id, pass, effective_on, recorded_at, counts,
    content_digest, created_by)
  select v_id, p_project_id, p.pass, (v_now at time zone 'utc')::date, v_now, v_counts,
    encode(sha256(convert_to(coalesce((
      select string_agg(r ->> 'finding_key', ',' order by r ->> 'finding_key')
      from jsonb_array_elements(v_rows) r), ''), 'UTF8')), 'hex'),
    auth.uid()
  from (select e.enumlabel::public.tender_pass as pass from pg_catalog.pg_enum e
    where e.enumtypid = 'public.tender_pass'::regtype and e.enumlabel = 'priced_equipment') p;

  insert into public.tender_finding (id, reading_id, project_id, pass, kind, informative,
    work_package_id, piece_id, document_id, object_key, finding_key, detail, quote_row_id,
    created_by)
  select (r ->> 'id')::uuid, v_id, p_project_id, public.tender_finding_pass(k.kind), k.kind,
    public.tender_finding_informative(k.kind), (r ->> 'work_package_id')::uuid,
    (r ->> 'piece_id')::uuid, (r ->> 'document_id')::uuid, r ->> 'object_key',
    r ->> 'finding_key', r -> 'detail', (r ->> 'row_id')::uuid, auth.uid()
  from jsonb_array_elements(v_rows) r
  cross join lateral (select (r ->> 'kind')::public.tender_finding_kind as kind) k;

  -- The quote's passage, when the row has one, then the requirement's.
  insert into public.tender_finding_source (finding_id, project_id, ordinal, side, piece_id,
    tender_fragment_id, document_id, fragment_id, passage)
  select (r ->> 'id')::uuid, p_project_id, 0, 'tender'::public.tender_source_side,
    (r ->> 'piece_id')::uuid,
    (r ->> 'fragment_id')::uuid, null, null, r ->> 'passage'
  from jsonb_array_elements(v_rows) r
  union all
  select (r ->> 'id')::uuid, p_project_id, 1, 'baseline'::public.tender_source_side, null, null,
    (r ->> 'document_id')::uuid, (r ->> 'baseline_fragment_id')::uuid,
    r ->> 'requirement_passage'
  from jsonb_array_elements(v_rows) r;
  return v_id;
end;
$$;
revoke execute on function public.tender_priced_reading
  from public, anon, authenticated, service_role;

/** The pass and the standing of the kinds of finding, with those of this pass. */
create or replace function public.tender_finding_pass(p_kind public.tender_finding_kind)
returns public.tender_pass language sql immutable set search_path = '' as $$
  select case
    when p_kind::text in ('priced_value_differs', 'priced_value_to_compare',
      'priced_requirement_unanswered') then 'priced_equipment'
    when p_kind::text in ('article_without_pricing_line', 'pricing_line_without_price',
      'pricing_line_with_mention', 'pricing_line_without_article', 'quantity_differs',
      'quantity_units_differ', 'pricing_quantity_not_compared')
    then 'pricing_coverage' else 'documents_as_priced' end::public.tender_pass;
$$;
create or replace function public.tender_finding_informative(
  p_kind public.tender_finding_kind
) returns boolean language sql immutable set search_path = '' as $$
  select p_kind::text in ('quantity_not_compared', 'row_designation_differs',
    'pricing_line_with_mention', 'pricing_line_without_article', 'quantity_units_differ',
    'pricing_quantity_not_compared', 'priced_value_to_compare',
    'priced_requirement_unanswered');
$$;

-- 8. What the screens read --------------------------------------------------------------------------

/**
 * The day each quote's prices hold until, for the deadlines (R46) of an account that reads the
 * tender file: under that account's own rights, so that any other account reads no row.
 */
create function public.tender_quote_validity(p_project_id uuid)
returns table (piece_id uuid, file_name text, supplier_reference text, valid_until date)
language sql stable security invoker set search_path = '' as $$
  select d.piece_id, p.file_name, d.supplier_reference, d.valid_until from (
    select distinct on (q.piece_id) q.piece_id, q.supplier_reference, q.valid_until
    from public.tender_quote_detail q where q.project_id = p_project_id
    order by q.piece_id, q.seq desc
  ) d join public.tender_piece p on p.id = d.piece_id
  where d.valid_until is not null;
$$;

do $$
declare
  v_function text;
begin
  foreach v_function in array array['tender_quote_links', 'record_tender_quote_detail',
    'set_tender_quote_line', 'record_tender_priced_reference', 'claim_tender_quote_call',
    'record_tender_quote_comparison', 'tender_quote_validity']
  loop
    execute format('revoke execute on function public.%I from public, anon, authenticated, '
      'service_role', v_function);
    execute format('grant execute on function public.%I to authenticated', v_function);
  end loop;
end;
$$;


/**
 * The accounts that wrote in the tender file, by their address, for those who read it: the
 * register of R90, and now what a person recorded of a quote, the lines it was linked to and the
 * references priced. `create or replace` keeps the grants of R90.
 */
create or replace function public.tender_item_people(p_project_id uuid)
returns table (user_id uuid, email text)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select u.id, u.email::text from auth.users u
  where public.account_reads_tender(p_project_id, (select auth.uid()))
    and u.id in (
      select i.created_by from public.tender_item i where i.project_id = p_project_id
      union
      select v.author_id from public.tender_item_version v where v.project_id = p_project_id
      union
      select t.author_id from public.tender_item_fate t where t.project_id = p_project_id
      union
      select d.author_id from public.tender_quote_detail d where d.project_id = p_project_id
      union
      select l.author_id from public.tender_quote_line l where l.project_id = p_project_id
      union
      select r.author_id from public.tender_priced_reference r
      where r.project_id = p_project_id);
$$;

-- 9. Feedback and the sampled audit (R5a, R89b) -----------------------------------------------------

insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'tender_priced_equipment', 1, false, true);

/**
 * The version of the feature a finding stands under: the number of the prompt of the comparison
 * its row comes from for a finding of the pass `priced_equipment`, 1 for the passes the server
 * computes without a model.
 */
create function public.tender_finding_subject_version(p_finding_id uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select public.prompt_number(c.prompt_version)
    from public.tender_finding f
    join public.tender_quote_row r on r.id = f.quote_row_id
    join public.tender_quote_comparison c on c.id = r.comparison_id
    where f.id = p_finding_id), 1);
$$;
revoke execute on function public.tender_finding_subject_version
  from public, anon, authenticated, service_role;

do $$
declare
  v_def text;
  v_old constant text := E'    when \'tender_finding\' then\n'
    || E'      select f.project_id, \'tender_\' || f.pass::text, 1\n';
  v_scope constant text := E'    when \'tender_finding\' then\n      return;';
  v_export constant text :=
    E'f.subject_kind::text not in (\'tender_finding\', \'tender_item\')';
begin
  v_def := pg_get_functiondef('public.send_feedback(public.result_kind, uuid, public.feedback_category, text)'::regprocedure);
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'send_feedback: expected its tender_finding branch, once';
  end if;
  -- On a row of a quote's comparison, from an account that reads the tender file; and a
  -- finding of the pass stands under its comparison's prompt.
  execute replace(v_def, v_old,
    E'    when \'tender_quote_row\' then\n'
    || E'      select r.project_id, \'tender_priced_equipment\', public.prompt_number(c.prompt_version)\n'
    || E'      into v_project, v_key, v_version\n'
    || E'      from public.tender_quote_row r\n'
    || E'      join public.tender_quote_comparison c on c.id = r.comparison_id\n'
    || E'      where r.id = p_subject_id\n'
    || E'        and public.account_reads_tender(r.project_id, auth.uid());\n'
    || E'    when \'tender_finding\' then\n'
    || E'      select f.project_id, \'tender_\' || f.pass::text,\n'
    || E'        public.tender_finding_subject_version(f.id)\n');
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if (length(v_def) - length(replace(v_def, v_scope, ''))) / length(v_scope) <> 1 then
    raise exception 'require_scope_of: expected its tender_finding branch, once';
  end if;
  execute replace(v_def, v_scope,
    E'    when \'tender_quote_row\' then\n      return;\n' || v_scope);
  v_def := pg_get_functiondef('public.feedback_export(uuid, boolean)'::regprocedure);
  if (length(v_def) - length(replace(v_def, v_export, ''))) / length(v_export) <> 2 then
    raise exception 'feedback_export: expected its two exclusions of the tender file';
  end if;
  execute replace(v_def, v_export,
    E'f.subject_kind::text not in (\'tender_finding\', \'tender_item\', \'tender_quote_row\')');
end;
$$;

drop policy feedback_tender on public.feedback;
create policy feedback_tender on public.feedback as restrictive for select to authenticated
  using (subject_kind::text not in ('tender_finding', 'tender_item', 'tender_quote_row')
    or project_id in (select public.tender_projects()));

do $$
declare
  v_def text := pg_get_functiondef(
    'public.tender_audit_population(uuid, timestamptz, timestamptz)'::regprocedure);
  v_old constant text :=
    E'and s.key = \'tender_\' || x.pass::text and s.version = 1 and s.enabled';
begin
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'tender_audit_population: expected the subject of a finding, once';
  end if;
  -- A finding of the pass `priced_equipment` is drawn under its comparison's prompt.
  execute replace(v_def, v_old,
    E'and s.key = \'tender_\' || x.pass::text\n'
    || E'    and s.version = public.tender_finding_subject_version(x.id) and s.enabled');
end;
$$;
