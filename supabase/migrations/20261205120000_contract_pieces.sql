-- R8 (first half of step 42 of docs/PLAN-v3.md): every contract piece may hold fragments, a DPGF
-- is read row by row, and a piece is imported with its kind, effective date and work packages.
--
-- No row is rewritten. Reads stay security invoker and no wider than is_member (R11 narrows).

-- 1. Where a fragment sits in its source, for the viewer of R8a: a page (PDF), a sheet and a row
-- with the cell read (DPGF .xlsx), or neither (.docx, which has no stable pages).
alter table public.fragment
  add column sheet text check (char_length(sheet) between 1 and 31),
  add column row_number integer check (row_number > 0),
  add column cell text check (cell ~ '^[A-Z]{1,3}[1-9][0-9]*$'),
  add constraint fragment_page_or_sheet check (page is null or sheet is null),
  add constraint fragment_sheet_has_row check ((sheet is null) = (row_number is null)),
  add constraint fragment_cell_on_row check (
    cell is null or (sheet is not null and substring(cell from '[0-9]+$')::integer = row_number)
  );

-- 2. Fragments belong to any piece of the contract but a drawing, which is listed and not read.
create or replace function public.fragment_of_specification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.document d
    where d.id = new.document_id and d.piece_kind is not null and d.piece_kind <> 'drawing'
  ) then
    raise exception 'fragments belong to a contract piece that is not a drawing'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- 3. A DPGF read from a workbook keeps its reconciliation (rows counted, rows skipped) like a
-- comment source; a DPGF in PDF has none. The checks of R6 get names, so that later steps can drop
-- them by name.
alter table public.document drop constraint document_check1;
alter table public.document add constraint document_entry_count_of_source check (
  case when type = 'specification' then source_entry_count is null or piece_kind = 'dpgf'
  else source_entry_count is not null end
);
alter table public.document rename constraint document_check4 to document_piece_iff_specification;
alter table public.document rename constraint document_check5 to document_phase_of_type;

-- 4. The first baseline row: effective from the date the importer gave (import_specification sets
-- it for its transaction only), else from the day of recording. Never from imported_at, which a
-- direct insert could backdate.
create or replace function public.document_enters_baseline() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.baseline_entry (project_id, document_id, in_baseline, effective_on)
  values (new.project_id, new.id, true,
    coalesce(nullif(current_setting('axiomrivet.effective_on', true), '')::date,
      (now() at time zone 'UTC')::date));
  return null;
end;
$$;

-- 5. Import of any piece: fragments with their location, work packages linked in the same
-- transaction (a piece is never common by accident between import and link), and the DPGF
-- reconciliation. Change orders come with R35, through their status rows.
drop function public.import_specification(uuid, text, text, text, jsonb, public.piece_kind, text);
create function public.import_specification(
  p_project_id uuid,
  p_file_name text,
  p_sha256 text,
  p_storage_path text,
  p_fragments jsonb,
  p_piece_kind public.piece_kind default 'cctp',
  p_piece_kind_label text default null,
  p_effective_on date default null,
  p_work_package_ids uuid[] default '{}',
  p_source_entry_count integer default null,
  p_skipped_entries jsonb default '[]'
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_document_id uuid;
  v_work_package_id uuid;
begin
  if p_piece_kind = 'change_order' then
    raise exception 'change orders are imported from R35' using errcode = 'invalid_parameter_value';
  end if;
  perform set_config('axiomrivet.effective_on', coalesce(p_effective_on::text, ''), true);
  insert into public.document (project_id, type, file_name, sha256, storage_path, piece_kind,
    piece_kind_label, phase, source_entry_count, skipped_entries)
  values (p_project_id, 'specification', p_file_name, p_sha256, p_storage_path, p_piece_kind,
    p_piece_kind_label, 'contract', p_source_entry_count, coalesce(p_skipped_entries, '[]'))
  returning id into v_document_id;
  perform set_config('axiomrivet.effective_on', '', true);
  insert into public.fragment (project_id, document_id, ordinal, section_path, article, page, text,
    phase, sheet, row_number, cell)
  select p_project_id, v_document_id, f.ordinal, coalesce(f.section_path, '{}'), f.article,
    f.page, f.text, 'contract', f.sheet, f.row_number, f.cell
  from jsonb_to_recordset(p_fragments) as f(ordinal integer, section_path text[], article text,
    page integer, text text, sheet text, row_number integer, cell text);
  -- The link function checks the role and, by its composite keys, the project of each package.
  foreach v_work_package_id in array coalesce(p_work_package_ids, '{}') loop
    perform public.link_document_work_package(v_document_id, v_work_package_id);
  end loop;
  return v_document_id;
end;
$$;

-- 6. Candidate fragments carry their piece kind and their location (the prompt gives both).
drop function public.search_fragments(uuid, text, text[], integer);
create function public.search_fragments(
  p_project_id uuid,
  p_query text,
  p_articles text[] default '{}',
  p_limit integer default 8
) returns table (
  id uuid, section_path text[], article text, page integer, text text, rank real, quoted boolean,
  piece_kind public.piece_kind, sheet text, row_number integer
)
language sql stable security invoker set search_path = '' as $$
  with terms as (
    select string_agg(quote_literal(lexeme), ' | ') as query
    from unnest(to_tsvector('french'::regconfig, left(p_query, 5000))) as t
  ),
  ranked as (
    select f.id, f.section_path, f.article, f.page, f.text,
      ts_rank_cd(f.search, to_tsquery('french'::regconfig, terms.query)) as rank,
      false as quoted, f.document_id, f.ordinal
    from public.fragment f, terms
    where f.project_id = p_project_id
      and terms.query is not null
      and f.search @@ to_tsquery('french'::regconfig, terms.query)
    order by rank desc, f.document_id, f.ordinal
    limit least(greatest(p_limit, 1), 20)
  ),
  quoted as (
    select f.id, f.section_path, f.article, f.page, f.text, 1::real as rank, true as quoted,
      f.document_id, f.ordinal
    from public.fragment f
    where f.project_id = p_project_id
      and exists (
        select 1 from unnest(p_articles) as a(number)
        where f.article = a.number or starts_with(f.article, a.number || '.')
      )
    order by f.document_id, f.ordinal
    limit 20
  )
  select distinct on (u.id) u.id, u.section_path, u.article, u.page, u.text, u.rank, u.quoted,
    d.piece_kind, f.sheet, f.row_number
  from (select * from quoted union all select * from ranked) as u
  join public.fragment f on f.id = u.id
  join public.document d on d.id = u.document_id
  order by u.id, u.quoted desc;
$$;

revoke execute on function public.import_specification, public.search_fragments from public, anon;
grant execute on function public.import_specification, public.search_fragments to authenticated;
