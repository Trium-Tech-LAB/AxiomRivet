-- R104 (docs/ROADMAP.md, "Daily exchanges", maintainer 2026-12-09): the snag list of the
-- handover, imported from the project manager's sheet.
--
-- At the handover the project manager issues a list of snags to clear by a date. A person maps
-- the sheet's columns once per project and imports the sheet: every row below the header row is
-- counted (invariant 5), the rows read become snags and the others are listed with their reason.
-- No model is called. A snag is its own kind of row, never a comment: no assessment, no
-- citation, no requirement points at it.
--
-- A snag is identified in its project by its reference as the sheet writes it, so a list the
-- project manager issues again keeps the states and assignments already recorded: each import
-- is a list (snag_list) and each of its rows a line (snag_line) of a snag. The snags of the
-- project's latest list are the current ones; a snag absent from it is listed apart.
--
-- Its states are inserted rows written by a person (no row: open): `cleared` as we state it,
-- `accepted` or `refused` as the project manager answered, `reopened`. Each has the date the
-- person states. Its work package, assignee and due date are set by a person, each assignment
-- row stating all three. The work package and the due date in force are those of the latest
-- assignment, unless a list imported after it gives another than the list the assignment was
-- made on (the project manager moved the date or the package since): then that list's. The
-- assignee is the latest assignment's.
-- The states are written back into the stored sheet through the list's own mapping, every
-- other cell untouched (src/lib/snags/writeback.server.ts).
--
-- Readers: our accounts, of any role, with full access, or limited and the snag's work package
-- one of their own; a snag of no package, and a list's file and unread rows (which show the
-- sheet's text), with full access only. Writers of states and assignments: our accounts with a
-- role that deals with the project's documents (administrator, change manager, producer,
-- checker, approver) who read the snag. Mapping, import and write back: full access, as an
-- administrator or a change manager. A design office reads nothing of these rows.
--
-- Error codes: 42501 refusal; 22023 an invalid value; AR229 a state that does not follow the
-- current one; AR230 counts that do not add up; AR231 an assignee who may not hold the snag.

-- 1. Types and tables -----------------------------------------------------------------------------

create type public.snag_status as enum ('cleared', 'accepted', 'refused', 'reopened');

/** The mapped columns: reference and description required, the others optional, none twice. */
create function public.snag_sheet_columns_valid(p_columns jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_columns) = 'object'
    and p_columns ? 'reference' and p_columns ? 'description'
    and not exists (
      select 1 from jsonb_object_keys(p_columns) k
      where k not in ('reference', 'description', 'location', 'workPackage', 'due', 'status',
        'statusDate'))
    and not exists (
      select 1 from jsonb_each(p_columns) e
      where jsonb_typeof(e.value) <> 'object'
        or coalesce(e.value ->> 'column', '') !~ '^[A-Z]{1,3}$'
        or char_length(btrim(coalesce(e.value ->> 'header', ''))) not between 1 and 200)
    and (select count(distinct e.value ->> 'column') = count(*) from jsonb_each(p_columns) e);
$$;

create table public.snag_sheet_mapping (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  sheet_name text not null check (char_length(sheet_name) between 1 and 200),
  header_row integer not null check (header_row between 1 and 1000),
  columns jsonb not null check (public.snag_sheet_columns_valid(columns)),
  actor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (id, project_id)
);
create index snag_sheet_mapping_project_idx on public.snag_sheet_mapping (project_id, seq desc);

create table public.snag_list (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  mapping_id uuid not null,
  file_name text not null check (char_length(file_name) between 1 and 255),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  storage_path text not null,
  -- Every row below the header row with a cell that is not blank, on the mapped sheet.
  source_rows integer not null check (source_rows >= 0),
  read_rows integer not null check (read_rows >= 0),
  -- The rows not read: [{row, reason}], reason among the import's own words.
  unread jsonb not null check (jsonb_typeof(unread) = 'array'),
  actor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (id, project_id),
  foreign key (mapping_id, project_id) references public.snag_sheet_mapping (id, project_id),
  check (storage_path = project_id::text || '/' || sha256),
  check (source_rows = read_rows + jsonb_array_length(unread))
);
create index snag_list_project_idx on public.snag_list (project_id, seq desc);

create table public.snag (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  -- The reference as the project manager's sheet writes it, trimmed: the snag's identity.
  reference text not null check (char_length(reference) between 1 and 200
    and reference = btrim(reference)),
  actor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (id, project_id),
  unique (project_id, reference)
);

create table public.snag_line (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  list_id uuid not null,
  snag_id uuid not null,
  row_number integer not null check (row_number >= 1),
  description text not null check (char_length(btrim(description)) between 1 and 4000),
  location text check (location is null or char_length(location) <= 1000),
  -- The work package as written, and the package whose code it is (exact, case ignored).
  work_package_text text check (work_package_text is null or char_length(work_package_text) <= 200),
  work_package_id uuid,
  -- The due date as written, and as read (null when it does not read as a date).
  due_text text check (due_text is null or char_length(due_text) <= 100),
  due_on date,
  actor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (list_id, row_number),
  unique (list_id, snag_id),
  foreign key (list_id, project_id) references public.snag_list (id, project_id) on delete cascade,
  foreign key (snag_id, project_id) references public.snag (id, project_id) on delete cascade,
  foreign key (work_package_id, project_id) references public.work_package (id, project_id)
);
create index snag_line_snag_idx on public.snag_line (snag_id, seq desc);
create index snag_line_project_idx on public.snag_line (project_id);

create table public.snag_assignment (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  snag_id uuid not null,
  -- All three as in force from this row on: null means none.
  work_package_id uuid,
  assignee_id uuid references auth.users (id) on delete set null,
  due_on date,
  actor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (snag_id, project_id) references public.snag (id, project_id) on delete cascade,
  foreign key (work_package_id, project_id) references public.work_package (id, project_id)
);
create index snag_assignment_snag_idx on public.snag_assignment (snag_id, seq desc);
create index snag_assignment_project_idx on public.snag_assignment (project_id);

create table public.snag_state (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  snag_id uuid not null,
  state public.snag_status not null,
  stated_on date not null,
  note text check (note is null or char_length(btrim(note)) between 1 and 2000),
  actor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (snag_id, project_id) references public.snag (id, project_id) on delete cascade
);
create index snag_state_snag_idx on public.snag_state (snag_id, seq desc);
create index snag_state_project_idx on public.snag_state (project_id);

do $$
declare
  t text;
begin
  foreach t in array array['snag_sheet_mapping', 'snag_list', 'snag', 'snag_line',
    'snag_assignment', 'snag_state'] loop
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
    execute format('revoke usage, select, update on sequence public.%I_seq_seq from anon, '
      'authenticated, service_role', t);
  end loop;
end;
$$;

-- 2. Who -----------------------------------------------------------------------------------------

/** One of our accounts in the project (full or limited access), any role. */
create function public.snag_reader(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce(public.access_level(p_project_id) in ('full', 'limited'), false);
$$;

/** Records states and assignments: one of our accounts with a role that deals with documents. */
create function public.snag_actor(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select public.snag_reader(p_project_id)
    and public.has_role(p_project_id, array['administrator', 'change_manager', 'producer',
      'checker', 'approver']::public.project_role[]);
$$;

/** Maps, imports and writes back the sheet: full access, administrator or change manager. */
create function public.snag_importer(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce(public.access_level(p_project_id) = 'full', false)
    and public.has_role(p_project_id,
      array['administrator', 'change_manager']::public.project_role[]);
$$;

/**
 * A value in force for a snag: its latest line's when no assignment exists; else the latest
 * assignment's (null there means none), unless the latest line, imported after it, gives a value
 * other than the line in force when the assignment was made (the project manager changed it).
 */
create function public.snag_value_in_force(
  p_assigned boolean, p_assigned_at timestamptz, p_assigned_value anyelement,
  p_line_at timestamptz, p_line_value anyelement, p_line_then anyelement
) returns anyelement
language sql immutable set search_path = '' as $$
  select case
    when not p_assigned then p_line_value
    when p_line_value is not null and p_line_at > p_assigned_at
      and p_line_value is distinct from p_line_then then p_line_value
    else p_assigned_value
  end;
$$;

/** The work package in force for a snag (snag_value_in_force). */
create function public.snag_package(p_snag_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select public.snag_value_in_force(a.id is not null, a.created_at, a.work_package_id,
    l.created_at, l.work_package_id, b.work_package_id)
  from public.snag s
  left join lateral (
    select x.id, x.created_at, x.work_package_id from public.snag_assignment x
    where x.snag_id = s.id order by x.seq desc limit 1
  ) a on true
  left join lateral (
    select y.created_at, y.work_package_id from public.snag_line y
    where y.snag_id = s.id order by y.seq desc limit 1
  ) l on true
  left join lateral (
    select y.work_package_id from public.snag_line y
    where y.snag_id = s.id and y.created_at <= a.created_at order by y.seq desc limit 1
  ) b on true
  where s.id = p_snag_id;
$$;

/** Whether the caller reads a snag: full access, or limited and its package one of its own. */
create function public.snag_readable(p_snag_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select public.snag_reader(s.project_id)
      and (public.access_level(s.project_id) = 'full'
        or coalesce(public.snag_package(s.id) = any (public.my_work_packages(s.project_id)),
          false))
    from public.snag s where s.id = p_snag_id
  ), false);
$$;

create policy snag_sheet_mapping_select on public.snag_sheet_mapping for select to authenticated
  using (project_id in (select public.full_projects()));
create policy snag_list_select on public.snag_list for select to authenticated
  using (project_id in (select public.full_projects()));
-- Full access first, set-based: snag_readable, once per row, only for limited access.
create policy snag_select on public.snag for select to authenticated
  using (project_id in (select public.full_projects()) or public.snag_readable(id));
create policy snag_line_select on public.snag_line for select to authenticated
  using (project_id in (select public.full_projects()) or public.snag_readable(snag_id));
create policy snag_assignment_select on public.snag_assignment for select to authenticated
  using (project_id in (select public.full_projects()) or public.snag_readable(snag_id));
create policy snag_state_select on public.snag_state for select to authenticated
  using (project_id in (select public.full_projects()) or public.snag_readable(snag_id));

-- 3. The mapping and the import -------------------------------------------------------------------

create function public.save_snag_sheet_mapping(
  p_project_id uuid, p_sheet_name text, p_header_row integer, p_columns jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if not public.snag_importer(p_project_id) then
    raise exception 'not allowed to map the snag sheet of project %', p_project_id
      using errcode = 'insufficient_privilege';
  end if;
  if p_columns is null or not public.snag_sheet_columns_valid(p_columns) then
    raise exception 'invalid mapping' using errcode = '22023';
  end if;
  insert into public.snag_sheet_mapping (project_id, sheet_name, header_row, columns)
  values (p_project_id, p_sheet_name, p_header_row, p_columns)
  returning id into v_id;
  return v_id;
end;
$$;

/** Asked before the server stores the sheet's bytes: the caller may import into the project. */
create function public.snag_may_import(p_project_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  return public.snag_importer(p_project_id);
end;
$$;

/**
 * Records an import read by the server: the list, then for each row read its snag (created on
 * its first appearance in the project) and its line. `p_lines` = [{row, reference, description,
 * location, workPackage, due, dueOn}]. The counts must add up, the stored object must exist.
 */
create function public.record_snag_list(
  p_project_id uuid, p_mapping_id uuid, p_file_name text, p_sha256 text, p_source_rows integer,
  p_unread jsonb, p_lines jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_list uuid;
  v_path text := p_project_id::text || '/' || p_sha256;
  v_snag uuid;
  v_reference text;
  l jsonb;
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
  for l in select * from jsonb_array_elements(p_lines) loop
    v_reference := btrim(l ->> 'reference');
    select s.id into v_snag from public.snag s
    where s.project_id = p_project_id and s.reference = v_reference;
    if v_snag is null then
      insert into public.snag (project_id, reference) values (p_project_id, v_reference)
      returning id into v_snag;
    end if;
    insert into public.snag_line (project_id, list_id, snag_id, row_number, description,
      location, work_package_text, work_package_id, due_text, due_on)
    values (p_project_id, v_list, v_snag, (l ->> 'row')::integer, l ->> 'description',
      nullif(btrim(coalesce(l ->> 'location', '')), ''),
      nullif(btrim(coalesce(l ->> 'workPackage', '')), ''),
      (select w.id from public.work_package w
        where w.project_id = p_project_id
          and lower(w.code) = lower(btrim(l ->> 'workPackage'))
        order by w.code limit 1),
      nullif(btrim(coalesce(l ->> 'due', '')), ''),
      (l ->> 'dueOn')::date);
    v_snag := null;
  end loop;
  return v_list;
end;
$$;

-- 4. Assignments and states ----------------------------------------------------------------------

/** Whether an account may hold a snag of this package: active, ours, with a role that acts. */
create function public.snag_assignable(p_project_id uuid, p_user_id uuid, p_work_package_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select public.account_active(p_user_id)
    and exists (
      select 1 from public.project_member r
      where r.project_id = p_project_id and r.user_id = p_user_id
        and r.role in ('administrator', 'change_manager', 'producer', 'checker', 'approver'))
    and (
      exists (select 1 from public.project p where p.id = p_project_id and p.owner_id = p_user_id)
      or exists (
        select 1 from public.party_member m join public.party y on y.id = m.party_id
        where m.project_id = p_project_id and m.user_id = p_user_id and m.revoked_at is null
          and y.kind = 'internal'
          and ((m.scope_all and not public.domain_limited(p_project_id, p_user_id))
            or (p_work_package_id is not null
              and p_work_package_id = any (public.member_packages(p_project_id, p_user_id))))));
$$;

create function public.assign_snag(
  p_snag_id uuid, p_work_package_id uuid default null, p_assignee_id uuid default null,
  p_due_on date default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select s.project_id into v_project from public.snag s where s.id = p_snag_id;
  if v_project is null or not public.snag_readable(p_snag_id)
     or not public.snag_actor(v_project) then
    raise exception 'snag % not found', p_snag_id using errcode = 'insufficient_privilege';
  end if;
  -- A limited account moves a snag only between its own packages.
  if public.access_level(v_project) <> 'full' and (p_work_package_id is null
     or not (p_work_package_id = any (public.my_work_packages(v_project)))) then
    raise exception 'work package outside the caller''s scope' using errcode = 'insufficient_privilege';
  end if;
  if p_assignee_id is not null
     and not public.snag_assignable(v_project, p_assignee_id, p_work_package_id) then
    raise exception 'this account may not hold the snag' using errcode = 'AR231';
  end if;
  insert into public.snag_assignment (project_id, snag_id, work_package_id, assignee_id, due_on)
  values (v_project, p_snag_id, p_work_package_id, p_assignee_id, p_due_on)
  returning id into v_id;
  return v_id;
end;
$$;

/** The current state of a snag (null: open) and the date it was stated. */
create function public.snag_status_of(p_snag_id uuid)
returns table (state public.snag_status, stated_on date)
language sql stable security definer set search_path = '' as $$
  select x.state, x.stated_on from public.snag_state x
  where x.snag_id = p_snag_id order by x.seq desc limit 1;
$$;

create function public.record_snag_state(
  p_snag_id uuid, p_state public.snag_status, p_stated_on date, p_note text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_current public.snag_status;
  v_from text;
  v_last date;
  v_id uuid;
begin
  perform public.require_aal2();
  select s.project_id into v_project from public.snag s where s.id = p_snag_id;
  if v_project is null or not public.snag_readable(p_snag_id)
     or not public.snag_actor(v_project) then
    raise exception 'snag % not found', p_snag_id using errcode = 'insufficient_privilege';
  end if;
  -- Serialises two states written at once on the same snag.
  perform 1 from public.snag s where s.id = p_snag_id for no key update;
  select c.state, c.stated_on into v_current, v_last from public.snag_status_of(p_snag_id) c;
  -- No row: open. Compared as text, so that no NULL can let a state through.
  v_from := coalesce(v_current::text, 'open');
  if p_state is null or not (
    (v_from in ('open', 'reopened') and p_state = 'cleared')
    or (v_from = 'cleared' and p_state in ('accepted', 'refused', 'reopened'))
    or (v_from = 'refused' and p_state = 'cleared')
    or (v_from = 'accepted' and p_state = 'reopened')
  ) then
    raise exception 'state % does not follow %', p_state, v_from using errcode = 'AR229';
  end if;
  if p_stated_on is null or p_stated_on > (now() at time zone 'Europe/Paris')::date
     or (v_last is not null and p_stated_on < v_last) then
    raise exception 'invalid date' using errcode = '22023';
  end if;
  insert into public.snag_state (project_id, snag_id, state, stated_on, note)
  values (v_project, p_snag_id, p_state, p_stated_on, nullif(btrim(coalesce(p_note, '')), ''))
  returning id into v_id;
  return v_id;
end;
$$;

-- 5. What the screens and the steering view read --------------------------------------------------

/**
 * Every snag of the project the caller reads, with what is in force: its line in the latest list
 * that holds it, whether the project's latest list holds it, its package, assignee and due date,
 * its state. The steering view counts these rows and the list shows them: figures equal lists.
 */
create function public.snag_rows(p_project_id uuid)
returns table (snag_id uuid, reference text, description text, location text,
  work_package_text text, imported_due_text text, imported_due_on date, list_id uuid,
  row_number integer, in_latest_list boolean, work_package_id uuid, assignee_id uuid,
  due_on date, state text, stated_on date)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  -- The caller's access once, then each snag's package in force in the same pass: the filter is
  -- snag_readable's, without calling it once per snag.
  with me as (
    select public.snag_reader(p_project_id) as reader,
      public.access_level(p_project_id) = 'full' as full_access,
      public.my_work_packages(p_project_id) as packages
  ),
  latest as (
    select l.id from public.snag_list l where l.project_id = p_project_id
    order by l.seq desc limit 1
  ),
  snags_in as (
    select s.id, s.reference, y.description, y.location, y.work_package_text, y.due_text,
      y.due_on as imported_due_on, y.list_id, y.row_number,
      y.list_id = (select id from latest) as in_latest_list,
      public.snag_value_in_force(a.id is not null, a.created_at, a.work_package_id,
        y.created_at, y.work_package_id, b.work_package_id) as work_package_id,
      a.assignee_id,
      public.snag_value_in_force(a.id is not null, a.created_at, a.due_on, y.created_at,
        y.due_on, b.due_on) as due_on,
      coalesce(c.state::text, 'open') as state, c.stated_on
    from public.snag s
    join lateral (
      select z.* from public.snag_line z where z.snag_id = s.id order by z.seq desc limit 1
    ) y on true
    left join lateral (
      select x.id, x.created_at, x.work_package_id, x.assignee_id, x.due_on
      from public.snag_assignment x
      where x.snag_id = s.id order by x.seq desc limit 1
    ) a on true
    -- The line in force when the latest assignment was made.
    left join lateral (
      select z.work_package_id, z.due_on from public.snag_line z
      where z.snag_id = s.id and z.created_at <= a.created_at order by z.seq desc limit 1
    ) b on true
    left join lateral (
      select x.state, x.stated_on from public.snag_state x
      where x.snag_id = s.id order by x.seq desc limit 1
    ) c on true
    where s.project_id = p_project_id and (select reader from me)
  )
  select r.* from snags_in r, me
  where me.reader
    and (me.full_access or coalesce(r.work_package_id = any (me.packages), false))
  order by r.reference;
$$;

/**
 * For a write back of a list, by its importer: the list's stored path and digest, its mapping,
 * and every snag of the list with its state in force. Only a full access importer.
 */
create function public.snag_sheet_writeback(p_list_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_list public.snag_list;
  v_mapping public.snag_sheet_mapping;
begin
  perform public.require_aal2();
  select * into v_list from public.snag_list l where l.id = p_list_id;
  if v_list.id is null or not public.snag_importer(v_list.project_id) then
    raise exception 'list % not found', p_list_id using errcode = 'insufficient_privilege';
  end if;
  select * into v_mapping from public.snag_sheet_mapping m where m.id = v_list.mapping_id;
  return jsonb_build_object(
    'storagePath', v_list.storage_path,
    'sha256', v_list.sha256,
    'fileName', v_list.file_name,
    'sheetName', v_mapping.sheet_name,
    'headerRow', v_mapping.header_row,
    'columns', v_mapping.columns,
    'rows', (select coalesce(jsonb_agg(jsonb_build_object(
        'row', y.row_number, 'state', coalesce(c.state::text, 'open'), 'statedOn', c.stated_on)
        order by y.row_number), '[]')
      from public.snag_line y
      left join lateral public.snag_status_of(y.snag_id) c on true
      where y.list_id = v_list.id));
end;
$$;

-- 6. Stored sheets are neither purged as staged intake nor left out of an archive -----------------

-- An object a snag list names is kept, like one a document or a deposit names (the sheet may
-- also have been dropped once in the contract intake). The function in force gains that clause.
do $$
declare
  v_old text := pg_get_functiondef('public.intake_expired_objects(interval)'::regprocedure);
  v_new text;
begin
  v_new := replace(v_old,
    '    and not exists (select 1 from public.index_file f where f.storage_path = o.name)' || chr(10),
    '    and not exists (select 1 from public.index_file f where f.storage_path = o.name)' || chr(10)
      || '    and not exists (select 1 from public.snag_list s where s.storage_path = o.name)'
      || chr(10));
  if v_new = v_old then
    raise exception 'intake_expired_objects: the index_file clause was not found';
  end if;
  execute v_new;
end;
$$;

-- R103: the snag sheets are files of the project's archive, common to the project. The function
-- in force gains that branch.
do $$
declare
  v_old text := pg_get_functiondef('public.project_archive_files(uuid)'::regprocedure);
  v_new text;
begin
  v_new := replace(v_old,
    '    from public.comment c where c.project_id = p_project_id and c.snapshot_path is not null'
      || chr(10),
    '    from public.comment c where c.project_id = p_project_id and c.snapshot_path is not null'
      || chr(10) || '    union all' || chr(10)
      || '    select s.storage_path, s.sha256, ''snag_list'', null' || chr(10)
      || '    from public.snag_list s where s.project_id = p_project_id' || chr(10));
  if v_new = v_old then
    raise exception 'project_archive_files: the snapshot branch was not found';
  end if;
  execute v_new;
end;
$$;

-- 7. Grants ---------------------------------------------------------------------------------------

revoke execute on function public.snag_sheet_columns_valid, public.snag_value_in_force,
  public.snag_reader,
  public.snag_actor, public.snag_importer, public.snag_package, public.snag_readable,
  public.save_snag_sheet_mapping, public.snag_may_import, public.record_snag_list,
  public.snag_assignable, public.assign_snag, public.snag_status_of, public.record_snag_state,
  public.snag_rows, public.snag_sheet_writeback
  from public, anon, authenticated;
grant execute on function public.save_snag_sheet_mapping, public.snag_may_import,
  public.record_snag_list, public.assign_snag, public.record_snag_state, public.snag_rows,
  public.snag_sheet_writeback
  to authenticated;
-- The policies call the predicates with the caller's rights.
-- The policies call snag_readable with the caller's rights; it calls the other predicates with
-- the owner's, so that none of them answers an outsider (snag_package would give a package).
grant execute on function public.snag_readable to authenticated;
