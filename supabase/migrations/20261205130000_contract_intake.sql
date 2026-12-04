-- R8, bulk intake: the contract pieces are dropped at once (files, a folder or a .zip), each file
-- gets a proposal (kind, work packages, index, date), and a person confirms on one screen. Nothing
-- enters the baseline before that: a staged file is a row here and its bytes in storage, never a
-- document.
--
-- Staged rows are insert-only and kept (a model proposal stays auditable and open to feedback);
-- only the bytes of a file nobody confirmed are removed from storage after 48 hours, by the server
-- (src/lib/intake/stage.server.ts), through intake_expired_objects below. Reads no wider than
-- is_member, writes through stage_intake with the roles that decide on the baseline.

create type public.intake_origin as enum ('rule', 'model');

-- 1. One row per file of a drop, in the order of the drop. A batch is one drop.
create table public.intake_file (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  batch_id uuid not null,
  ordinal integer not null check (ordinal >= 0),
  -- Where the file was in the drop: its folder path, or "<archive>.zip/<path in the archive>".
  path text not null check (char_length(path) between 1 and 1000),
  file_name text not null check (char_length(btrim(file_name)) between 1 and 255),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  byte_size bigint not null check (byte_size >= 0),
  -- Why the file could not be read (an import error code), or null.
  read_error text check (read_error ~ '^[a-zA-Z]{1,40}$'),
  -- The proposal. A null kind is an unclassified file, listed and counted like the others.
  kind public.piece_kind check (kind <> 'change_order'),
  kind_label text check (char_length(btrim(kind_label)) between 1 and 200),
  work_package_ids uuid[] not null default '{}' check (cardinality(work_package_ids) <= 50),
  piece_index text check (piece_index ~ '^[A-Z0-9]{1,3}$'),
  dated_on date,
  -- Where the kind came from; a model proposal names its model and prompt version.
  origin public.intake_origin,
  model text check (char_length(model) between 1 and 200),
  prompt_version text check (prompt_version ~ '^[a-z]+-[0-9]{1,6}$'),
  -- First rows of each sheet of a workbook, for the header row and columns of a DPGF.
  sheets jsonb check (jsonb_typeof(sheets) = 'array' and octet_length(sheets::text) <= 200000),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  check ((kind is null) = (origin is null)),
  check ((kind = 'other') = (kind_label is not null)),
  check ((origin is not distinct from 'model') = (prompt_version is not null)),
  check ((model is null) = (prompt_version is null)),
  unique (batch_id, ordinal),
  unique (id, project_id)
);
create index intake_file_project_idx on public.intake_file (project_id, seq desc);
create index intake_file_sha_idx on public.intake_file (project_id, sha256);

create trigger intake_file_refuse_update before update on public.intake_file
for each row execute function public.refuse_update();
create trigger intake_file_refuse_delete before delete on public.intake_file
for each row execute function public.refuse_delete();
create trigger intake_file_refuse_truncate before truncate on public.intake_file
for each statement execute function public.refuse_truncate();

revoke all on public.intake_file from anon, authenticated;
grant select on public.intake_file to authenticated;
alter table public.intake_file enable row level security;
create policy intake_file_select on public.intake_file for select to authenticated
  using (public.is_member(project_id));

/** Stages one drop: p_files is the array of rows, in order. Work packages are of the project. */
create function public.stage_intake(p_project_id uuid, p_batch_id uuid, p_files jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_role(p_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  if jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files) = 0
    or jsonb_array_length(p_files) > 300 then
    raise exception 'a drop stages 1 to 300 files' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.intake_file i where i.batch_id = p_batch_id) then
    raise exception 'this drop is already staged' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.intake_file (project_id, batch_id, ordinal, path, file_name, sha256,
    byte_size, read_error, kind, kind_label, work_package_ids, piece_index, dated_on, origin,
    model, prompt_version, sheets)
  select p_project_id, p_batch_id, f.ordinal, f.path, f.file_name, f.sha256, f.byte_size,
    f.read_error, f.kind, f.kind_label, coalesce(f.work_package_ids, '{}'), f.piece_index,
    f.dated_on, f.origin, f.model, f.prompt_version, f.sheets
  from jsonb_to_recordset(p_files) as f(ordinal integer, path text, file_name text, sha256 text,
    byte_size bigint, read_error text, kind public.piece_kind, kind_label text,
    work_package_ids uuid[], piece_index text, dated_on date, origin public.intake_origin,
    model text, prompt_version text, sheets jsonb);
  if exists (
    select 1 from public.intake_file i cross join unnest(i.work_package_ids) w (id)
    where i.batch_id = p_batch_id and not exists (
      select 1 from public.work_package p where p.id = w.id and p.project_id = p_project_id
    )
  ) then
    raise exception 'a proposed work package is not of this project'
      using errcode = 'foreign_key_violation';
  end if;
end;
$$;

/**
 * Storage objects of staged files that nobody confirmed for p_older_than: no document of the
 * project has their content and no newer drop staged it again. The server's service role removes
 * them through the Storage API (a direct delete from storage.objects is refused).
 */
create function public.intake_expired_objects(p_older_than interval default '48 hours')
returns setof text
language sql stable security invoker set search_path = '' as $$
  select distinct o.name
  from public.intake_file i
  join storage.objects o
    on o.bucket_id = 'documents' and o.name = i.project_id::text || '/' || i.sha256
  where i.created_at < now() - p_older_than
    and not exists (
      select 1 from public.document d
      where d.project_id = i.project_id and (d.sha256 = i.sha256 or d.storage_path = o.name)
    )
    and not exists (
      select 1 from public.intake_file y
      where y.project_id = i.project_id and y.sha256 = i.sha256
        and y.created_at >= now() - p_older_than
    );
$$;

revoke execute on function public.stage_intake, public.intake_expired_objects
  from public, anon, authenticated;
grant execute on function public.stage_intake to authenticated;
grant execute on function public.intake_expired_objects to service_role;

-- 2. Two indices of one piece: the latest enters the baseline, the earlier one is imported too
-- but its first baseline row is out of the baseline and names the document that supersedes it.
-- Still one inserted row per decision: a person can bring it back with record_baseline_entry.
alter table public.baseline_entry
  add column superseded_by_document_id uuid,
  add constraint baseline_entry_superseded_by_fkey foreign key (superseded_by_document_id,
    project_id) references public.document (id, project_id),
  add constraint baseline_entry_superseded_out check (
    superseded_by_document_id is null
    or (not in_baseline and superseded_by_document_id <> document_id)
  );

create or replace function public.document_enters_baseline() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_superseded_by uuid := nullif(current_setting('axiomrivet.superseded_by', true), '')::uuid;
begin
  insert into public.baseline_entry (project_id, document_id, in_baseline, effective_on,
    superseded_by_document_id)
  values (new.project_id, new.id, v_superseded_by is null,
    case when v_superseded_by is null then
      coalesce(nullif(current_setting('axiomrivet.effective_on', true), '')::date,
        (now() at time zone 'UTC')::date)
    end,
    v_superseded_by);
  return null;
end;
$$;

drop function public.import_specification(uuid, text, text, text, jsonb, public.piece_kind, text,
  date, uuid[], integer, jsonb);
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
  p_skipped_entries jsonb default '[]',
  p_superseded_by uuid default null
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
  perform set_config('axiomrivet.superseded_by', coalesce(p_superseded_by::text, ''), true);
  insert into public.document (project_id, type, file_name, sha256, storage_path, piece_kind,
    piece_kind_label, phase, source_entry_count, skipped_entries)
  values (p_project_id, 'specification', p_file_name, p_sha256, p_storage_path, p_piece_kind,
    p_piece_kind_label, 'contract', p_source_entry_count, coalesce(p_skipped_entries, '[]'))
  returning id into v_document_id;
  perform set_config('axiomrivet.effective_on', '', true);
  perform set_config('axiomrivet.superseded_by', '', true);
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
revoke execute on function public.import_specification from public, anon;
grant execute on function public.import_specification to authenticated;

-- 3. The model proposes a kind only for a file the rules leave open (src/lib/intake/prompt.ts
-- "classify-1"): a new feature, not validated until a person's recorded review. Its results take
-- feedback and enter the sampled audit (next migration, once the enum value is committed).
insert into public.validation_subject (kind, key, version, enabled, rule) values
  ('feature', 'piece_classification', 1, true, null);
alter type public.result_kind add value 'intake_file';
