-- R22, fixes from the adversarial review of the datasheet comparison.
--
-- M1  A value grouped with a no-break space was refused (raw strpos); the value is now matched
--     next to its unit, on number boundaries, in the NFKC-folded passage, as compare.ts reads it.
-- M2  The database computes the flag of a pair again from the requirement version's bound (the
--     engine's reading: threshold plus tolerance on a maximum, minus it floored at zero on a
--     minimum) and refuses another one; the prompt version must be an enabled version of the
--     feature, so that a result is never labelled under a version it was not produced by.

/** The dimension and factor to the base unit of a unit of the engine's list (compare.ts). */
create function public.datasheet_unit(p_unit text, out dimension text, out factor numeric)
language sql immutable set search_path = '' as $$
  select x.d, x.f
  from (values ('m', 'length', 1::numeric), ('cm', 'length', 0.01), ('mm', 'length', 0.001),
    ('m2', 'area', 1), ('cm2', 'area', 0.0001), ('mm2', 'area', 0.000001),
    ('m3/h', 'volume_flow', 1), ('m3/s', 'volume_flow', 3600), ('l/s', 'volume_flow', 3.6),
    ('l/h', 'volume_flow', 0.001), ('m/s', 'velocity', 1), ('pa', 'pressure', 1),
    ('kpa', 'pressure', 1000), ('bar', 'pressure', 100000), ('w', 'power', 1),
    ('kw', 'power', 1000), ('db(a)', 'sound_level', 1)) x (u, d, f)
  where x.u = regexp_replace(lower(normalize(p_unit, NFKC)), '\s', '', 'g');
$$;

/** The flag of a stated value against a requirement version: gap, within, or to compare. */
create function public.datasheet_flag_of(p_value text, p_unit text, p_version_id uuid)
returns public.datasheet_flag
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when case v.comparator
        when 'le' then b.x <= b.bound when 'lt' then b.x < b.bound
        when 'ge' then b.x >= b.bound else b.x > b.bound end
      then 'within' else 'gap' end::public.datasheet_flag
    from public.requirement_version v
    cross join lateral public.datasheet_unit(p_unit) du
    cross join lateral public.datasheet_unit(v.unit) dt
    cross join lateral (
      select public.written_value_number(p_value) * du.factor as x,
        case when v.comparator in ('le', 'lt')
          then (public.written_value_number(v.threshold)
            + coalesce(public.written_value_number(v.tolerance), 0)) * dt.factor
          else greatest(public.written_value_number(v.threshold)
            - coalesce(public.written_value_number(v.tolerance), 0), 0) * dt.factor
        end as bound
    ) b
    where v.id = p_version_id and p_value is not null and v.threshold is not null
      and du.dimension = dt.dimension
  ), 'to_compare');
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
  if new.value is not null and (
    (select f.dimension from public.datasheet_unit(new.unit) f) is null
    or normalize(lower(new.passage), NFKC) !~ (
      '(?<![0-9.,])(?<![0-9] )'
      || regexp_replace(normalize(new.value, NFKC), '([.])', '\\\1', 'g')
      || '\s*'
      || regexp_replace(regexp_replace(lower(normalize(new.unit, NFKC)), '\s', '', 'g'),
        '([()/.])', '\\\1', 'g')
      || '(?![[:alnum:]/])')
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


create or replace function public.record_datasheet_comparison(
  p_document_id uuid,
  p_outcome public.datasheet_outcome,
  p_requirement_count integer,
  p_removed integer,
  p_model text,
  p_prompt_version text,
  p_rows jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_document public.document;
  v_entry public.register_entry;
  v_id uuid;
  v_rows integer := coalesce(jsonb_array_length(p_rows), 0);
begin
  perform public.require_aal2();
  perform public.require_scope_of('document', p_document_id);
  select d.* into v_document from public.document d where d.id = p_document_id;
  select e.* into v_entry from public.register_entry e where e.id = v_document.register_entry_id;
  if v_entry.id is null or v_entry.kind <> 'datasheet' then
    raise exception 'only a datasheet of the register is compared'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.require_scope_of('register_entry', v_entry.id);
  if public.access_level(v_document.project_id) = 'external' then
    raise exception 'an external party compares no datasheet'
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_role(v_document.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  -- The prompt version is the feature version the result is labelled and audited under.
  if not exists (
    select 1 from public.validation_subject s
    where s.kind = 'feature' and s.key = 'datasheet_comparison' and s.enabled
      and s.version = public.prompt_number(p_prompt_version)
  ) then
    raise exception 'unknown prompt version %', p_prompt_version
      using errcode = 'invalid_parameter_value';
  end if;
  if p_outcome is null or (p_outcome = 'compared') <> (v_rows > 0) then
    raise exception 'a comparison has rows exactly when its outcome is compared'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.lock_project_access(v_document.project_id);
  insert into public.datasheet_comparison (project_id, document_id, entry_id, work_package_id,
    outcome, requirement_count, removed, model, prompt_version, author_id)
  values (v_document.project_id, p_document_id, v_entry.id, v_entry.work_package_id, p_outcome,
    p_requirement_count, p_removed, p_model, p_prompt_version, auth.uid())
  returning id into v_id;
  insert into public.datasheet_row (project_id, comparison_id, ordinal, kind, fragment_id, passage,
    value, unit, requirement_id, requirement_version_id, requirement_passage, flag)
  select v_document.project_id, v_id, x.ordinal, x.kind, x.fragment_id, x.passage, x.value, x.unit,
    (select v.requirement_id from public.requirement_version v
     where v.id = x.requirement_version_id),
    x.requirement_version_id, x.requirement_passage, x.flag
  from rows from (jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as (
    kind public.datasheet_row_kind, fragment_id uuid, passage text, value text, unit text,
    requirement_version_id uuid, requirement_passage text, flag public.datasheet_flag
  )) with ordinality as x (kind, fragment_id, passage, value, unit, requirement_version_id,
    requirement_passage, flag, ordinal);
  return v_id;
end;
$$;


revoke execute on function public.datasheet_unit, public.datasheet_flag_of
  from public, anon, authenticated;
