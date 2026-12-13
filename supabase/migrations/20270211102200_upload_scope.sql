-- R127: uploads through the API.
--
-- A second deployment setting, off by default and apart from the API's own switch (R119), lets a
-- token of scope `upload` open batches of kind `batch` (R126), send their parts, close their files
-- and stage them in R8's intake, where a person confirms them on the screen. Such a token lists its
-- projects and lives 30 days at most. Rights are the screen's: R8's importer role on the project
-- (`require_importer(project, 'contract_piece')`), so an external design office's account, which
-- never imports into the contract baseline, opens no batch. An API session gains exactly the four
-- writes of a batch; confirmation and every other write stay refused (migration
-- 20270211100800); the API reaches no tender table.

-- 1. The deployment's switch -------------------------------------------------------------------

create table public.upload_setting (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  enabled boolean not null,
  operator_name text not null check (char_length(btrim(operator_name)) between 1 and 200),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);
create trigger upload_setting_refuse_update before update on public.upload_setting
  for each row execute function public.refuse_update();
create trigger upload_setting_refuse_delete before delete on public.upload_setting
  for each row execute function public.audit_refuse_delete();
create trigger upload_setting_refuse_truncate before truncate on public.upload_setting
  for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.upload_setting
  for each row execute function public.audit_row();
-- Read and written only through the functions below: no policy opens it to a client.
alter table public.upload_setting enable row level security;
create policy second_factor on public.upload_setting as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
revoke all on public.upload_setting from anon, authenticated, service_role;
revoke all on sequence public.upload_setting_seq_seq from anon, authenticated, service_role;

/** Whether uploads through the API are on: the latest row, off when none. */
create function public.upload_api_enabled() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.enabled from public.upload_setting s order by s.seq desc limit 1),
    false);
$$;
revoke execute on function public.upload_api_enabled() from public, anon, authenticated,
  service_role;
grant execute on function public.upload_api_enabled() to anon, authenticated, service_role;

/** A deployment administrator turns uploads through the API on or off; never from an API session. */
create function public.set_upload_api_enabled(p_enabled boolean, p_operator_name text)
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
    raise exception 'uploads through the API are turned on by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  if p_enabled is null then
    raise exception 'on or off' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(726217);
  insert into public.upload_setting (enabled, operator_name, created_by)
  values (p_enabled, btrim(p_operator_name), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.set_upload_api_enabled(boolean, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_upload_api_enabled(boolean, text) to authenticated;

-- 2. The tokens ------------------------------------------------------------------------------------

-- A token that uploads names its projects and lives 30 days at most.
alter table public.api_token add constraint api_token_upload_bounded check (
  not ('upload' = any (scopes))
  or (project_ids is not null and expires_at <= created_at + interval '30 days'));

/** Whether this API session's token holds the scope `upload` while uploads are on. */
create function public.api_session_uploads() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.upload_api_enabled() and coalesce((
    select 'upload' = any (t.scopes) from public.api_token t
    where t.id = nullif((select auth.jwt()) ->> 'axr_api_token', '')::uuid
  ), false);
$$;
revoke execute on function public.api_session_uploads() from public, anon;
grant execute on function public.api_session_uploads() to authenticated, service_role;

-- The token that opened a batch, null on the screen.
alter table public.upload_batch add column api_token_id uuid references public.api_token (id);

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
  'public.create_api_token(text, public.api_scope[], uuid[], integer)',
  $o$  if p_project_ids is not null then
    if cardinality(p_project_ids) not between 1 and 50 then$o$,
  $n$  -- R127: an upload token while uploads are on, for listed projects, 30 days at most.
  if 'upload' = any (p_scopes) then
    if not public.upload_api_enabled() then
      raise exception 'uploads through the API are off' using errcode = 'AR254';
    end if;
    if p_project_ids is null then
      raise exception 'an upload token lists its projects' using errcode = 'AR247';
    end if;
    if p_days > 30 then
      raise exception 'an upload token lives 1 to 30 days' using errcode = 'invalid_parameter_value';
    end if;
  end if;
  if p_project_ids is not null then
    if cardinality(p_project_ids) not between 1 and 50 then$n$);

-- 3. What an API session may write -----------------------------------------------------------------

-- Besides reads, its call's start and the two writes of R121: the four writes of a batch, with a
-- token of scope `upload` while uploads are on. Each function checks the rest (below).
select pg_temp.patch(
  'public.api_request_writes_allowed()',
  $o$      and public.api_session_analyses());$o$,
  $n$      and public.api_session_analyses())
    or (current_setting('request.method', true) = 'POST'
      and current_setting('request.path', true) in ('/rpc/open_upload_batch',
        '/rpc/record_upload_part', '/rpc/close_upload_file', '/rpc/stage_upload_slice')
      and public.api_session_uploads());$n$);

-- An API session reaches only batches of kind `batch`, of its token's projects, with the scope
-- `upload` while uploads are on; R8's importer role is checked for everyone, as before.
select pg_temp.patch(
  'public.upload_batch_of_caller(uuid, boolean)',
  $o$    or public.is_api_session()
$o$,
  $n$    or (public.is_api_session() and (v_batch.kind <> 'batch'
      or not public.api_session_uploads() or not public.api_reaches(v_batch.project_id)))
$n$);

select pg_temp.patch(
  'public.open_upload_batch(uuid, public.upload_kind, jsonb)',
  $o$  -- R127 opens batches to an API session with the scope `upload`; nothing before.
  if public.is_api_session() then$o$,
  $n$  -- R127: an API session opens a batch (never a screen's drop) in its token's projects.
  if public.is_api_session() and (p_kind is distinct from 'batch'
    or not public.api_session_uploads() or not public.api_reaches(p_project_id)) then$n$);

select pg_temp.patch(
  'public.open_upload_batch(uuid, public.upload_kind, jsonb)',
  $o$  insert into public.upload_batch (project_id, kind, created_by, manifest_sha256, declared_files,
    declared_bytes, part_bytes)
  values (p_project_id, p_kind, auth.uid(), v_digest, v_count, v_bytes, 8388608)$o$,
  $n$  insert into public.upload_batch (project_id, kind, created_by, manifest_sha256, declared_files,
    declared_bytes, part_bytes, api_token_id)
  values (p_project_id, p_kind, auth.uid(), v_digest, v_count, v_bytes, 8388608,
    nullif((select auth.jwt()) ->> 'axr_api_token', '')::uuid)$n$);

drop function pg_temp.patch(text, text, text);

-- 4. What the import screen shows of a batch -------------------------------------------------------

/**
 * A batch's counts and gaps for the import screen (invariant 5): the files declared, those staged,
 * whether every file is staged or refused, whether its bytes were purged, the name of the token
 * that sent it (null on the screen), and every declared file that will not reach the screen, with
 * why. Read by any member of the project with full access, as the batch's staged rows are, not
 * only by the person who sent it.
 */
create function public.upload_batch_summary(p_batch_id uuid)
returns table (kind public.upload_kind, declared_files integer, staged integer, complete boolean,
  purged boolean, token_name text, gaps jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  return query
  select b.kind, b.declared_files,
    (select count(*) from public.upload_file_staged s where s.batch_id = b.id)::integer,
    not exists (
      select 1 from public.upload_file f
      where f.batch_id = b.id
        and not exists (select 1 from public.upload_file_staged s
          where s.batch_id = f.batch_id and s.ordinal = f.ordinal)
        and not exists (select 1 from public.upload_file_end e
          where e.batch_id = f.batch_id and e.ordinal = f.ordinal and e.refusal is not null)),
    exists (select 1 from public.upload_batch_purge p where p.batch_id = b.id),
    (select t.name from public.api_token t where t.id = b.api_token_id),
    coalesce((
      select jsonb_agg(jsonb_build_object('ordinal', g.ordinal, 'path', g.path, 'reason', g.reason)
        order by g.ordinal)
      from (
        select f.ordinal, f.path,
          case
            when f.skip = 'too_large' then 'tooLarge'
            when e.refusal = 'hash_mismatch' then 'hashMismatch'
            when e.refusal = 'parts_missing' then 'partsMissing'
            when f.skip is null and e.batch_id is null then 'notReceived'
            when s.batch_id is not null and s.intake_rows = 0 then 'nothingInside'
          end as reason
        from public.upload_file f
        left join public.upload_file_end e on e.batch_id = f.batch_id and e.ordinal = f.ordinal
        left join public.upload_file_staged s
          on s.batch_id = f.batch_id and s.ordinal = f.ordinal
        where f.batch_id = b.id
      ) g
      where g.reason is not null), '[]'::jsonb)
  from public.upload_batch b
  where b.id = p_batch_id
    and (b.created_by = auth.uid() or public.access_level(b.project_id) = 'full')
    and public.api_reaches(b.project_id);
end;
$$;
revoke execute on function public.upload_batch_summary(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.upload_batch_summary(uuid) to authenticated;

/**
 * Whether the caller may still act on the batch (its own, open, of a project they may stage
 * into, through the API only a `batch` of its token's projects with uploads on): else the same
 * refusal as the writes. Called before the server stores any byte for the batch.
 */
create function public.upload_batch_open(p_batch_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  perform public.upload_batch_of_caller(p_batch_id);
  return true;
end;
$$;
revoke execute on function public.upload_batch_open(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.upload_batch_open(uuid) to authenticated;
