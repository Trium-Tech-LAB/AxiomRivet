-- R11, sixth part: the verification pass of the expert review (2026-12-04).
--
-- V1. A project administrator gets a new link only for an account that came from an invitation
--     and holds nothing beyond it: no role on any project, no project of its own, no deployment
--     right, no other project. Any other account goes back to the server's operator.
-- V2. A role, like a party, is refused to an account that has not opened another project's
--     invitation yet.

/** Whether a project administrator may issue a new link for this account of the project. */
create function public.can_reissue_link(p_project_id uuid, p_user_id uuid) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
  perform public.require_full_access(p_project_id);
  perform public.lock_account_kind(p_user_id);
  return exists (
      select 1 from public.party_member m
      where m.project_id = p_project_id and m.user_id = p_user_id and m.revoked_at is null
    )
    and exists (select 1 from auth.users u where u.id = p_user_id and u.invited_at is not null)
    and not exists (select 1 from public.party_member m
                    where m.user_id = p_user_id and m.project_id <> p_project_id)
    and not exists (select 1 from public.project_member r where r.user_id = p_user_id)
    and not exists (select 1 from public.project p where p.owner_id = p_user_id)
    and not coalesce((select g.action = 'grant' from public.validator_grant g
      where g.user_id = p_user_id order by g.seq desc limit 1), false)
    and not coalesce((select g.action = 'grant' from public.deployment_admin_grant g
      where g.user_id = p_user_id order by g.seq desc limit 1), false);
end;
$$;
revoke execute on function public.can_reissue_link from public, anon;
grant execute on function public.can_reissue_link to authenticated;

create or replace function public.project_member_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_member public.party_member;
  v_kind public.party_kind;
begin
  perform public.lock_account_kind(new.user_id);
  select m.* into v_member from public.party_member m
  where m.project_id = new.project_id and m.user_id = new.user_id;
  if v_member.user_id is null then
    if exists (select 1 from auth.users u where u.id = new.user_id and u.email_confirmed_at is null)
       and exists (select 1 from public.party_member m
                   where m.user_id = new.user_id and m.project_id <> new.project_id) then
      raise exception 'this account has not opened its invitation yet' using errcode = 'AR030';
    end if;
    if exists (
      select 1 from public.party_member m join public.party y on y.id = m.party_id
      where m.user_id = new.user_id and y.kind <> 'internal'
    ) then
      raise exception 'an account of an external party holds no role' using errcode = 'AR030';
    end if;
    insert into public.party_member (project_id, user_id, party_id, scope_all, granted_by)
    select new.project_id, new.user_id, y.id, true, new.granted_by
    from public.party y where y.project_id = new.project_id and y.kind = 'internal';
    return new;
  end if;
  select y.kind into v_kind from public.party y where y.id = v_member.party_id;
  if v_kind <> 'internal' then
    raise exception 'an account of an external party holds no role' using errcode = 'AR030';
  end if;
  if v_member.revoked_at is not null then
    -- A role granted to a revoked account brings it back, with the work packages it keeps.
    update public.party_member set revoked_at = null
    where project_id = new.project_id and user_id = new.user_id;
  end if;
  if not v_member.scope_all and new.role in ('administrator', 'compliance_officer', 'management')
  then
    raise exception 'an administrator, a compliance officer and management read every work package'
      using errcode = 'AR030';
  end if;
  return new;
end;
$$;
