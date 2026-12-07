-- The second factor of R2 as an operator setting: required by default, and turned off or on
-- again by the server's operator alone (`axr second-factor off|on`, docs/DEPLOY.md).
--
-- 1. `second_factor_setting`: one row per change, never updated (invariant 6); the latest row is
--    in force, and a database without a row requires the second factor. Only the database owner
--    writes it: no grant to any API role, the application's service role included, so neither a
--    user nor the application can turn the factor off. Each change enters the audit chain.
-- 2. `second_factor_required()` reads it; `require_aal2()`, which every policy and every
--    security-definer function goes through, refuses a session below `aal2` only while the
--    setting requires the factor; `sign_in_mail_target()` tells the server which account may
--    receive a reset link or a sign-in code. With the factor off, an `aal1` session (password, or a code
--    e-mailed by the application) reads and writes as its account; enrolled factors are kept,
--    and turning the setting on again asks every account for its factor at its next request.

create table public.second_factor_setting (
  id bigint generated always as identity primary key,
  required boolean not null,
  -- Who changed it, as the operator states it; no personal data is required.
  note text check (note is null or char_length(note) <= 500),
  set_by text not null default current_user,
  set_at timestamptz not null default clock_timestamp()
);

create trigger audit after insert on public.second_factor_setting
for each row execute function public.audit_row();
create trigger second_factor_setting_refuse_update before update on public.second_factor_setting
for each row execute function public.refuse_update();
create trigger second_factor_setting_refuse_delete before delete on public.second_factor_setting
for each row execute function public.audit_refuse_delete();
create trigger second_factor_setting_refuse_truncate before truncate on public.second_factor_setting
for each statement execute function public.refuse_truncate();

revoke all on public.second_factor_setting from public, anon, authenticated, service_role;
revoke all on sequence public.second_factor_setting_id_seq
  from public, anon, authenticated, service_role;
alter table public.second_factor_setting enable row level security;
create policy second_factor on public.second_factor_setting as restrictive for all
to authenticated using ((select public.require_aal2())) with check ((select public.require_aal2()));

/** Whether the deployment requires the second factor: the latest setting, true without one. */
create function public.second_factor_required() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select s.required from public.second_factor_setting s order by s.id desc limit 1),
    true);
$$;

create or replace function public.require_aal2() returns boolean
language plpgsql stable set search_path = '' as $$
begin
  if auth.uid() is not null and (auth.jwt() ->> 'aal') is distinct from 'aal2'
    and public.second_factor_required() then
    raise exception 'a second factor is required' using errcode = 'insufficient_privilege';
  end if;
  return true;
end;
$$;

revoke execute on function public.second_factor_required() from public, anon, authenticated,
  service_role;
grant execute on function public.second_factor_required() to authenticated, service_role;

/**
 * Whether an address may receive a password-reset link or a sign-in code: its account, if any,
 * is not disabled and, while the second factor is required, holds a verified one (review S4).
 * Asked before Auth issues a token, so no token is ever armed for an account that may not receive
 * it (review M1). For the server's service role only; plpgsql, so that it reads Auth's own tables
 * only when called.
 */
create function public.sign_in_mail_target(p_email text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid;
begin
  select u.id into v_user from auth.users u
  where lower(u.email) = lower(p_email) and u.deleted_at is null and not u.is_sso_user
    and (u.banned_until is null or u.banned_until <= now());
  if v_user is null then
    return null;
  end if;
  if public.second_factor_required() and not exists (
    select 1 from auth.mfa_factors f where f.user_id = v_user and f.status = 'verified'
  ) then
    return null;
  end if;
  return v_user;
end;
$$;

revoke execute on function public.sign_in_mail_target(text) from public, anon, authenticated,
  service_role;
grant execute on function public.sign_in_mail_target(text) to service_role;
