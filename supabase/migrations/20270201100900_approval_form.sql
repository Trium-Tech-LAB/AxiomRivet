-- R101 (docs/ROADMAP.md, "Daily exchanges"): the equipment approval request form, prefilled.
--
-- A person maps the project manager's form once: the sheet, the cells that take the designation,
-- the make and model and our reference of the datasheet, and the columns of the line area (the
-- contract article, the required and the proposed characteristic, the difference) between a first
-- and a last row. The blank form is not stored: the person gives it at each export, as the
-- question sheet of R94. No field of the mapping takes a verdict, so a verdict cell of the form is
-- never written; the last row bounds the line area, so no line spills into the cells below it.
--
-- From the latest comparison of a datasheet (R22), the server proposes the lines; a person
-- validates (with their own text), edits or drops each one (invariant 3). Only validated lines are
-- written, and what is written is the person's text, checked for verdict words by the server.
-- A decision bears on one row of one comparison: a new comparison makes the earlier decisions
-- inert, and a row whose requirement was decided again since is refused (stale), as the screen
-- shows it. Insert-only throughout; the latest row is the one in force.
--
-- Readers: our accounts only. An external design office reads nothing of it, as of the
-- comparison it bears on; a limited account reads the requests of the documents it reads and the
-- lines of the rows it reads.
--
-- Errors: AR226 a row that is no line of the form (no requirement, or not of the latest
-- comparison of its datasheet); AR227 a row whose requirement was decided again since.

create type public.approval_line_status as enum ('validated', 'dropped');

/** A cell reference such as "C3". */
create function public.approval_cell_valid(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p) = 'object'
    and coalesce(p ->> 'cell', '') ~ '^[A-Z]{1,3}[1-9][0-9]{0,6}$'
    and (select count(*) from jsonb_object_keys(p)) = 1;
$$;

/**
 * The mapping of a form: the header cells (designation, makeModel, reference; each optional), the
 * line columns (article, required, proposed and difference, each with the
 * header text it had on the row above the first line), and the rows of the line area. No header
 * cell lies inside the line area, and no column or cell is mapped twice.
 */
create function public.approval_form_valid(
  p_header_cells jsonb, p_columns jsonb, p_first_row integer, p_last_row integer
) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_header_cells) = 'object'
    and jsonb_typeof(p_columns) = 'object'
    and p_first_row between 2 and 1000000
    and p_last_row between p_first_row and p_first_row + 999
    and p_columns ? 'article' and p_columns ? 'required' and p_columns ? 'proposed'
    and p_columns ? 'difference'
    and not exists (
      select 1 from jsonb_each(p_columns) e
      where e.key not in ('article', 'required', 'proposed', 'difference')
        or jsonb_typeof(e.value) <> 'object'
        or coalesce(e.value ->> 'column', '') !~ '^[A-Z]{1,3}$'
        or char_length(btrim(coalesce(e.value ->> 'header', ''))) not between 1 and 200
        or (select count(*) from jsonb_object_keys(e.value)) <> 2
    )
    and (select count(distinct e.value ->> 'column') = count(*) from jsonb_each(p_columns) e)
    and not exists (
      select 1 from jsonb_each(p_header_cells) h
      where h.key not in ('designation', 'makeModel', 'reference')
        or not public.approval_cell_valid(h.value)
    )
    and (select count(distinct h.value ->> 'cell') = count(*) from jsonb_each(p_header_cells) h)
    -- No header cell inside the line area (nor on its header row, which the export checks).
    and not exists (
      select 1 from jsonb_each(p_header_cells) h, jsonb_each(p_columns) c
      where substring(h.value ->> 'cell' from '^[A-Z]+') = c.value ->> 'column'
        and substring(h.value ->> 'cell' from '[0-9]+$')::integer
          between p_first_row - 1 and p_last_row
    );
$$;

/** Text a person wrote into a line: normalized, bounded, no control character but line breaks. */
create function public.approval_text_valid(p text) returns boolean
language sql immutable set search_path = '' as $$
  select p is nfc normalized and p ~ '[^[:space:]]' and char_length(p) <= 4000
    and p !~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]';
$$;

-- 1. Tables ---------------------------------------------------------------------------------------

create table public.approval_form_template (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  sheet text not null check (public.clean_label(sheet, 31)),
  header_cells jsonb not null,
  columns jsonb not null,
  first_row integer not null,
  last_row integer not null,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  check (public.approval_form_valid(header_cells, columns, first_row, last_row))
);
create index approval_form_template_project_idx
  on public.approval_form_template (project_id, seq desc);

-- What the person gives for one datasheet index: the designation (proposed from the register
-- entry's title on screen) and the make and model.
create table public.approval_form_request (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  designation text not null check (public.clean_label(designation, 500)),
  make_model text check (public.clean_label(make_model, 500)),
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade
);
create index approval_form_request_document_idx
  on public.approval_form_request (document_id, seq desc);

create table public.approval_form_line (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  datasheet_row_id uuid not null references public.datasheet_row (id) on delete cascade,
  status public.approval_line_status not null,
  article text check (public.approval_text_valid(article)),
  required text check (public.approval_text_valid(required)),
  proposed text check (public.approval_text_valid(proposed)),
  difference text check (public.approval_text_valid(difference)),
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  check (case status
    when 'dropped' then article is null and required is null and proposed is null
      and difference is null
    else article is not null and required is not null end)
);
create index approval_form_line_row_idx on public.approval_form_line (datasheet_row_id, seq desc);
create index approval_form_line_document_idx on public.approval_form_line (document_id);

do $$
declare
  t text;
begin
  foreach t in array array['approval_form_template', 'approval_form_request',
      'approval_form_line'] loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy second_factor on public.%I as restrictive for all to authenticated '
      'using ((select public.require_aal2())) with check ((select public.require_aal2()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%I from service_role', t);
    execute format('revoke all on sequence public.%I from anon, authenticated', t || '_seq_seq');
  end loop;
end;
$$;

-- 2. Readers --------------------------------------------------------------------------------------

-- The mapping is a setting of the project: our members (member_projects() is ours only).
create policy approval_form_template_select on public.approval_form_template for select
  to authenticated using (project_id in (select public.member_projects()));
-- A limited account reads the requests of the documents it reads.
create policy approval_form_request_select on public.approval_form_request for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())));
-- The lines of the rows the reader reads (R22's policies: ours only, within its packages).
create policy approval_form_line_select on public.approval_form_line for select
  to authenticated using (datasheet_row_id in (select x.id from public.datasheet_row x));

-- 3. Writes ---------------------------------------------------------------------------------------

/** Ours only: an external party, or no member at all, records nothing of a form. */
create function public.require_approval_form_actor(p_project_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(public.access_level(p_project_id)::text, '') not in ('full', 'limited') then
    raise exception 'one of our accounts fills the approval form'
      using errcode = 'insufficient_privilege';
  end if;
end;
$$;

/** A project setting: the roles that map the reply sheet (R7) map the form. */
create function public.save_approval_form_template(
  p_project_id uuid, p_sheet text, p_header_cells jsonb, p_columns jsonb,
  p_first_row integer, p_last_row integer
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_role(p_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_approval_form_actor(p_project_id);
  if not public.approval_form_valid(p_header_cells, p_columns, p_first_row, p_last_row) then
    raise exception 'the mapping of the form is not valid' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.approval_form_template (project_id, sheet, header_cells, columns, first_row,
    last_row)
  values (p_project_id, p_sheet, p_header_cells, p_columns, p_first_row, p_last_row)
  returning id into v_id;
  return v_id;
end;
$$;

/** The datasheet document of a register entry of kind datasheet, checked for the caller. */
create function public.require_approval_datasheet(p_document_id uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_entry public.register_entry;
begin
  select e.* into v_entry from public.document d
  join public.register_entry e on e.id = d.register_entry_id
  where d.id = p_document_id;
  if v_entry.id is null or v_entry.kind <> 'datasheet' then
    raise exception 'only a datasheet of the register has an approval form'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.require_scope_of('document', p_document_id);
  perform public.require_scope_of('register_entry', v_entry.id);
  perform public.require_approval_form_actor(v_entry.project_id);
  -- The roles that compare datasheets (R22).
  perform public.require_role(v_entry.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  return v_entry.project_id;
end;
$$;

create function public.save_approval_form_request(
  p_document_id uuid, p_designation text, p_make_model text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project := public.require_approval_datasheet(p_document_id);
  insert into public.approval_form_request (project_id, document_id, designation, make_model)
  values (v_project, p_document_id, normalize(btrim(p_designation), nfc),
    nullif(normalize(btrim(coalesce(p_make_model, '')), nfc), ''))
  returning id into v_id;
  return v_id;
end;
$$;

/** The latest comparison of a datasheet document, as its screen reads it (model errors too). */
create function public.latest_datasheet_comparison(p_document_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select c.id from public.datasheet_comparison c
  where c.document_id = p_document_id
  order by c.seq desc limit 1;
$$;

/**
 * A person's decision on one proposed line: validated with that person's text, or dropped. The
 * row is a pair or a requirement without characteristic of the latest comparison of its
 * datasheet, within the caller's scope, and its requirement version is still the validated one.
 */
create function public.decide_approval_form_line(
  p_row_id uuid, p_status public.approval_line_status, p_article text, p_required text,
  p_proposed text, p_difference text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.datasheet_row;
  v_document uuid;
  v_id uuid;
  v_text text[];
begin
  perform public.require_aal2();
  perform public.require_scope_of('datasheet_row', p_row_id);
  select x.* into v_row from public.datasheet_row x where x.id = p_row_id;
  select c.document_id into v_document from public.datasheet_comparison c
  where c.id = v_row.comparison_id;
  perform public.require_approval_datasheet(v_document);
  if v_row.kind = 'no_requirement'
     or v_row.comparison_id is distinct from public.latest_datasheet_comparison(v_document) then
    raise exception 'row % is no line of the approval form', p_row_id using errcode = 'AR226';
  end if;
  if v_row.requirement_version_id
     is distinct from public.validated_requirement_version(v_row.requirement_id) then
    raise exception 'the requirement of row % was decided again since', p_row_id
      using errcode = 'AR227';
  end if;
  v_text := array[p_article, p_required, p_proposed, p_difference];
  if p_status = 'dropped' then
    v_text := array[null, null, null, null]::text[];
  else
    v_text := array(
      select case when t ~ '[^[:space:]]' then normalize(btrim(t, E' \t\r\n'), nfc) end
      from unnest(v_text) with ordinality u(t, i)
      order by i);
  end if;
  perform pg_advisory_xact_lock(726101, hashtext(p_row_id::text));
  insert into public.approval_form_line (project_id, document_id, datasheet_row_id, status,
    article, required, proposed, difference)
  values (v_row.project_id, v_document, p_row_id, p_status, v_text[1], v_text[2], v_text[3],
    v_text[4])
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * The lines in force of a datasheet document, in the order of its comparison: the latest decision
 * on each row of the latest comparison, when it validates. Read as the caller (its policies).
 */
create function public.approval_form_lines_in_force(p_document_id uuid)
returns table (datasheet_row_id uuid, ordinal integer, article text, required text,
  proposed text, difference text)
language sql stable security invoker set search_path = '' as $$
  select l.datasheet_row_id, x.ordinal, l.article, l.required, l.proposed, l.difference
  from public.datasheet_row x
  cross join lateral (
    select a.* from public.approval_form_line a
    where a.datasheet_row_id = x.id
    order by a.seq desc limit 1
  ) l
  where x.comparison_id = (
      select c.id from public.datasheet_comparison c
      where c.document_id = p_document_id
      order by c.seq desc limit 1)
    and l.status = 'validated'
  order by x.ordinal;
$$;

/**
 * How many lines in force of a document the caller cannot read (a requirement outside its work
 * packages): an export by a limited account is refused rather than silently short of them.
 */
create function public.approval_form_lines_unread(p_document_id uuid) returns integer
language plpgsql stable security definer set search_path = '' as $$
declare
  v_count integer;
begin
  perform public.require_aal2();
  perform public.require_scope_of('document', p_document_id);
  perform public.require_approval_form_actor(
    (select d.project_id from public.document d where d.id = p_document_id));
  select count(*)::integer into v_count
  from public.datasheet_row x
  join public.requirement r on r.id = x.requirement_id
  cross join lateral (
    select a.status from public.approval_form_line a
    where a.datasheet_row_id = x.id
    order by a.seq desc limit 1
  ) l
  where x.comparison_id = public.latest_datasheet_comparison(p_document_id)
    and l.status = 'validated'
    and not public.in_scope(r.project_id, r.work_package_id);
  return v_count;
end;
$$;

-- 4. Grants ---------------------------------------------------------------------------------------

revoke execute on function public.approval_cell_valid, public.approval_form_valid,
  public.approval_text_valid, public.require_approval_form_actor,
  public.save_approval_form_template, public.require_approval_datasheet,
  public.save_approval_form_request, public.latest_datasheet_comparison,
  public.decide_approval_form_line, public.approval_form_lines_in_force,
  public.approval_form_lines_unread
  from public, anon, authenticated;
-- The table checks call the validators as the writer.
grant execute on function public.approval_cell_valid, public.approval_form_valid,
  public.approval_text_valid to authenticated;
grant execute on function public.save_approval_form_template, public.save_approval_form_request,
  public.decide_approval_form_line, public.approval_form_lines_in_force,
  public.approval_form_lines_unread to authenticated;
