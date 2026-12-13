-- R125 and R126 (docs/ROADMAP.md, "Bulk upload through the screen and the API", 1.12): upload
-- batches. The import screen no longer sends a drop as one request (the reference proxy refuses a
-- body above 64 MB): it declares the drop, sends each file in parts of 8 MiB and closes it, then
-- advances the classification in slices. The API of R127 uses the same object for larger batches.
--
--   - A batch is opened with its manifest: per file a relative path, a size, a SHA-256 and an
--     optional hint (R127). The limits are checked against the declaration before any byte is
--     accepted: a screen drop keeps R8's (300 files, 250 MiB, 50 MiB per file), a batch has the
--     deployment's own (`upload_limit`, by default 3,000 files and 10 GiB, 50 MiB per file).
--   - At opening the database answers which files the project already holds, counted only among
--     the documents the person reads in that project: their bytes are not sent again, the staging
--     reads them from the project's own storage. A file above 50 MiB is not accepted: it is listed.
--   - Parts are stored by the server in the private bucket `uploads` once `upload_part_expected`
--     answered for the person's own session, then recorded. A batch opened again with the same
--     manifest by the same person within its time resumes: only the parts not recorded are sent.
--   - Closing a file: the server assembles its parts, computes the SHA-256 of the bytes and records
--     it; a file whose bytes do not match its declared hash is refused and its parts dropped.
--   - The classification runs in slices of at most 20 files (R8's code), advanced by the caller as
--     the review of R79 is, with no background worker. Each slice inserts the staged rows of R8
--     (`intake_file`, under the batch's id) and marks its files as staged. Nothing enters the
--     contract baseline here: confirmation stays R8's.
--   - A batch stays open 72 hours; then the server removes its bytes and records the purge.
--
-- Every row is inserted, never updated. A batch, its files and its parts are read by the person
-- who opened it only. Writes go through the functions below, under the rights of R8's intake
-- (`require_importer(project, 'contract_piece')`); an API session writes nothing here before R127.
--
-- Error codes: 42501 refusal (one message whatever the cause); AR250 the declaration is over the
-- batch's limits; AR251 the batch is no longer open; AR252 a part that is not expected (number or
-- size) or a file already closed; AR253 a file closed before all its parts were received.

-- 1. The deployment's limits for a batch ---------------------------------------------------------

create type public.upload_kind as enum ('drop', 'batch');
create type public.upload_skip as enum ('known', 'too_large');
create type public.upload_refusal as enum ('hash_mismatch', 'parts_missing');

create table public.upload_limit (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  max_files integer not null check (max_files between 1 and 100000),
  max_bytes bigint not null check (max_bytes between 1 and 1099511627776),
  operator_name text not null check (char_length(btrim(operator_name)) between 1 and 200),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

-- 2. Batches, their files, parts, ends, staged files and purges -----------------------------------

create table public.upload_batch (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  project_id uuid not null references public.project (id) on delete cascade,
  kind public.upload_kind not null,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- The SHA-256 of the manifest as the database wrote it: a batch opened again with the same one
  -- by the same person resumes.
  manifest_sha256 text not null check (manifest_sha256 ~ '^[0-9a-f]{64}$'),
  declared_files integer not null check (declared_files >= 1),
  declared_bytes bigint not null check (declared_bytes >= 0),
  part_bytes integer not null check (part_bytes = 8388608),
  created_at timestamptz not null default now(),
  unique (id, project_id)
);
create index upload_batch_resume_idx
  on public.upload_batch (project_id, created_by, manifest_sha256, seq desc);
create index upload_batch_created_idx on public.upload_batch (created_at);

create table public.upload_file (
  project_id uuid not null,
  batch_id uuid not null,
  ordinal integer not null check (ordinal >= 0),
  path text not null check (char_length(path) between 1 and 1000),
  byte_size bigint not null check (byte_size >= 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  -- Why no byte of it is sent: the project holds it (`known`) or it is over 50 MiB.
  skip public.upload_skip,
  -- What the caller proposes beside the file (R127): untrusted input, never a decision.
  hint jsonb check (hint is null or (jsonb_typeof(hint) = 'object'
    and octet_length(hint::text) <= 1000)),
  primary key (batch_id, ordinal),
  foreign key (batch_id, project_id) references public.upload_batch (id, project_id)
    on delete cascade
);

create table public.upload_part (
  project_id uuid not null,
  batch_id uuid not null,
  ordinal integer not null,
  part_no integer not null check (part_no >= 0),
  byte_size integer not null check (byte_size between 0 and 8388608),
  created_at timestamptz not null default now(),
  primary key (batch_id, ordinal, part_no),
  foreign key (batch_id, ordinal) references public.upload_file (batch_id, ordinal)
    on delete cascade,
  foreign key (batch_id, project_id) references public.upload_batch (id, project_id)
    on delete cascade
);

create table public.upload_file_end (
  project_id uuid not null,
  batch_id uuid not null,
  ordinal integer not null,
  -- The SHA-256 of the assembled bytes, as the server computed it; null when parts were missing.
  received_sha256 text check (received_sha256 ~ '^[0-9a-f]{64}$'),
  refusal public.upload_refusal,
  created_at timestamptz not null default now(),
  primary key (batch_id, ordinal),
  check ((refusal is distinct from 'parts_missing') = (received_sha256 is not null)),
  foreign key (batch_id, ordinal) references public.upload_file (batch_id, ordinal)
    on delete cascade,
  foreign key (batch_id, project_id) references public.upload_batch (id, project_id)
    on delete cascade
);

create table public.upload_file_staged (
  project_id uuid not null,
  batch_id uuid not null,
  ordinal integer not null,
  -- Rows of `intake_file` it gave: one for a file, the entries of an archive (a screen drop).
  intake_rows integer not null check (intake_rows >= 0),
  created_at timestamptz not null default now(),
  primary key (batch_id, ordinal),
  foreign key (batch_id, ordinal) references public.upload_file (batch_id, ordinal)
    on delete cascade,
  foreign key (batch_id, project_id) references public.upload_batch (id, project_id)
    on delete cascade
);

-- Written by the server's own client when it removed a batch's bytes after 72 hours.
create table public.upload_batch_purge (
  project_id uuid not null,
  batch_id uuid not null primary key,
  purged_at timestamptz not null default now(),
  foreign key (batch_id, project_id) references public.upload_batch (id, project_id)
    on delete cascade
);

do $$
declare
  v_table text;
begin
  foreach v_table in array array['upload_limit', 'upload_batch', 'upload_file', 'upload_part',
    'upload_file_end', 'upload_file_staged', 'upload_batch_purge'] loop
    execute format('create trigger %I before update on public.%I for each row execute function '
      'public.refuse_update()', v_table || '_refuse_update', v_table);
    execute format('create trigger %I before delete on public.%I for each row execute function '
      'public.refuse_delete()', v_table || '_refuse_delete', v_table);
    execute format('create trigger %I before truncate on public.%I for each statement execute '
      'function public.refuse_truncate()', v_table || '_refuse_truncate', v_table);
    execute format('alter table public.%I enable row level security', v_table);
    execute format('create policy second_factor on public.%I as restrictive for all to '
      'authenticated using ((select public.require_aal2())) with check ((select '
      'public.require_aal2()))', v_table);
    execute format('revoke all on public.%I from anon, authenticated, service_role', v_table);
  end loop;
  foreach v_table in array array['upload_batch', 'upload_file', 'upload_part', 'upload_file_end',
    'upload_file_staged', 'upload_batch_purge'] loop
    -- Every project_id table carries the token's projects (migration 20270211100700).
    execute format('create policy api_projects on public.%I as restrictive for all
      using ((select not public.is_api_session()) or public.api_reaches(project_id))
      with check ((select not public.is_api_session()) or public.api_reaches(project_id))',
      v_table);
    execute format('grant select on public.%I to authenticated', v_table);
  end loop;
end;
$$;
revoke all on sequence public.upload_limit_seq_seq, public.upload_batch_seq_seq
  from anon, authenticated, service_role;

-- A batch and what hangs from it are read by the person who opened it, in a project they still
-- read.
create policy upload_batch_select on public.upload_batch for select to authenticated
  using (created_by = (select auth.uid())
    and (project_id in (select public.full_projects())
      or project_id in (select public.limited_projects())));
do $$
declare
  v_table text;
begin
  foreach v_table in array array['upload_file', 'upload_part', 'upload_file_end',
    'upload_file_staged', 'upload_batch_purge'] loop
    execute format('create policy %I on public.%I for select to authenticated using (exists (
      select 1 from public.upload_batch b
      where b.id = batch_id and b.created_by = (select auth.uid())
        and (b.project_id in (select public.full_projects())
          or b.project_id in (select public.limited_projects()))))',
      v_table || '_select', v_table);
  end loop;
end;
$$;

-- The limits are a deployment setting: in the audit chain. Batches are audited from R129.
create trigger audit after insert on public.upload_limit for each row
  execute function public.audit_row();

-- 3. Constants and limits -------------------------------------------------------------------------

/** How long a batch stays open: R8's staging time, raised for batches (R126). */
create function public.upload_ttl() returns interval
language sql immutable set search_path = '' as $$ select interval '72 hours'; $$;

/** The limits of a batch in force: the latest row, else the defaults. */
create function public.upload_limits(out max_files integer, out max_bytes bigint)
language sql stable security definer set search_path = '' as $$
  select coalesce((select l.max_files from public.upload_limit l order by l.seq desc limit 1),
      3000),
    coalesce((select l.max_bytes from public.upload_limit l order by l.seq desc limit 1),
      10737418240);
$$;
revoke execute on function public.upload_ttl(), public.upload_limits()
  from public, anon, authenticated, service_role;
grant execute on function public.upload_ttl() to authenticated, service_role;
grant execute on function public.upload_limits() to authenticated, service_role;

/** A deployment administrator sets a batch's limits, under a name; never from an API session. */
create function public.set_upload_limits(p_max_files integer, p_max_bytes bigint,
  p_operator_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if public.is_api_session() then
    raise exception 'not from an API session' using errcode = 'insufficient_privilege';
  end if;
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'the upload limits are set by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  insert into public.upload_limit (max_files, max_bytes, operator_name, created_by)
  values (p_max_files, p_max_bytes, btrim(p_operator_name), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.set_upload_limits(integer, bigint, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_upload_limits(integer, bigint, text) to authenticated;

-- 4. The batch of the caller ------------------------------------------------------------------------

/**
 * The batch, when it is the caller's, in a project they may stage into, and still open: else the
 * refusal. Locks the batch for the rest of the transaction when asked.
 */
create function public.upload_batch_of_caller(p_batch_id uuid, p_lock boolean default false)
returns public.upload_batch
language plpgsql security definer set search_path = '' as $$
declare
  v_batch public.upload_batch;
begin
  perform public.require_aal2();
  select * into v_batch from public.upload_batch b where b.id = p_batch_id;
  if v_batch.id is null or v_batch.created_by is distinct from auth.uid()
    or public.is_api_session()
    or not public.may_import(v_batch.project_id, 'contract_piece') then
    raise exception 'batch % not found', p_batch_id using errcode = 'insufficient_privilege';
  end if;
  if v_batch.created_at < now() - public.upload_ttl()
    or exists (select 1 from public.upload_batch_purge p where p.batch_id = v_batch.id) then
    raise exception 'the batch is no longer open' using errcode = 'AR251';
  end if;
  if p_lock then
    perform pg_advisory_xact_lock(726215, hashtext(v_batch.id::text));
  end if;
  return v_batch;
end;
$$;
revoke execute on function public.upload_batch_of_caller(uuid, boolean)
  from public, anon, authenticated, service_role;

/** The number of parts of a file and the size of one of them. */
create function public.upload_part_size(p_byte_size bigint, p_part_bytes integer, p_part_no integer)
returns integer
language sql immutable set search_path = '' as $$
  select case
    when p_part_no < 0 or p_part_no >= greatest(1, ceil(p_byte_size::numeric / p_part_bytes))
      then null
    else least(p_part_bytes::bigint, p_byte_size - p_part_no::bigint * p_part_bytes)::integer
  end;
$$;
revoke execute on function public.upload_part_size(bigint, integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.upload_part_size(bigint, integer, integer) to authenticated;

/**
 * Where each file of a batch stands, in order: what is skipped, the parts received, the end, and
 * whether it is staged. Read by the caller to resume and by the report.
 */
create function public.upload_batch_files(p_batch_id uuid)
returns table (ordinal integer, path text, byte_size bigint, sha256 text, skip public.upload_skip,
  parts integer, received integer[], ended boolean, refusal public.upload_refusal,
  staged boolean, intake_rows integer)
language sql stable security definer set search_path = '' as $$
  select f.ordinal, f.path, f.byte_size, f.sha256, f.skip,
    greatest(1, ceil(f.byte_size::numeric / b.part_bytes))::integer,
    coalesce((select array_agg(p.part_no order by p.part_no) from public.upload_part p
      where p.batch_id = f.batch_id and p.ordinal = f.ordinal), '{}'),
    e.batch_id is not null, e.refusal, s.batch_id is not null, s.intake_rows
  from public.upload_batch b
  join public.upload_file f on f.batch_id = b.id
  left join public.upload_file_end e on e.batch_id = f.batch_id and e.ordinal = f.ordinal
  left join public.upload_file_staged s on s.batch_id = f.batch_id and s.ordinal = f.ordinal
  where b.id = p_batch_id and b.created_by = (select auth.uid())
    and (select public.require_aal2()) and public.is_member(b.project_id)
    and public.api_reaches(b.project_id)
  order by f.ordinal;
$$;
revoke execute on function public.upload_batch_files(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.upload_batch_files(uuid) to authenticated;

-- 5. Opening a batch ------------------------------------------------------------------------------

/**
 * Opens a batch for its manifest (`p_files`: an array of {path, size, sha256, hint?}, in order),
 * or resumes the caller's open batch with the same manifest. Answers the batch's id and whether it
 * was resumed; `upload_batch_files` then tells what to send.
 */
create function public.open_upload_batch(p_project_id uuid, p_kind public.upload_kind,
  p_files jsonb)
returns table (batch_id uuid, resumed boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_max_files integer;
  v_max_bytes bigint;
  v_count integer;
  v_bytes bigint;
  v_digest text;
  v_batch uuid;
  v_file_max constant bigint := 52428800;
begin
  perform public.require_aal2();
  -- R127 opens batches to an API session with the scope `upload`; nothing before.
  if public.is_api_session() then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  perform public.require_importer(p_project_id, 'contract_piece');
  if p_kind is null then
    raise exception 'a drop or a batch' using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files) = 0 then
    raise exception 'a batch declares at least one file' using errcode = 'invalid_parameter_value';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_files) e
    where jsonb_typeof(e) <> 'object'
      or jsonb_typeof(e -> 'path') is distinct from 'string'
      or char_length(e ->> 'path') not between 1 and 1000
      or jsonb_typeof(e -> 'size') is distinct from 'number'
      or (e ->> 'size') !~ '^[0-9]{1,15}$'
      or jsonb_typeof(e -> 'sha256') is distinct from 'string'
      or (e ->> 'sha256') !~ '^[0-9a-f]{64}$'
      or (e ? 'hint' and jsonb_typeof(e -> 'hint') not in ('object', 'null'))
      or exists (select 1 from jsonb_object_keys(e) k
        where k not in ('path', 'size', 'sha256', 'hint'))
  ) then
    raise exception 'each file is a path, a size and a SHA-256'
      using errcode = 'invalid_parameter_value';
  end if;
  select count(*), coalesce(sum((e ->> 'size')::bigint), 0) into v_count, v_bytes
  from jsonb_array_elements(p_files) e;
  if p_kind = 'drop' then
    -- R8's limits of a screen drop (src/lib/intake/archive.ts INTAKE_LIMITS).
    v_max_files := 300;
    v_max_bytes := 262144000;
  else
    select l.max_files, l.max_bytes into v_max_files, v_max_bytes from public.upload_limits() l;
  end if;
  if v_count > v_max_files or v_bytes > v_max_bytes then
    raise exception 'the declaration is over the limits of a %', p_kind using errcode = 'AR250';
  end if;
  -- The manifest as written here, in order: a second opening of the same one resumes.
  select encode(sha256(convert_to(string_agg(concat_ws(e'\t', o - 1, e ->> 'path', e ->> 'size',
      e ->> 'sha256', coalesce((e -> 'hint')::text, '')), e'\n' order by o), 'UTF8')), 'hex')
    into v_digest
  from jsonb_array_elements(p_files) with ordinality as x (e, o);

  perform pg_advisory_xact_lock(726216, hashtext(auth.uid()::text || p_project_id::text));
  select b.id into v_batch
  from public.upload_batch b
  where b.project_id = p_project_id and b.created_by = auth.uid() and b.kind = p_kind
    and b.manifest_sha256 = v_digest and b.created_at >= now() - public.upload_ttl()
    and not exists (select 1 from public.upload_batch_purge p where p.batch_id = b.id)
    -- A batch whose every file is staged or refused is done: the same files again open a new
    -- one, as a new drop did.
    and exists (
      select 1 from public.upload_file f
      where f.batch_id = b.id
        and not exists (select 1 from public.upload_file_staged s
          where s.batch_id = f.batch_id and s.ordinal = f.ordinal)
        and not exists (select 1 from public.upload_file_end e
          where e.batch_id = f.batch_id and e.ordinal = f.ordinal and e.refusal is not null))
  order by b.seq desc
  limit 1;
  if v_batch is not null then
    return query select v_batch, true;
    return;
  end if;

  insert into public.upload_batch (project_id, kind, created_by, manifest_sha256, declared_files,
    declared_bytes, part_bytes)
  values (p_project_id, p_kind, auth.uid(), v_digest, v_count, v_bytes, 8388608)
  returning id into v_batch;
  insert into public.upload_file (project_id, batch_id, ordinal, path, byte_size, sha256, skip,
    hint)
  select p_project_id, v_batch, (x.o - 1)::integer, x.e ->> 'path', (x.e ->> 'size')::bigint,
    x.e ->> 'sha256',
    case
      when (x.e ->> 'size')::bigint > v_file_max then 'too_large'::public.upload_skip
      -- Only among the documents the caller reads in this project: the answer tells nothing of
      -- a file held elsewhere on the server.
      when exists (
        select 1 from public.document d
        where d.project_id = p_project_id and d.sha256 = x.e ->> 'sha256'
          and public.can_read_document(d.id)
      ) then 'known'::public.upload_skip
    end,
    nullif(x.e -> 'hint', 'null'::jsonb)
  from jsonb_array_elements(p_files) with ordinality as x (e, o);
  return query select v_batch, false;
end;
$$;
revoke execute on function public.open_upload_batch(uuid, public.upload_kind, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.open_upload_batch(uuid, public.upload_kind, jsonb)
  to authenticated;

-- 6. Parts ----------------------------------------------------------------------------------------

/**
 * Checks that a part is expected and answers the name the server stores it under in the bucket
 * `uploads`. Stable: the server stores the bytes, then records the part.
 */
create function public.upload_part_expected(p_batch_id uuid, p_ordinal integer,
  p_part_no integer, p_byte_size integer)
returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_batch public.upload_batch := public.upload_batch_of_caller(p_batch_id);
  v_file public.upload_file;
begin
  perform public.require_aal2();
  select * into v_file from public.upload_file f
  where f.batch_id = v_batch.id and f.ordinal = p_ordinal;
  if v_file.batch_id is null or v_file.skip is not null
    or exists (select 1 from public.upload_file_end e
      where e.batch_id = v_batch.id and e.ordinal = p_ordinal)
    or public.upload_part_size(v_file.byte_size, v_batch.part_bytes, p_part_no)
      is distinct from p_byte_size then
    raise exception 'this part is not expected' using errcode = 'AR252';
  end if;
  return v_batch.id::text || '/' || p_ordinal::text || '/' || p_part_no::text;
end;
$$;
revoke execute on function public.upload_part_expected(uuid, integer, integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.upload_part_expected(uuid, integer, integer, integer)
  to authenticated;

/** Records a part the server stored. Sending the same part again records nothing more. */
create function public.record_upload_part(p_batch_id uuid, p_ordinal integer, p_part_no integer,
  p_byte_size integer)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_batch public.upload_batch := public.upload_batch_of_caller(p_batch_id, true);
begin
  perform public.require_aal2();
  perform public.upload_part_expected(p_batch_id, p_ordinal, p_part_no, p_byte_size);
  insert into public.upload_part (project_id, batch_id, ordinal, part_no, byte_size)
  values (v_batch.project_id, v_batch.id, p_ordinal, p_part_no, p_byte_size)
  on conflict (batch_id, ordinal, part_no) do nothing;
end;
$$;
revoke execute on function public.record_upload_part(uuid, integer, integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.record_upload_part(uuid, integer, integer, integer)
  to authenticated;

/**
 * Closes a file with the SHA-256 the server computed on its assembled parts (null when a stored
 * part could not be read). A hash that is not the declared one refuses the file for good; the
 * server then drops its parts. Answers the refusal, or null when the file is received. Closing a
 * file again answers its first end.
 */
create function public.close_upload_file(p_batch_id uuid, p_ordinal integer,
  p_received_sha256 text)
returns public.upload_refusal
language plpgsql security definer set search_path = '' as $$
declare
  v_batch public.upload_batch := public.upload_batch_of_caller(p_batch_id, true);
  v_file public.upload_file;
  v_end public.upload_file_end;
  v_refusal public.upload_refusal;
begin
  perform public.require_aal2();
  select * into v_file from public.upload_file f
  where f.batch_id = v_batch.id and f.ordinal = p_ordinal;
  if v_file.batch_id is null or v_file.skip is not null then
    raise exception 'this file is not expected' using errcode = 'AR252';
  end if;
  select * into v_end from public.upload_file_end e
  where e.batch_id = v_batch.id and e.ordinal = p_ordinal;
  if v_end.batch_id is not null then
    return v_end.refusal;
  end if;
  if (select count(*) from public.upload_part p
      where p.batch_id = v_batch.id and p.ordinal = p_ordinal)
    < greatest(1, ceil(v_file.byte_size::numeric / v_batch.part_bytes)) then
    raise exception 'parts are missing' using errcode = 'AR253';
  end if;
  if p_received_sha256 is not null and p_received_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'a SHA-256 in hexadecimal' using errcode = 'invalid_parameter_value';
  end if;
  v_refusal := case
    when p_received_sha256 is null then 'parts_missing'::public.upload_refusal
    when p_received_sha256 <> v_file.sha256 then 'hash_mismatch'::public.upload_refusal
  end;
  insert into public.upload_file_end (project_id, batch_id, ordinal, received_sha256, refusal)
  values (v_batch.project_id, v_batch.id, p_ordinal, p_received_sha256, v_refusal);
  return v_refusal;
end;
$$;
revoke execute on function public.close_upload_file(uuid, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.close_upload_file(uuid, integer, text) to authenticated;

-- 7. Staging a slice ----------------------------------------------------------------------------

/**
 * Stages one slice of a batch through R8's rows: `p_ordinals` are the batch's files of the slice
 * (at most 20, each received or skipped and not staged yet), `p_files` the rows of `intake_file`
 * they gave, as `stage_intake` takes them, each with the `upload_ordinal` it comes from. A file
 * that is not an archive keeps its declared hash.
 */
create function public.stage_upload_slice(p_batch_id uuid, p_ordinals integer[], p_files jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_batch public.upload_batch := public.upload_batch_of_caller(p_batch_id, true);
  v_offset integer;
  v_max_files integer;
  v_max_bytes bigint;
begin
  perform public.require_aal2();
  perform public.require_importer(v_batch.project_id, 'contract_piece');
  if p_ordinals is null or cardinality(p_ordinals) not between 1 and 20
    or array_position(p_ordinals, null) is not null
    or cardinality(p_ordinals) <> (select count(distinct o) from unnest(p_ordinals) o) then
    raise exception 'a slice stages 1 to 20 files' using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_typeof(p_files) is distinct from 'array' then
    raise exception 'the rows of a slice are an array' using errcode = 'invalid_parameter_value';
  end if;
  if exists (
    select 1 from unnest(p_ordinals) o
    where not exists (
      select 1 from public.upload_file f
      left join public.upload_file_end e on e.batch_id = f.batch_id and e.ordinal = f.ordinal
      where f.batch_id = v_batch.id and f.ordinal = o
        and (f.skip is not null or (e.batch_id is not null and e.refusal is null))
    )
    or exists (select 1 from public.upload_file_staged s
      where s.batch_id = v_batch.id and s.ordinal = o)
  ) then
    raise exception 'a file of the slice is not ready or already staged' using errcode = 'AR252';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_files) e
    where jsonb_typeof(e -> 'upload_ordinal') is distinct from 'number'
      or (e ->> 'upload_ordinal') !~ '^[0-9]{1,9}$'
      or not ((e ->> 'upload_ordinal')::integer = any (p_ordinals))
  ) then
    raise exception 'a row names a file outside the slice' using errcode = 'invalid_parameter_value';
  end if;
  -- A file is staged as itself, with the path, hash and size it was declared with: one row. Only
  -- an archive of a screen drop gives its entries instead, each under the archive's path (or one
  -- row, as itself, when the archive is refused whole).
  if exists (
    select 1 from jsonb_array_elements(p_files) e
    join public.upload_file f
      on f.batch_id = v_batch.id and f.ordinal = (e ->> 'upload_ordinal')::integer
    where not (
      (e ->> 'path' = f.path and e ->> 'sha256' = f.sha256
        and (e ->> 'byte_size') = f.byte_size::text)
      or (v_batch.kind = 'drop' and f.path ~* '\.zip$'
        and left(e ->> 'path', char_length(f.path) + 1) = f.path || '/')
    )
  ) or exists (
    select 1 from unnest(p_ordinals) o
    join public.upload_file f on f.batch_id = v_batch.id and f.ordinal = o
    where not (v_batch.kind = 'drop' and f.path ~* '\.zip$')
      and (select count(*) from jsonb_array_elements(p_files) e
        where (e ->> 'upload_ordinal')::integer = o) <> 1
  ) then
    raise exception 'a staged file is not the declared one' using errcode = 'AR252';
  end if;

  select coalesce(max(i.ordinal) + 1, 0) into v_offset
  from public.intake_file i where i.batch_id = v_batch.id;
  insert into public.intake_file (project_id, batch_id, ordinal, path, file_name, sha256,
    byte_size, read_error, kind, kind_label, work_package_ids, piece_index, dated_on, origin,
    model, prompt_version, sheets)
  select v_batch.project_id, v_batch.id, v_offset + f.ordinal, f.path, f.file_name, f.sha256,
    f.byte_size, f.read_error, f.kind, f.kind_label, coalesce(f.work_package_ids, '{}'),
    f.piece_index, f.dated_on, f.origin, f.model, f.prompt_version, f.sheets
  from jsonb_to_recordset(p_files) as f(ordinal integer, path text, file_name text, sha256 text,
    byte_size bigint, read_error text, kind public.piece_kind, kind_label text,
    work_package_ids uuid[], piece_index text, dated_on date, origin public.intake_origin,
    model text, prompt_version text, sheets jsonb);
  if exists (
    select 1 from public.intake_file i cross join unnest(i.work_package_ids) w (id)
    where i.batch_id = v_batch.id and not exists (
      select 1 from public.work_package p where p.id = w.id and p.project_id = v_batch.project_id
    )
  ) then
    raise exception 'a proposed work package is not of this project'
      using errcode = 'foreign_key_violation';
  end if;
  -- A drop keeps R8's budget after its archives are unpacked; a batch, which takes no archive,
  -- what it declared (checked against the limits at opening, whatever they become since).
  if v_batch.kind = 'drop' then
    v_max_files := 300;
    v_max_bytes := 262144000;
  else
    v_max_files := v_batch.declared_files;
    v_max_bytes := v_batch.declared_bytes;
  end if;
  if (select count(*) from public.intake_file i where i.batch_id = v_batch.id) > v_max_files
    or (select coalesce(sum(i.byte_size), 0) from public.intake_file i
      where i.batch_id = v_batch.id) > v_max_bytes then
    raise exception 'the batch is over its limits once unpacked' using errcode = 'AR250';
  end if;
  insert into public.upload_file_staged (project_id, batch_id, ordinal, intake_rows)
  select v_batch.project_id, v_batch.id, o, (
    select count(*) from jsonb_array_elements(p_files) e
    where (e ->> 'upload_ordinal')::integer = o)
  from unnest(p_ordinals) o;
end;
$$;
revoke execute on function public.stage_upload_slice(uuid, integer[], jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.stage_upload_slice(uuid, integer[], jsonb) to authenticated;

-- 8. Purge --------------------------------------------------------------------------------------

/**
 * Batches past their time whose bytes are not purged yet, with the objects they hold in the
 * bucket `uploads` (parts, assembled files). The server's own client removes the objects through
 * the Storage API, then records the purge.
 */
create function public.upload_expired_objects()
returns table (batch_id uuid, name text)
language sql stable set search_path = '' as $$
  select b.id, o.name
  from public.upload_batch b
  left join storage.objects o on o.bucket_id = 'uploads' and o.name like b.id::text || '/%'
  where b.created_at < now() - public.upload_ttl()
    and not exists (select 1 from public.upload_batch_purge p where p.batch_id = b.id)
  order by b.seq
  limit 5000;
$$;

create function public.record_upload_purge(p_batch_ids uuid[]) returns void
language sql security invoker set search_path = '' as $$
  insert into public.upload_batch_purge (project_id, batch_id)
  select b.project_id, b.id from public.upload_batch b
  where b.id = any (p_batch_ids) and b.created_at < now() - public.upload_ttl()
  on conflict (batch_id) do nothing;
$$;
revoke execute on function public.upload_expired_objects(), public.record_upload_purge(uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.upload_expired_objects(), public.record_upload_purge(uuid[])
  to service_role;
grant select on public.upload_batch, public.upload_batch_purge to service_role;
grant insert on public.upload_batch_purge to service_role;

-- 9. The bucket ---------------------------------------------------------------------------------

-- Private and closed to every client: only the server's own client reads or writes it. Each
-- object is a part or an assembled file, 50 MiB at most (the Storage configuration's own cap).
insert into storage.buckets (id, name, public) values ('uploads', 'uploads', false);
create policy uploads_objects_closed on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'uploads') with check (bucket_id <> 'uploads');
