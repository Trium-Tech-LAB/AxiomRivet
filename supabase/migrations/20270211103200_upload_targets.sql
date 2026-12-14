-- R137 and R138 (docs/ROADMAP.md, "Tender pieces and design office deposits through the API",
-- 1.13): two more targets for the upload batches of R126.
--
--   - `tender` (R137): a token of scope `tender_upload`, while a deployment administrator keeps a
--     switch of its own on (beside the API's and the uploads'), sends files for the tender file of
--     R86 in a project its person writes the tender file of. The API session still reads no tender
--     table: `account_reads_tender` stays false for it, and the writer's right is read here through
--     `account_writes_tender_any_session`, for staging only. Nothing is read of the files: they
--     wait in the closed bucket `uploads` until the person who sent them confirms them on the tender
--     screen through R86's own import, from their own session.
--   - `deposit` (R138): a token of scope `upload` sends files for a design office's deposits of R12,
--     each named with its register entry, its index and the hours declared. At opening, each entry
--     is one the person deposits on (`require_entry_office`) and is awaiting an index. Nothing is
--     deposited here: the person deposits each file on the office screen (`deposit_uploaded_file`,
--     which runs R12's `deposit_index_file` from their own session).
--
-- A tender or deposit batch opens only through the API, never as a screen's drop, and is never
-- staged into R8's intake: `stage_upload_slice` and the import screen's summary take `intake`
-- batches only. Its files are read by the person who sent them, as every batch's are.
--
-- Error codes: AR259 tender uploads through the API are off (token creation).

-- 1. The deployment's switch for tender uploads ------------------------------------------------

create table public.tender_upload_setting (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  enabled boolean not null,
  operator_name text not null check (char_length(btrim(operator_name)) between 1 and 200),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);
create trigger tender_upload_setting_refuse_update before update on public.tender_upload_setting
  for each row execute function public.refuse_update();
create trigger tender_upload_setting_refuse_delete before delete on public.tender_upload_setting
  for each row execute function public.audit_refuse_delete();
create trigger tender_upload_setting_refuse_truncate before truncate
  on public.tender_upload_setting for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.tender_upload_setting
  for each row execute function public.audit_row();
-- Read and written only through the functions below: no policy opens it to a client.
alter table public.tender_upload_setting enable row level security;
create policy second_factor on public.tender_upload_setting as restrictive for all
  to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
revoke all on public.tender_upload_setting from anon, authenticated, service_role;
revoke all on sequence public.tender_upload_setting_seq_seq from anon, authenticated,
  service_role;

/** Whether tender uploads through the API are on: the latest row, off when none. */
create function public.tender_upload_api_enabled() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.enabled from public.tender_upload_setting s
    order by s.seq desc limit 1), false);
$$;
revoke execute on function public.tender_upload_api_enabled()
  from public, anon, authenticated, service_role;
grant execute on function public.tender_upload_api_enabled() to anon, authenticated, service_role;

/** A deployment administrator turns tender uploads on or off; never from an API session. */
create function public.set_tender_upload_api_enabled(p_enabled boolean, p_operator_name text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if public.is_api_session() then
    raise exception 'not from an API session' using errcode = 'insufficient_privilege';
  end if;
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'tender uploads through the API are turned on by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  if p_enabled is null then
    raise exception 'on or off' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(726219);
  insert into public.tender_upload_setting (enabled, operator_name, created_by)
  values (p_enabled, btrim(p_operator_name), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.set_tender_upload_api_enabled(boolean, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_tender_upload_api_enabled(boolean, text) to authenticated;

-- 2. The tokens ------------------------------------------------------------------------------------

-- A token that sends tender pieces names its projects and lives 30 days at most, as an upload one.
alter table public.api_token add constraint api_token_tender_upload_bounded check (
  not ('tender_upload' = any (scopes))
  or (project_ids is not null and expires_at <= created_at + interval '30 days'));

/**
 * Whether this API session's token holds the scope `tender_upload` while the API's uploads and
 * tender uploads are both on.
 */
create function public.api_session_tender_uploads() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.upload_api_enabled() and public.tender_upload_api_enabled() and coalesce((
    select 'tender_upload' = any (t.scopes) from public.api_token t
    where t.id = nullif((select auth.jwt()) ->> 'axr_api_token', '')::uuid
  ), false);
$$;
revoke execute on function public.api_session_tender_uploads() from public, anon;
grant execute on function public.api_session_tender_uploads() to authenticated, service_role;

drop function if exists pg_temp.patch(text, text, text);
create function pg_temp.patch(p_signature text, p_old text, p_new text)
returns void language plpgsql as $$
declare
  v_def text := pg_get_functiondef(p_signature::regprocedure);
begin
  if (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old) <> 1 then
    raise exception '%: expected the patched text once', p_signature;
  end if;
  execute replace(v_def, p_old, p_new);
end;
$$;

-- R137: a tender upload token while both switches are on, for listed projects, 30 days at most.
select pg_temp.patch(
  'public.create_api_token(text, public.api_scope[], uuid[], integer)',
  $o$  -- R127: an upload token while uploads are on, for listed projects, 30 days at most.$o$,
  $n$  -- R137: a tender upload token while uploads and tender uploads are on, for listed projects,
  -- 30 days at most. Whether its person writes each project's tender file is checked at every
  -- write, not here: a right withdrawn later stops the token's next write.
  if 'tender_upload' = any (p_scopes) then
    if not (public.upload_api_enabled() and public.tender_upload_api_enabled()) then
      raise exception 'tender uploads through the API are off' using errcode = 'AR259';
    end if;
    if p_project_ids is null then
      raise exception 'a tender upload token lists its projects' using errcode = 'AR247';
    end if;
    if p_days > 30 then
      raise exception 'a tender upload token lives 1 to 30 days'
        using errcode = 'invalid_parameter_value';
    end if;
  end if;
  -- R127: an upload token while uploads are on, for listed projects, 30 days at most.$n$);

-- 3. Who writes the tender file, whatever the session -------------------------------------------

-- `account_reads_tender` (and every tender policy and function through it) is false for an API
-- session (migration 20270211100600). Its rule, apart from that block, is kept in one place here so
-- that staging (R137) reads the same right without opening any tender read to the session.

/** R86's reader rule, without the API session's block. Never granted to a client. */
create function public.account_reads_tender_any_session(p_project_id uuid, p_user_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user_id is not null and (
    exists (select 1 from public.project p where p.id = p_project_id and p.owner_id = p_user_id)
    or (public.account_full_access(p_project_id, p_user_id)
      and (public.account_has_role(p_project_id, p_user_id,
          array['administrator']::public.project_role[])
        or public.tender_reader_named(p_project_id, p_user_id)))
  );
$$;
revoke execute on function public.account_reads_tender_any_session(uuid, uuid)
  from public, anon, authenticated, service_role;

create or replace function public.account_reads_tender(p_project_id uuid, p_user_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select not public.is_api_session()
    and public.account_reads_tender_any_session(p_project_id, p_user_id);
$$;

/** R86's writer rule (`writes_tender`), without the API session's block. Never granted. */
create function public.account_writes_tender_any_session(p_project_id uuid, p_user_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select public.account_reads_tender_any_session(p_project_id, p_user_id) and (
    exists (select 1 from public.project p
      where p.id = p_project_id and p.owner_id = p_user_id)
    or public.account_has_role(p_project_id, p_user_id,
      array['administrator', 'change_manager', 'producer']::public.project_role[]));
$$;
revoke execute on function public.account_writes_tender_any_session(uuid, uuid)
  from public, anon, authenticated, service_role;

create or replace function public.writes_tender(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select not public.is_api_session()
    and public.account_writes_tender_any_session(p_project_id, (select auth.uid()));
$$;

/**
 * R137: whether this API session stages tender pieces into the project: a `tender_upload` token
 * of a person who writes the project's tender file, the project among the token's, both switches
 * on. Grants no read.
 */
create function public.api_stages_tender(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_api_session() and public.api_session_tender_uploads()
    and public.api_reaches(p_project_id)
    and public.account_writes_tender_any_session(p_project_id, (select auth.uid()));
$$;
revoke execute on function public.api_stages_tender(uuid)
  from public, anon, authenticated, service_role;

/**
 * R138: whether this API session stages deposits into the project: an `upload` token, uploads on,
 * the project among the token's, its person an external design office of the project (R12, whose
 * deposits run through `require_entry_office`).
 */
create function public.api_stages_deposits(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_api_session() and public.api_session_uploads()
    and public.api_reaches(p_project_id)
    and public.access_level(p_project_id) is not distinct from 'external';
$$;
revoke execute on function public.api_stages_deposits(uuid)
  from public, anon, authenticated, service_role;

-- 4. What an API session may write ---------------------------------------------------------------

-- The three writes of a batch's transport, with either upload scope while its switches are on;
-- staging into R8's intake stays the `upload` scope's. Each function checks the batch's target.
select pg_temp.patch(
  'public.api_request_writes_allowed()',
  $o$      and current_setting('request.path', true) in ('/rpc/open_upload_batch',
        '/rpc/record_upload_part', '/rpc/close_upload_file', '/rpc/stage_upload_slice')
      and public.api_session_uploads());$o$,
  $n$      and current_setting('request.path', true) in ('/rpc/open_upload_batch',
        '/rpc/record_upload_part', '/rpc/close_upload_file', '/rpc/stage_upload_slice')
      and public.api_session_uploads())
    or (current_setting('request.method', true) = 'POST'
      and current_setting('request.path', true) in ('/rpc/open_upload_batch',
        '/rpc/record_upload_part', '/rpc/close_upload_file')
      and public.api_session_tender_uploads());$n$);

-- Tender uploads leave R123's calls per minute, as uploads do (R129).
select pg_temp.patch(
  'public.api_call_begin(text, public.api_scope, uuid)',
  $o$    and c.scope <> 'upload'$o$,
  $n$    and c.scope not in ('upload', 'tender_upload')$n$);
select pg_temp.patch(
  'public.api_call_begin(text, public.api_scope, uuid)',
  $o$  if v_kth is not null and p_scope <> 'upload' then$o$,
  $n$  if v_kth is not null and p_scope not in ('upload', 'tender_upload') then$n$);

drop function pg_temp.patch(text, text, text);

-- 5. Batches and files carry their target ----------------------------------------------------------

alter table public.upload_batch
  add column target public.upload_target not null default 'intake';
-- Only a batch sent through the API goes elsewhere than R8's intake.
alter table public.upload_batch add constraint upload_batch_target_api check (
  target = 'intake' or (kind = 'batch' and api_token_id is not null));

-- R138: what a file of a deposit batch is for, as the manifest named it; null elsewhere.
alter table public.upload_file
  add column entry_id uuid references public.register_entry (id) on delete cascade,
  add column index_label text check (index_label is null or char_length(index_label)
    between 1 and 50),
  add column declared_hours numeric(6, 1) check (declared_hours is null
    or declared_hours between 0 and 10000),
  add constraint upload_file_deposit_named check (
    (entry_id is null) = (index_label is null)
    and (declared_hours is null or entry_id is not null));

-- R138: a file of a deposit batch the person deposited, with the index file it became.
-- Insert-only, written by `deposit_uploaded_file` only.
create table public.upload_file_deposit (
  project_id uuid not null,
  batch_id uuid not null,
  ordinal integer not null,
  index_file_id uuid not null unique references public.index_file (id),
  created_at timestamptz not null default now(),
  primary key (batch_id, ordinal),
  foreign key (batch_id, ordinal) references public.upload_file (batch_id, ordinal)
    on delete cascade,
  foreign key (batch_id, project_id) references public.upload_batch (id, project_id)
    on delete cascade
);
create trigger upload_file_deposit_refuse_update before update on public.upload_file_deposit
  for each row execute function public.refuse_update();
create trigger upload_file_deposit_refuse_delete before delete on public.upload_file_deposit
  for each row execute function public.refuse_delete();
create trigger upload_file_deposit_refuse_truncate before truncate on public.upload_file_deposit
  for each statement execute function public.refuse_truncate();
alter table public.upload_file_deposit enable row level security;
create policy second_factor on public.upload_file_deposit as restrictive for all
  to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy api_projects on public.upload_file_deposit as restrictive for all
  using ((select not public.is_api_session()) or public.api_reaches(project_id))
  with check ((select not public.is_api_session()) or public.api_reaches(project_id));
create policy upload_file_deposit_select on public.upload_file_deposit for select
  to authenticated
  using (exists (
    select 1 from public.upload_batch b
    where b.id = batch_id and b.created_by = (select auth.uid())
      and (b.project_id in (select public.full_projects())
        or b.project_id in (select public.limited_projects()))));
revoke all on public.upload_file_deposit from anon, authenticated, service_role;
grant select on public.upload_file_deposit to authenticated;

-- A design office reads its own deposit batches: it is neither a full nor a limited member, so the
-- policies of R126 do not open them to it.
create policy upload_batch_select_office on public.upload_batch for select to authenticated
  using (created_by = (select auth.uid()) and target = 'deposit'
    and project_id in (select public.external_projects()));
do $$
declare
  v_table text;
begin
  foreach v_table in array array['upload_file', 'upload_part', 'upload_file_end',
    'upload_file_staged', 'upload_batch_purge', 'upload_batch_end', 'upload_file_deposit'] loop
    execute format('create policy %I on public.%I for select to authenticated using (exists (
      select 1 from public.upload_batch b
      where b.id = batch_id and b.created_by = (select auth.uid()) and b.target = ''deposit''
        and b.project_id in (select public.external_projects())))',
      v_table || '_select_office', v_table);
  end loop;
end;
$$;

-- A batch whose every file is skipped (known, too large) ends when it opens: no file will be
-- closed or staged to record its end otherwise.
create trigger record_batch_end after insert on public.upload_file
  referencing new table as new_rows
  for each statement execute function public.record_upload_batch_end();

-- 6. The batch of the caller, by target --------------------------------------------------------

create or replace function public.upload_batch_of_caller(p_batch_id uuid,
  p_lock boolean default false)
returns public.upload_batch
language plpgsql security definer set search_path = '' as $$
declare
  v_batch public.upload_batch;
begin
  perform public.require_aal2();
  select * into v_batch from public.upload_batch b where b.id = p_batch_id;
  -- coalesce: a right that cannot be decided is a refusal.
  if v_batch.id is null or v_batch.created_by is distinct from auth.uid()
    or not coalesce(case v_batch.target
      when 'intake' then
        (not public.is_api_session() or (v_batch.kind = 'batch'
          and public.api_session_uploads() and public.api_reaches(v_batch.project_id)))
        and public.may_import(v_batch.project_id, 'contract_piece')
      when 'tender' then public.api_stages_tender(v_batch.project_id)
      when 'deposit' then public.api_stages_deposits(v_batch.project_id)
    end, false) then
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

-- 7. Opening a batch, by target ---------------------------------------------------------------------

drop function public.open_upload_batch(uuid, public.upload_kind, jsonb);

/**
 * Opens a batch for its manifest (`p_files`: an array of {path, size, sha256, hint?} for R8's
 * intake, {path, size, sha256} for the tender file, {path, size, sha256, deposit: {entry_id,
 * index, hours?}} for deposits, in order), or resumes the caller's open batch with the same
 * manifest and target. Answers the batch's id and whether it was resumed; `upload_batch_files`
 * then tells what to send.
 */
create function public.open_upload_batch(p_project_id uuid, p_kind public.upload_kind,
  p_files jsonb, p_target public.upload_target default 'intake')
returns table (batch_id uuid, resumed boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_max_files integer;
  v_max_bytes bigint;
  v_count integer;
  v_bytes bigint;
  v_digest text;
  v_batch uuid;
  v_entry uuid;
  v_file_max constant bigint := 52428800;
begin
  perform public.require_aal2();
  if p_target is null then
    raise exception 'a target' using errcode = 'invalid_parameter_value';
  end if;
  if p_target = 'intake' then
    -- R127: an API session opens a batch (never a screen's drop) in its token's projects.
    if public.is_api_session() and (p_kind is distinct from 'batch'
      or not public.api_session_uploads() or not public.api_reaches(p_project_id)) then
      raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
    end if;
    perform public.require_importer(p_project_id, 'contract_piece');
  elsif p_kind is distinct from 'batch' or not coalesce(case p_target
      when 'tender' then public.api_stages_tender(p_project_id)
      when 'deposit' then public.api_stages_deposits(p_project_id)
    end, false) then
    -- R137, R138: through the API only, one message whatever the cause.
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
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
      or (e ? 'hint' and (p_target <> 'intake'
        or jsonb_typeof(e -> 'hint') not in ('object', 'null')))
      or (p_target = 'deposit') <> (e ? 'deposit')
      -- R137, R138: no archive through the API (1.12), whose files a person could not see; the
      -- tender screen would unpack it out of sight.
      or (p_target <> 'intake' and (e ->> 'path') ~* '\.zip$')
      or exists (select 1 from jsonb_object_keys(e) k
        where k not in ('path', 'size', 'sha256', 'hint', 'deposit'))
  ) then
    raise exception 'each file is a path, a size and a SHA-256'
      using errcode = 'invalid_parameter_value';
  end if;
  -- R138: each file names an entry, an index (a clean label of 50 characters at most) and, when
  -- given, hours to a tenth; one file per entry and index.
  if p_target = 'deposit' and (exists (
      select 1 from jsonb_array_elements(p_files) e
      where jsonb_typeof(e -> 'deposit') is distinct from 'object'
        or jsonb_typeof(e -> 'deposit' -> 'entry_id') is distinct from 'string'
        or (e -> 'deposit' ->> 'entry_id')
          !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or jsonb_typeof(e -> 'deposit' -> 'index') is distinct from 'string'
        or not coalesce(public.clean_label(btrim(e -> 'deposit' ->> 'index'), 50), false)
        or (e -> 'deposit' ? 'hours' and jsonb_typeof(e -> 'deposit' -> 'hours')
          not in ('number', 'null'))
        or exists (select 1 from jsonb_object_keys(e -> 'deposit') k
          where k not in ('entry_id', 'index', 'hours')))
    or exists (
      select 1 from jsonb_array_elements(p_files) e
      where jsonb_typeof(e -> 'deposit' -> 'hours') = 'number'
        and ((e -> 'deposit' ->> 'hours')::numeric not between 0 and 10000
          or (e -> 'deposit' ->> 'hours')::numeric
            <> round((e -> 'deposit' ->> 'hours')::numeric, 1)))
    or (select count(*) <> count(distinct (lower(e -> 'deposit' ->> 'entry_id'),
          btrim(e -> 'deposit' ->> 'index')))
        from jsonb_array_elements(p_files) e))
  then
    raise exception 'each deposit names an entry, an index and hours to a tenth, once'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_target = 'deposit' then
    -- R12's right, entry by entry: the person's party produces it, in their packages, in this
    -- project, and it awaits an index.
    for v_entry in
      select distinct (e -> 'deposit' ->> 'entry_id')::uuid from jsonb_array_elements(p_files) e
    loop
      if public.require_entry_office(v_entry) is distinct from p_project_id then
        raise exception 'project % not found', p_project_id
          using errcode = 'insufficient_privilege';
      end if;
      if (select s.step from public.register_entry_state s where s.entry_id = v_entry)
        is distinct from 'drafting' then
        raise exception 'entry % is not awaiting an index', v_entry using errcode = 'AR005';
      end if;
    end loop;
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
  -- The manifest as written here, in order: a second opening of the same one resumes. A deposit's
  -- names are part of it (concat_ws leaves out the null of the other targets).
  select encode(sha256(convert_to(string_agg(concat_ws(e'\t', o - 1, e ->> 'path', e ->> 'size',
      e ->> 'sha256', coalesce((e -> 'hint')::text, ''), (e -> 'deposit')::text), e'\n'
      order by o), 'UTF8')), 'hex')
    into v_digest
  from jsonb_array_elements(p_files) with ordinality as x (e, o);

  perform pg_advisory_xact_lock(726216, hashtext(auth.uid()::text || p_project_id::text));
  select b.id into v_batch
  from public.upload_batch b
  where b.project_id = p_project_id and b.created_by = auth.uid() and b.kind = p_kind
    and b.target = p_target
    and b.manifest_sha256 = v_digest and b.created_at >= now() - public.upload_ttl()
    and not exists (select 1 from public.upload_batch_purge p where p.batch_id = b.id)
    -- A batch whose every file is staged or refused is done: the same files again open a new
    -- one, as a new drop did. A tender or deposit batch is done once every file is received,
    -- skipped or refused: its files wait on their screen.
    and exists (
      select 1 from public.upload_file f
      where f.batch_id = b.id
        and not exists (select 1 from public.upload_file_staged s
          where s.batch_id = f.batch_id and s.ordinal = f.ordinal)
        and not exists (select 1 from public.upload_file_end e
          where e.batch_id = f.batch_id and e.ordinal = f.ordinal
            and (e.refusal is not null or b.target <> 'intake'))
        and (b.target = 'intake' or f.skip is null))
  order by b.seq desc
  limit 1;
  if v_batch is not null then
    return query select v_batch, true;
    return;
  end if;

  if p_kind = 'batch' then
    perform pg_advisory_xact_lock(726218, hashtext(auth.uid()::text));
    if exists (
      select 1 from public.upload_person_limits() l,
        lateral (
          select coalesce(sum(b.declared_files), 0) as files,
            coalesce(sum(b.declared_bytes), 0) as bytes
          from public.upload_batch b
          where b.created_by = auth.uid() and b.kind = 'batch'
            and b.created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'
        ) d
      where d.files + v_count > l.files_per_day or d.bytes + v_bytes > l.bytes_per_day
    ) then
      raise exception 'the day''s uploads are used up' using errcode = 'AR255';
    end if;
  end if;
  insert into public.upload_batch (project_id, kind, created_by, manifest_sha256, declared_files,
    declared_bytes, part_bytes, api_token_id, target)
  values (p_project_id, p_kind, auth.uid(), v_digest, v_count, v_bytes, 8388608,
    nullif((select auth.jwt()) ->> 'axr_api_token', '')::uuid, p_target)
  returning id into v_batch;
  insert into public.upload_file (project_id, batch_id, ordinal, path, byte_size, sha256, skip,
    hint, entry_id, index_label, declared_hours)
  select p_project_id, v_batch, (x.o - 1)::integer, x.e ->> 'path', (x.e ->> 'size')::bigint,
    x.e ->> 'sha256',
    case
      when (x.e ->> 'size')::bigint > v_file_max then 'too_large'::public.upload_skip
      -- Only among the documents the caller reads in this project: the answer tells nothing of
      -- a file held elsewhere on the server.
      when p_target = 'intake' and exists (
        select 1 from public.document d
        where d.project_id = p_project_id and d.sha256 = x.e ->> 'sha256'
          and public.can_read_document(d.id)
      ) then 'known'::public.upload_skip
      -- R137: only a piece of this project's tender file, which the caller writes; a piece of the
      -- contract baseline with the same bytes is no answer (a tender piece may repeat one).
      when p_target = 'tender' and exists (
        select 1 from public.tender_piece t
        where t.project_id = p_project_id and t.sha256 = x.e ->> 'sha256'
      ) then 'known'::public.upload_skip
    end,
    nullif(x.e -> 'hint', 'null'::jsonb),
    (x.e -> 'deposit' ->> 'entry_id')::uuid,
    btrim(x.e -> 'deposit' ->> 'index'),
    (x.e -> 'deposit' ->> 'hours')::numeric
  from jsonb_array_elements(p_files) with ordinality as x (e, o);
  return query select v_batch, false;
end;
$$;
revoke execute on function public.open_upload_batch(uuid, public.upload_kind, jsonb,
  public.upload_target) from public, anon, authenticated, service_role;
grant execute on function public.open_upload_batch(uuid, public.upload_kind, jsonb,
  public.upload_target) to authenticated;

-- 8. Only R8's intake stages; a tender or deposit batch ends once its files are received -----------

drop function if exists pg_temp.patch(text, text, text);
create function pg_temp.patch(p_signature text, p_old text, p_new text)
returns void language plpgsql as $$
declare
  v_def text := pg_get_functiondef(p_signature::regprocedure);
begin
  if (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old) <> 1 then
    raise exception '%: expected the patched text once', p_signature;
  end if;
  execute replace(v_def, p_old, p_new);
end;
$$;

select pg_temp.patch(
  'public.stage_upload_slice(uuid, integer[], jsonb)',
  $o$  perform public.require_importer(v_batch.project_id, 'contract_piece');$o$,
  $n$  perform public.require_importer(v_batch.project_id, 'contract_piece');
  -- R137, R138: a tender or deposit batch never reaches R8's intake.
  if v_batch.target <> 'intake' then
    raise exception 'this batch is not staged into the import screen' using errcode = 'AR252';
  end if;$n$);

-- The import screen's counts and gaps: R8's batches only. A tender batch's paths are read by the
-- person who sent it, never by another member of the project.
select pg_temp.patch(
  'public.upload_batch_summary(uuid)',
  $o$  where b.id = p_batch_id
$o$,
  $n$  where b.id = p_batch_id and b.target = 'intake'
$n$);

select pg_temp.patch(
  'public.record_upload_batch_end()',
  $o$          and not exists (select 1 from public.upload_file_end e
            where e.batch_id = f.batch_id and e.ordinal = f.ordinal and e.refusal is not null))$o$,
  $n$          and not exists (select 1 from public.upload_file_end e
            where e.batch_id = f.batch_id and e.ordinal = f.ordinal and e.refusal is not null)
          -- R137, R138: a file of a tender or deposit batch is done once received or skipped.
          and not exists (select 1 from public.upload_batch b
            where b.id = f.batch_id and b.target <> 'intake'
              and (f.skip is not null or exists (select 1 from public.upload_file_end e
                where e.batch_id = f.batch_id and e.ordinal = f.ordinal))))$n$);

-- Where each file stands: a design office's own deposit batch too.
select pg_temp.patch(
  'public.upload_batch_files(uuid)',
  $o$    and (select public.require_aal2()) and public.is_member(b.project_id)$o$,
  $n$    and (select public.require_aal2()) and (public.is_member(b.project_id)
      or (b.target = 'deposit' and public.access_level(b.project_id) = 'external'))$n$);

drop function pg_temp.patch(text, text, text);

-- 9. What waits on the tender screen (R137) ----------------------------------------------------------

/**
 * The files the caller sent for the project's tender file through the API, received, in a batch
 * still open and not yet pieces of it, for the tender screen of a person who writes the tender
 * file. Never for an API session, never another person's files.
 */
create function public.tender_uploads_waiting(p_project_id uuid)
returns table (batch_id uuid, ordinal integer, path text, byte_size bigint, sha256 text,
  token_name text, sent_at timestamptz, expires_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if public.is_api_session() or not public.writes_tender(p_project_id) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  return query
  select b.id, f.ordinal, f.path, f.byte_size, f.sha256,
    (select t.name from public.api_token t where t.id = b.api_token_id),
    b.created_at, b.created_at + public.upload_ttl()
  from public.upload_batch b
  join public.upload_file f on f.batch_id = b.id
  join public.upload_file_end e
    on e.batch_id = f.batch_id and e.ordinal = f.ordinal and e.refusal is null
  where b.project_id = p_project_id and b.target = 'tender'
    and b.created_by = auth.uid()
    and b.created_at >= now() - public.upload_ttl()
    and not exists (select 1 from public.upload_batch_purge p where p.batch_id = b.id)
    and not exists (select 1 from public.tender_piece t
      where t.project_id = p_project_id and t.sha256 = f.sha256)
  order by b.seq, f.ordinal;
end;
$$;
revoke execute on function public.tender_uploads_waiting(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.tender_uploads_waiting(uuid) to authenticated;

-- 10. What waits on the office screen, and the deposit (R138) ---------------------------------------

/**
 * The files the caller sent for deposits in the project through the API, received, in a batch
 * still open, not yet deposited, with the entry and index they name; one file when a batch and an
 * ordinal are given. For the office screen of the design office's own account; never for an API
 * session. The right to read an entry is asked once per entry, not once per file: a person may
 * hold thousands of files waiting for a few entries.
 */
create function public.deposits_waiting(p_project_id uuid, p_batch_id uuid default null,
  p_ordinal integer default null)
returns table (batch_id uuid, ordinal integer, path text, byte_size bigint, sha256 text,
  entry_id uuid, index_label text, declared_hours numeric, token_name text, sent_at timestamptz,
  expires_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if public.is_api_session() then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  return query
  with waiting as materialized (
    select b.id as batch_id, b.seq, b.created_at, b.api_token_id, f.ordinal, f.path, f.byte_size,
      f.sha256, f.entry_id, f.index_label, f.declared_hours
    from public.upload_batch b
    join public.upload_file f on f.batch_id = b.id
    join public.upload_file_end e
      on e.batch_id = f.batch_id and e.ordinal = f.ordinal and e.refusal is null
    where b.project_id = p_project_id and b.target = 'deposit'
      and b.created_by = auth.uid()
      and b.created_at >= now() - public.upload_ttl()
      and (p_batch_id is null or b.id = p_batch_id)
      and (p_ordinal is null or f.ordinal = p_ordinal)
      and not exists (select 1 from public.upload_batch_purge p where p.batch_id = b.id)
      and not exists (select 1 from public.upload_file_deposit d
        where d.batch_id = f.batch_id and d.ordinal = f.ordinal)
  ), entries as materialized (
    -- Apart, so that the planner cannot move the right's check below the distinct.
    select distinct w.entry_id from waiting w
  ), readable as materialized (
    select x.entry_id from entries x where coalesce(public.can_read_entry(x.entry_id), false)
  )
  select w.batch_id, w.ordinal, w.path, w.byte_size, w.sha256, w.entry_id, w.index_label,
    w.declared_hours, (select t.name from public.api_token t where t.id = w.api_token_id),
    w.created_at, w.created_at + public.upload_ttl()
  from waiting w
  where w.entry_id in (select r.entry_id from readable r)
  order by w.seq, w.ordinal;
end;
$$;
revoke execute on function public.deposits_waiting(uuid, uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.deposits_waiting(uuid, uuid, integer) to authenticated;

/**
 * Deposits a file the caller sent through the API, as the index its manifest named, by R12's own
 * `deposit_index_file`, from the caller's own session (never an API session). The server stored
 * the bytes under their digest in the project's documents first, after checking them against the
 * declared hash. Answers the index file.
 */
create function public.deposit_uploaded_file(p_batch_id uuid, p_ordinal integer)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_batch public.upload_batch;
  v_file public.upload_file;
  v_id uuid;
begin
  perform public.require_aal2();
  if public.is_api_session() then
    raise exception 'a person deposits on the office screen' using errcode = 'insufficient_privilege';
  end if;
  select * into v_batch from public.upload_batch b where b.id = p_batch_id;
  if v_batch.id is null or v_batch.created_by is distinct from auth.uid()
    or v_batch.target is distinct from 'deposit' then
    raise exception 'batch % not found', p_batch_id using errcode = 'insufficient_privilege';
  end if;
  if v_batch.created_at < now() - public.upload_ttl()
    or exists (select 1 from public.upload_batch_purge p where p.batch_id = v_batch.id) then
    raise exception 'the batch is no longer open' using errcode = 'AR251';
  end if;
  perform pg_advisory_xact_lock(726215, hashtext(v_batch.id::text));
  select * into v_file from public.upload_file f
  where f.batch_id = v_batch.id and f.ordinal = p_ordinal;
  if v_file.batch_id is null or v_file.entry_id is null or not exists (
      select 1 from public.upload_file_end e
      where e.batch_id = v_batch.id and e.ordinal = p_ordinal and e.refusal is null)
    or exists (select 1 from public.upload_file_deposit d
      where d.batch_id = v_batch.id and d.ordinal = p_ordinal) then
    raise exception 'this file is not waiting to be deposited' using errcode = 'AR252';
  end if;
  -- R12's checks, all of them: the entry is the office's, awaits an index, the index is new, the
  -- hours only under an accepted clause.
  v_id := public.deposit_index_file(v_file.entry_id, v_file.index_label,
    coalesce(nullif(btrim(left(regexp_replace(v_file.path, '^.*/', ''), 255)), ''), 'index'),
    v_file.sha256, v_file.byte_size, v_file.declared_hours);
  insert into public.upload_file_deposit (project_id, batch_id, ordinal, index_file_id)
  values (v_batch.project_id, v_batch.id, p_ordinal, v_id);
  return v_id;
end;
$$;
revoke execute on function public.deposit_uploaded_file(uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.deposit_uploaded_file(uuid, integer) to authenticated;
