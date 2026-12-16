-- R104 at the cap (5,000 rows read): `record_snag_list` inserted the snags and their lines one
-- row at a time in a PL/pgSQL loop, a lookup and up to two inserts per row. On an idle machine the
-- call took about 1.3 s of the 8 s statement timeout of `authenticated`, half of it in the loop
-- itself; on a busy one (the CI runner while the Lean tests compile, or a server running checks)
-- it ran past the timeout, and the import failed with 57014, shown as "invalid".
--
-- The same function, with the same checks in the same order, now inserts the snags in one
-- statement and the lines in another. Nothing else changes: the snags are created on their first
-- appearance in the project, in the order of the sheet; every line read gets its row; a reference
-- the table refuses, a duplicate reference within the list or two imports at once fail as before;
-- each row is still audited by its own trigger. Only the order of the audit events within one
-- import changes (every new snag, then every line), which nothing reads as meaningful.

create or replace function public.record_snag_list(
  p_project_id uuid, p_mapping_id uuid, p_file_name text, p_sha256 text, p_source_rows integer,
  p_unread jsonb, p_lines jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_list uuid;
  v_path text := p_project_id::text || '/' || p_sha256;
begin
  perform public.require_aal2();
  if not public.snag_importer(p_project_id) then
    raise exception 'not allowed to import a snag list into project %', p_project_id
      using errcode = 'insufficient_privilege';
  end if;
  if not exists (
    select 1 from public.snag_sheet_mapping m
    where m.id = p_mapping_id and m.project_id = p_project_id
  ) then
    raise exception 'mapping % not found', p_mapping_id using errcode = '22023';
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_typeof(p_unread) <> 'array'
     or p_source_rows is distinct from jsonb_array_length(p_lines) + jsonb_array_length(p_unread)
  then
    raise exception 'the rows read and not read do not add up to the sheet''s rows'
      using errcode = 'AR230';
  end if;
  if jsonb_array_length(p_lines) > 5000 or p_source_rows > 20000 then
    raise exception 'too many rows' using errcode = '22023';
  end if;
  -- Every row read lies below the mapping's header row (the write back never touches it).
  if exists (
    select 1 from jsonb_array_elements(p_lines) e (line), public.snag_sheet_mapping m
    where m.id = p_mapping_id
      and coalesce((e.line ->> 'row')::integer <= m.header_row, true)
  ) then
    raise exception 'a row read is not below the header row' using errcode = '22023';
  end if;
  -- Every row not read is a row below the header and one of the reasons the screen names,
  -- and nothing else: the list stores what the reading found, never free text.
  if exists (
    select 1 from jsonb_array_elements(p_unread) e (item), public.snag_sheet_mapping m
    where m.id = p_mapping_id
      and not coalesce(
        jsonb_typeof(e.item) = 'object'
        and (select array_agg(k order by k) from jsonb_object_keys(e.item) k)
          = array['reason', 'row']
        and jsonb_typeof(e.item -> 'row') = 'number'
        and (e.item ->> 'row') ~ '^[0-9]{1,7}$'
        and (e.item ->> 'row')::integer > m.header_row
        and (e.item ->> 'reason') in ('missingReference', 'missingDescription',
          'duplicateReference', 'mergedCell', 'unreadableCell', 'tooLong'),
        false)
  ) then
    raise exception 'a row not read is not a row below the header with a known reason'
      using errcode = '22023';
  end if;
  -- The object of a standard held under a licence is never a snag list (nor written back).
  if not exists (
    select 1 from storage.objects o where o.bucket_id = 'documents' and o.name = v_path
  ) or v_path in (select public.project_archive_standard_objects(p_project_id)) then
    raise exception 'the sheet is not stored' using errcode = '22023';
  end if;
  insert into public.snag_list (project_id, mapping_id, file_name, sha256, storage_path,
    source_rows, read_rows, unread)
  values (p_project_id, p_mapping_id, p_file_name, p_sha256, v_path, p_source_rows,
    jsonb_array_length(p_lines), p_unread)
  returning id into v_list;
  -- Each snag on its first appearance in the project, in the order of the sheet. A reference
  -- missing or out of bounds is refused by the table, as one row at a time would be.
  insert into public.snag (project_id, reference)
  select p_project_id, r.reference
  from (
    select btrim(e.line ->> 'reference') as reference, min(e.n) as first_row
    from jsonb_array_elements(p_lines) with ordinality e (line, n)
    group by 1
  ) r
  where not exists (
    select 1 from public.snag s where s.project_id = p_project_id and s.reference = r.reference)
  order by r.first_row;
  -- Then each line, with its snag found by its unique key, row by row (a join planned on the
  -- estimate of 100 elements became a nested loop over every snag of the project). A line whose
  -- snag is missing gets none and is refused by the table, never dropped from the count.
  insert into public.snag_line (project_id, list_id, snag_id, row_number, description,
    location, work_package_text, work_package_id, due_text, due_on)
  select p_project_id, v_list,
    (select s.id from public.snag s
      where s.project_id = p_project_id and s.reference = btrim(e.line ->> 'reference')),
    (e.line ->> 'row')::integer, e.line ->> 'description',
    nullif(btrim(coalesce(e.line ->> 'location', '')), ''),
    nullif(btrim(coalesce(e.line ->> 'workPackage', '')), ''),
    (select w.id from public.work_package w
      where w.project_id = p_project_id
        and lower(w.code) = lower(btrim(e.line ->> 'workPackage'))
      order by w.code limit 1),
    nullif(btrim(coalesce(e.line ->> 'due', '')), ''),
    (e.line ->> 'dueOn')::date
  from jsonb_array_elements(p_lines) with ordinality e (line, n)
  order by e.n;
  return v_list;
end;
$$;
