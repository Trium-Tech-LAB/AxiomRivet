-- The API reserved to the server's administrators (maintainer, 2026-12-13).
--
-- A third deployment setting beside the API's switch (R119) and the switch of uploads (R127):
-- whether the members of the deployment, and not only its administrators, may hold API tokens.
-- Off by default: until an administrator opens the API to the members, only a deployment
-- administrator creates a token, and only an administrator's token lives. A token records whether
-- an administrator made it. An administrator's token lives while its person is one and has not
-- been withdrawn since it was made; a member's token lives while the members are allowed, if they
-- were when it was made and have been without a break since. A token that stopped never answers
-- again: closing the API to the members ends their tokens for good, as turning the API off does,
-- and withdrawing an administrator ends theirs, whatever is granted or opened afterwards. AR258:
-- the API is reserved to the server's administrators.
--
-- The daily cap of R123 (analyses and reads' model calls) no longer binds a deployment
-- administrator, who sets it for the others; the cap per minute and the upload limits of R129
-- still apply to everyone. Rights stay the screens': row-level security decides what a token
-- reads and writes, an administrator's included.

-- 1. The setting ------------------------------------------------------------------------------------

create table public.api_member_setting (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  members_allowed boolean not null,
  operator_name text not null check (char_length(btrim(operator_name)) between 1 and 200),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);
create trigger api_member_setting_refuse_update before update on public.api_member_setting
  for each row execute function public.refuse_update();
create trigger api_member_setting_refuse_delete before delete on public.api_member_setting
  for each row execute function public.audit_refuse_delete();
create trigger api_member_setting_refuse_truncate before truncate on public.api_member_setting
  for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.api_member_setting
  for each row execute function public.audit_row();
-- Read and written only through the functions below: no policy opens it to a client.
alter table public.api_member_setting enable row level security;
create policy second_factor on public.api_member_setting as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
revoke all on public.api_member_setting from anon, authenticated, service_role;
revoke all on sequence public.api_member_setting_seq_seq from anon, authenticated, service_role;

/** Whether the members, and not only the administrators, may hold API tokens: off when no row. */
create function public.api_members_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select s.members_allowed from public.api_member_setting s order by s.seq desc limit 1), false);
$$;
revoke execute on function public.api_members_allowed() from public, anon, authenticated,
  service_role;
grant execute on function public.api_members_allowed() to authenticated, service_role;

/** A deployment administrator opens the API to the members or keeps it to administrators. */
create function public.set_api_members_allowed(p_allowed boolean, p_operator_name text)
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
    raise exception 'the API is opened to the members by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  if p_allowed is null then
    raise exception 'allowed or not' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(726218);
  insert into public.api_member_setting (members_allowed, operator_name, created_by)
  values (p_allowed, btrim(p_operator_name), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.set_api_members_allowed(boolean, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_api_members_allowed(boolean, text) to authenticated;

/**
 * Whether a given person is a deployment administrator now: the latest grant or revocation.
 * Not exposed: read by the functions below for a token's owner, who is not the caller when the
 * server's own client records a model call.
 */
create function public.deployment_admin_of(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select g.action = 'grant' from public.deployment_admin_grant g
    where g.user_id = p_user order by g.seq desc limit 1
  ), false);
$$;
revoke execute on function public.deployment_admin_of(uuid)
  from public, anon, authenticated, service_role;

-- 2. Who holds a token ---------------------------------------------------------------------------------

-- Whether a deployment administrator made the token; tokens made before this migration were made
-- under no reservation and count as members' tokens, which no setting allowed: they stop for good.
alter table public.api_token add column made_by_admin boolean not null default false;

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

-- AR258: the API is reserved to the server's administrators.
select pg_temp.patch(
  'public.create_api_token(text, public.api_scope[], uuid[], integer)',
  $o$    raise exception 'the API is off' using errcode = 'AR245';
  end if;$o$,
  $n$    raise exception 'the API is off' using errcode = 'AR245';
  end if;
  if not public.api_members_allowed() and not public.is_deployment_admin() then
    raise exception 'the API is reserved to the server administrators' using errcode = 'AR258';
  end if;$n$);
select pg_temp.patch(
  'public.create_api_token(text, public.api_scope[], uuid[], integer)',
  $o$  insert into public.api_token (user_id, name, prefix, hash, scopes, project_ids, created_aal,
    expires_at)
  values (v_user, btrim(p_name), v_prefix, extensions.digest(v_token, 'sha256'),
    p_scopes, p_project_ids, coalesce((select auth.jwt()) ->> 'aal', 'aal1'), v_expires)$o$,
  $n$  insert into public.api_token (user_id, name, prefix, hash, scopes, project_ids, created_aal,
    expires_at, made_by_admin)
  values (v_user, btrim(p_name), v_prefix, extensions.digest(v_token, 'sha256'),
    p_scopes, p_project_ids, coalesce((select auth.jwt()) ->> 'aal', 'aal1'), v_expires,
    public.is_deployment_admin())$n$);

select pg_temp.patch(
  'public.api_token_live(uuid)',
  $o$      and (not public.second_factor_required() or ($o$,
  $n$      -- An administrator's token, while its person is one and was not withdrawn since; a
      -- member's, while the members are allowed, if they were when it was made and have been
      -- since. A row of the same instant as the token counts against it (fails closed).
      and (
        (t.made_by_admin and public.deployment_admin_of(t.user_id)
          and not exists (
            select 1 from public.deployment_admin_grant g
            where g.user_id = t.user_id and g.action = 'revoke' and g.created_at >= t.created_at))
        or (not t.made_by_admin and public.api_members_allowed()
          and coalesce((
            select m.members_allowed from public.api_member_setting m
            where m.created_at < t.created_at order by m.seq desc limit 1), false)
          and not exists (
            select 1 from public.api_member_setting m
            where not m.members_allowed and m.created_at >= t.created_at)))
      and (not public.second_factor_required() or ($n$);

-- 3. The daily cap binds the members only ---------------------------------------------------------------

select pg_temp.patch(
  'public.api_call_begin(text, public.api_scope, uuid)',
  $o$  elsif p_scope = 'analyse' and public.api_session_analyses() and v_used >= v_daily then$o$,
  $n$  elsif p_scope = 'analyse' and public.api_session_analyses() and v_used >= v_daily
    and not public.deployment_admin_of(v_user) then$n$);
select pg_temp.patch(
  'public.api_call_begin(text, public.api_scope, uuid)',
  $o$v_refused is null and v_used < v_daily;$o$,
  $n$v_refused is null
    and (v_used < v_daily or public.deployment_admin_of(v_user));$n$);
select pg_temp.patch(
  'public.api_call_spend(uuid)',
  $o$  if public.api_day_used(v_user, v_day, v_daily) >= v_daily then$o$,
  $n$  if not public.deployment_admin_of(v_user)
    and public.api_day_used(v_user, v_day, v_daily) >= v_daily then$n$);
