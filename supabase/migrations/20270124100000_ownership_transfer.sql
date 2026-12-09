-- Audit lot 2b: the ownership of a project passes to another account (maintainer, 2026-12-08:
-- by its owner or by a deployment administrator).
--
-- A project belonged for ever to the account that created it: the owner cannot be revoked, and
-- what only the owner does stayed with a person who may have left. The transfer widens no read:
-- the new owner is an account of the contractor that already reads every work package, and the
-- former owner keeps what its membership and its roles give, and can from then on be revoked
-- like anyone.

create table public.project_owner_change (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  from_user_id uuid not null references auth.users (id) on delete cascade,
  to_user_id uuid not null references auth.users (id) on delete cascade,
  author_id uuid not null references auth.users (id) on delete cascade,
  by_deployment_admin boolean not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  created_at timestamptz not null default now(),
  check (from_user_id <> to_user_id)
);
create index project_owner_change_project_idx on public.project_owner_change (project_id, seq);

create trigger project_owner_change_refuse_update before update on public.project_owner_change
for each row execute function public.refuse_update();
create trigger project_owner_change_refuse_delete before delete on public.project_owner_change
for each row execute function public.refuse_delete();
create trigger project_owner_change_refuse_truncate before truncate
on public.project_owner_change for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.project_owner_change
for each row execute function public.audit_row();

alter table public.project_owner_change enable row level security;
create policy second_factor on public.project_owner_change as restrictive for all
  to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- The contractor's accounts that read every work package, never a limited or external account;
-- and the two accounts a change concerns most, whatever they read of the project since: the one
-- it took the project from, and its author.
create policy project_owner_change_select on public.project_owner_change for select
  to authenticated using (
    project_id in (select public.full_projects())
    or from_user_id = (select auth.uid())
    or author_id = (select auth.uid())
  );

revoke all on public.project_owner_change from anon, authenticated;
grant select on public.project_owner_change to authenticated;
revoke insert, update, delete, truncate on public.project_owner_change from service_role;
revoke all on sequence public.project_owner_change_seq_seq from anon, authenticated;

-- The owner of a project changes through transfer_project_ownership alone: the server's service
-- role updated a project row by hand, with no trace. Nothing else updates a project.
revoke update on public.project from service_role;

-- "An administrator does not check or approve" was tested by grant_role before its insert, with
-- no lock: two grants at once, or a grant beside a transfer, could leave one account with both.
-- Tested again here, once the account is locked, for every way a role is written.
create function public.project_member_separation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_account_kind(new.user_id);
  if exists (
    select 1 from public.project_member m
    where m.project_id = new.project_id and m.user_id = new.user_id
      and case when new.role = 'administrator'
               then m.role in ('checker', 'approver', 'compliance_officer')
               else new.role in ('checker', 'approver', 'compliance_officer')
                 and m.role = 'administrator' end
  ) then
    raise exception 'an administrator does not check or approve' using errcode = 'AR002';
  end if;
  return new;
end;
$$;
revoke execute on function public.project_member_separation from public, anon, authenticated;
create trigger project_member_separation before insert on public.project_member
for each row execute function public.project_member_separation();

-- An account that signs in: it opened its invitation, and is neither deleted nor disabled.
-- plpgsql, so that it reads Auth's own table only when called.
create function public.account_active(p_user_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (select 1 from auth.users u
                 where u.id = p_user_id and u.deleted_at is null
                   and u.email_confirmed_at is not null
                   and (u.banned_until is null or u.banned_until <= now()));
end;
$$;
revoke execute on function public.account_active from public, anon, authenticated;

-- Whether an account may receive a project: an active account of the contractor that reads every
-- work package, and that neither checks nor approves in it (an owner is an administrator, and an
-- administrator does not check or approve: grant_role).
create function public.may_own(p_project_id uuid, p_user_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return public.account_full_access(p_project_id, p_user_id)
    and not public.account_has_role(p_project_id, p_user_id,
      array['checker', 'approver', 'compliance_officer']::public.project_role[])
    and public.account_active(p_user_id);
end;
$$;
revoke execute on function public.may_own from public, anon, authenticated;

/**
 * Passes a project to another account. Its owner, or a deployment administrator (who need not be
 * a member, and reads nothing of the project by it). Never to oneself: nobody takes a project,
 * as nobody grants themself a role. With a reason, kept with both accounts and the author. The
 * effect lasts, so a caller whose account was disabled is refused even while its token lives.
 */
create function public.transfer_project_ownership(p_project_id uuid, p_to uuid, p_reason text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid;
  -- Acts as a deployment administrator: on a project that is not its own.
  v_as_admin boolean;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.lock_project_access(p_project_id);
  select p.owner_id into v_owner from public.project p
  where p.id = p_project_id for no key update;
  v_as_admin := v_owner is distinct from auth.uid();
  if auth.uid() is null or v_owner is null or not public.account_active(auth.uid())
     or (v_as_admin and not public.is_deployment_admin()) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  if p_to is null or p_to = v_owner or p_to = auth.uid() then
    raise exception 'the ownership of a project goes to another account'
      using errcode = 'insufficient_privilege';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'a transfer of ownership takes a reason' using errcode = 'check_violation';
  end if;
  perform public.lock_account_kind(p_to);
  if not public.may_own(p_project_id, p_to) then
    raise exception 'the new owner is an active account of the contractor that reads every work package and neither checks nor approves'
      using errcode = 'AR030';
  end if;
  insert into public.project_member (project_id, user_id, role, granted_by)
  values (p_project_id, p_to, 'administrator', auth.uid()) on conflict do nothing;
  update public.project set owner_id = p_to where id = p_project_id;
  -- Read after the update, when owner_id no longer answers for it. A guard: an owner is an
  -- administrator with an active membership, which reads every work package, so this holds
  -- today; were it to stop holding, the owner would be refused rather than lose reads without a
  -- word. A deployment administrator passes on the project of an account that left.
  if not v_as_admin and not public.account_full_access(p_project_id, v_owner) then
    raise exception 'the former owner would no longer read every work package'
      using errcode = 'AR030';
  end if;
  insert into public.project_owner_change (project_id, from_user_id, to_user_id, author_id,
    by_deployment_admin, reason)
  values (p_project_id, v_owner, p_to, auth.uid(), v_as_admin, btrim(p_reason))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.transfer_project_ownership from public, anon;
grant execute on function public.transfer_project_ownership to authenticated;

/**
 * The projects whose ownership the caller may pass on, each with its owner and the accounts that
 * may receive it: the projects it owns, and for a deployment administrator every project of the
 * deployment (their names and their owners, nothing of their content).
 */
create function public.transferable_projects()
returns table (project_id uuid, name text, owner_id uuid, owner_email text, candidates jsonb)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select p.id, p.name, p.owner_id, o.email::text,
    coalesce((
      select jsonb_agg(jsonb_build_object('user_id', u.id, 'email', u.email) order by u.email)
      from (select distinct m.user_id from public.party_member m
            where m.project_id = p.id and m.revoked_at is null
              and m.user_id <> p.owner_id and m.user_id <> auth.uid() offset 0) c
      join auth.users u on u.id = c.user_id
      where public.may_own(p.id, u.id)
    ), '[]')
  from public.project p join auth.users o on o.id = p.owner_id
  where p.owner_id = auth.uid() or (select public.is_deployment_admin())
  order by p.name, p.id;
$$;
revoke execute on function public.transferable_projects from public, anon;
grant execute on function public.transferable_projects to authenticated;

/**
 * The changes of owner of a project, with the e-mail of each account: for the accounts that read
 * every work package of the project. Latest first.
 */
create function public.project_owner_changes(p_project_id uuid)
returns table (id uuid, created_at timestamptz, from_email text, to_email text, author_email text,
  by_deployment_admin boolean, reason text)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select c.id, c.created_at, f.email::text, t.email::text, a.email::text, c.by_deployment_admin,
    c.reason
  from public.project_owner_change c
  join auth.users f on f.id = c.from_user_id
  join auth.users t on t.id = c.to_user_id
  join auth.users a on a.id = c.author_id
  where c.project_id = p_project_id and c.project_id in (select public.full_projects())
  order by c.seq desc;
$$;
revoke execute on function public.project_owner_changes from public, anon;
grant execute on function public.project_owner_changes to authenticated;

-- revoke_role read the owner with no lock: a revocation of the administrator role of an account
-- that a transfer was making the owner passed its test on the former owner, and took the role
-- once the transfer was committed. Under the lock a transfer takes first, it meets the owner.
create or replace function public.revoke_role(p_project_id uuid, p_user_id uuid,
  p_role public.project_role)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  perform public.require_full_access(p_project_id);
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
  perform public.lock_project_access(p_project_id);
  if p_role = 'administrator' and (p_user_id = auth.uid() or exists (
    select 1 from public.project p where p.id = p_project_id and p.owner_id = p_user_id
  )) then
    raise exception 'this administrator role cannot be removed' using errcode = 'insufficient_privilege';
  end if;
  delete from public.project_member m
  where m.project_id = p_project_id and m.user_id = p_user_id and m.role = p_role;
  -- The last role gone, the account is out of the project, as before R11.
  if not exists (select 1 from public.project_member m
                 where m.project_id = p_project_id and m.user_id = p_user_id)
     and not exists (select 1 from public.project p
                     where p.id = p_project_id and p.owner_id = p_user_id) then
    update public.party_member set revoked_at = now()
    where project_id = p_project_id and user_id = p_user_id and revoked_at is null;
    delete from public.member_work_package w
    where w.project_id = p_project_id and w.user_id = p_user_id;
  end if;
end;
$$;
