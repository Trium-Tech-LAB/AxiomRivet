-- R2 (docs/ROADMAP.md, step 30 of docs/PLAN-v2.md): the second factor.
--
-- Every account signs in with a password and a TOTP factor (Supabase Auth's own MFA). The
-- database refuses any session below `aal2`:
--   1. a restrictive policy on every table under row-level security, and on Storage objects, so a
--      read or a write by an `aal1` session raises 42501 (a read that would find no row returns
--      none);
--   2. the helpers every security-definer function goes through (owns_project, is_member,
--      has_role, my_roles, is_deployment_admin, hence require_role and may_audit) raise the same
--      error first, and the one function that reads auth.uid() without them checks it itself.
-- The service role and the database owner carry no user id and are not affected: the server
-- uses the service role only after a call made with the user's own session (docs/DEPLOY.md).
-- A new table or function must keep this: tests/db/second-factor-migration.test.ts fails on a
-- table without the policy or an exposed security-definer function that skips the check.
--
-- Two deployment-administrator actions are recorded in the audit chain before the server makes
-- them through the Auth admin API: disabling an account and resetting its second factor. Both
-- end the account's sessions here, so a stolen session cannot enrol a new factor after a reset.
--
-- Auth accepts a TOTP code again within its validity window, and counts attempts per IP address,
-- which behind the application is the server's own: the application claims each code here first,
-- refusing a code already used on the factor and more than ten attempts in five minutes or thirty
-- in a day.

create function public.require_aal2() returns boolean
language plpgsql stable set search_path = '' as $$
begin
  if auth.uid() is not null and (auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'a second factor is required' using errcode = 'insufficient_privilege';
  end if;
  return true;
end;
$$;

-- 1. Every table under row-level security, and Storage objects. The sub-select runs the check
-- once per statement.
do $$
declare
  t record;
begin
  for t in
    select c.oid::regclass as rel from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
  loop
    execute format('create policy second_factor on %s as restrictive for all to authenticated '
      'using ((select public.require_aal2())) with check ((select public.require_aal2()))', t.rel);
  end loop;
end;
$$;
create policy second_factor on storage.objects as restrictive for all to authenticated
using ((select public.require_aal2())) with check ((select public.require_aal2()));

-- 2. The helpers raise before they read; a SQL function runs its statements in order.
create or replace function public.owns_project(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select exists (
    select 1 from public.project p where p.id = p_project_id and p.owner_id = (select auth.uid())
  );
$$;

create or replace function public.is_member(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select public.owns_project(p_project_id) or exists (
    select 1 from public.project_member m
    where m.project_id = p_project_id and m.user_id = (select auth.uid())
  );
$$;

create or replace function public.has_role(p_project_id uuid, p_roles public.project_role[])
returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select exists (
    select 1 from public.project_member m
    where m.project_id = p_project_id and m.user_id = (select auth.uid()) and m.role = any (p_roles)
  );
$$;

create or replace function public.my_roles(p_project_id uuid) returns public.project_role[]
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce(array_agg(m.role order by m.role), '{}')
  from public.project_member m
  where m.project_id = p_project_id and m.user_id = (select auth.uid());
$$;

create or replace function public.is_deployment_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select g.action = 'grant' from public.deployment_admin_grant g
    where g.user_id = auth.uid() order by g.seq desc limit 1
  ), false);
$$;

create or replace function public.decide_validation(
  p_kind public.subject_kind,
  p_key text,
  p_version integer,
  p_status public.validation_status,
  p_scope text default null,
  p_basis text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_grant public.validator_grant;
  v_subject public.validation_subject;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'a validation is declared by an authenticated person'
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_aal2();
  select * into v_grant from public.validator_grant g where g.user_id = v_uid
  order by g.seq desc limit 1;
  if v_grant.seq is null or v_grant.action <> 'grant' then
    raise exception 'this account holds no validator role' using errcode = 'insufficient_privilege';
  end if;
  select * into v_subject from public.validation_subject s
  where s.kind = p_kind and s.key = p_key and s.version = p_version;
  if v_subject.key is null then
    raise exception 'unknown subject %/%/%', p_kind, p_key, p_version
      using errcode = 'foreign_key_violation';
  end if;
  if v_subject.fire_safety and not v_grant.fire_safety then
    raise exception 'a fire safety rule is decided by a validator granted fire safety'
      using errcode = 'insufficient_privilege';
  end if;
  insert into public.validation_decision (kind, key, version, status, scope, basis, decided_by,
    decider_name)
  values (p_kind, p_key, p_version, p_status, nullif(btrim(p_scope), ''),
    nullif(btrim(p_basis), ''), v_uid, v_grant.display_name)
  returning id into v_id;
  return v_id;
end;
$$;

-- Account actions of a deployment administrator, insert-only, in the audit chain.
create type public.account_action_kind as enum ('disable', 'reset_factor');

create table public.account_action (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  user_id uuid not null references auth.users (id),
  action public.account_action_kind not null,
  actor_id uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

create trigger account_action_refuse_update before update on public.account_action
for each row execute function public.refuse_update();
create trigger account_action_refuse_delete before delete on public.account_action
for each row execute function public.audit_refuse_delete();
create trigger account_action_refuse_truncate before truncate on public.account_action
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.account_action
for each row execute function public.audit_row();

/**
 * Records the action, then ends the account's sessions (their refresh tokens go with them). The
 * server makes the change itself through the Auth admin API only once this returned.
 */
create function public.record_account_action(
  p_user_id uuid,
  p_action public.account_action_kind
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not public.is_deployment_admin() then
    raise exception 'this action needs a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  if p_user_id is null or p_user_id = auth.uid() then
    raise exception 'an administrator acts on another account'
      using errcode = 'insufficient_privilege';
  end if;
  insert into public.account_action (user_id, action, actor_id)
  values (p_user_id, p_action, auth.uid())
  returning id into v_id;
  delete from auth.sessions s where s.user_id = p_user_id;
  return v_id;
end;
$$;

-- TOTP codes the application has passed on to Auth, kept a day: a code counts as used for five
-- minutes (Auth accepts a code for 30 seconds on either side of its own), and every claim counts
-- towards the attempt limits.
create table public.totp_code_use (
  seq bigint generated always as identity primary key,
  factor_id uuid not null,
  code text not null check (code ~ '^[0-9]{6}$'),
  used_at timestamptz not null default now()
);
create index totp_code_use_factor_idx on public.totp_code_use (factor_id, used_at);

/**
 * Claims a code for one of the caller's own factors before it is verified. False: the code was
 * used in the last five minutes. Raises AR020 beyond ten claims on the factor in five minutes or
 * thirty in a day: guessing a code then takes years, and a password holder can at worst lock the
 * factor for a day. Callable at `aal1`: it is how a session reaches `aal2`.
 */
create function public.claim_totp_code(p_factor_id uuid, p_code text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from auth.mfa_factors f where f.id = p_factor_id and f.user_id = auth.uid()
  ) then
    raise exception 'not a factor of this account' using errcode = 'insufficient_privilege';
  end if;
  perform pg_advisory_xact_lock(726176, hashtext(p_factor_id::text));
  delete from public.totp_code_use u
  where u.factor_id = p_factor_id and u.used_at < now() - interval '1 day';
  if (select count(*) from public.totp_code_use u where u.factor_id = p_factor_id
      and u.used_at >= now() - interval '5 minutes') >= 10
    or (select count(*) from public.totp_code_use u where u.factor_id = p_factor_id) >= 30 then
    raise exception 'too many attempts on this factor' using errcode = 'AR020';
  end if;
  if exists (select 1 from public.totp_code_use u where u.factor_id = p_factor_id
      and u.code = p_code and u.used_at >= now() - interval '5 minutes') then
    return false;
  end if;
  insert into public.totp_code_use (factor_id, code) values (p_factor_id, p_code);
  return true;
end;
$$;

-- Privileges: no direct access to the new tables; everything goes through the functions.
revoke all on public.account_action, public.totp_code_use
  from public, anon, authenticated, service_role;
revoke all on sequence public.account_action_seq_seq, public.totp_code_use_seq_seq
  from public, anon, authenticated, service_role;
alter table public.account_action enable row level security;
alter table public.totp_code_use enable row level security;
create policy second_factor on public.account_action as restrictive for all to authenticated
using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy second_factor on public.totp_code_use as restrictive for all to authenticated
using ((select public.require_aal2())) with check ((select public.require_aal2()));

revoke execute on function public.require_aal2, public.record_account_action,
  public.claim_totp_code from public, anon, authenticated, service_role;
grant execute on function public.require_aal2, public.record_account_action,
  public.claim_totp_code to authenticated;
