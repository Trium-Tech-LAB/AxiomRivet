-- Review M2: an invitation whose link the inviter received to hand over (e-mail off, or sending
-- failed) proves nothing of the address it names: whoever holds the link opens an account under
-- that address with a password of their choosing. Such an account now carries the mark
-- `opened_from_copied_link` in its Auth app metadata (written by the application with the service
-- role when it creates the account, src/lib/account.server.ts), shown on the Accounts screen.
--
-- A marked account joins a project only through an invitation it accepts itself, signed in under
-- its address with the second factor: no administrator adds it to a party by its address
-- (add_party_member), and no role granted by its address brings it into a project it does not
-- belong to (grant_role, through project_member_rules). Inside a project it joined, roles are
-- granted to it as to any member.
--
-- The invitation records when its link went to the mailbox alone (`link_mailed_at`, set by the
-- application once the e-mail is sent). Without it, as for every invitation made before this
-- migration, the account opened from the link is marked: the cautious side.

alter table public.invitation add column link_mailed_at timestamptz;

drop trigger invitation_refuse_update on public.invitation;
create trigger invitation_refuse_update before update on public.invitation
  for each row execute function public.refuse_update_except(
    'token_hash', 'accepted_at', 'accepted_by', 'withdrawn_at', 'link_mailed_at');

/** Whether an account was opened from an invitation link the inviter could copy (review M2). */
create function public.opened_from_copied_link(p_user_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce((
    select (u.raw_app_meta_data ->> 'opened_from_copied_link') = 'true'
    from auth.users u where u.id = p_user_id
  ), false);
end;
$$;
revoke execute on function public.opened_from_copied_link from public, anon, authenticated;

-- The definition of 20261207200400, refusing a marked account.
create or replace function public.add_party_member(
  p_party_id uuid,
  p_email text,
  p_work_package_ids uuid[] default null,
  p_confirmed_ids uuid[] default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_party public.party;
  v_user_id uuid;
  v_confirmed timestamptz;
begin
  perform public.require_aal2();
  select y.* into v_party from public.party y where y.id = p_party_id;
  perform public.require_role(v_party.project_id, array['administrator']::public.project_role[]);
  perform public.lock_project_access(v_party.project_id);
  select u.id, u.email_confirmed_at into v_user_id, v_confirmed
  from auth.users u where lower(u.email) = lower(btrim(p_email));
  if v_user_id is null then
    raise exception 'no account with this e-mail' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from public.party_member m
             where m.project_id = v_party.project_id and m.user_id = v_user_id) then
    raise exception 'this account already belongs to a party of this project'
      using errcode = 'AR030';
  end if;
  if v_confirmed is null and exists (select 1 from public.party_member m
             where m.user_id = v_user_id and m.project_id <> v_party.project_id) then
    raise exception 'this account has not opened its invitation yet' using errcode = 'AR030';
  end if;
  if v_party.kind <> 'internal' then
    if p_work_package_ids is null then
      raise exception 'an account of an external party has a list of work packages'
        using errcode = 'AR030';
    end if;
    perform public.require_confirmed_list(p_party_id, p_work_package_ids, p_confirmed_ids);
  end if;
  if public.opened_from_copied_link(v_user_id) then
    raise exception 'this account was opened from a copied invitation link: invite it'
      using errcode = 'AR290';
  end if;
  insert into public.party_member (project_id, user_id, party_id, scope_all, granted_by)
  values (v_party.project_id, v_user_id, p_party_id, p_work_package_ids is null, auth.uid());
  perform public.replace_work_packages(v_party.project_id, v_user_id, p_work_package_ids);
  return v_user_id;
end;
$$;

-- The definition of 20261221100200: a role granted to an account of no party of the project
-- brings it into the contractor's party, except a marked account, which accepts an invitation.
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
    ) or public.invited_external(new.user_id) then
      raise exception 'an account of an external party holds no role' using errcode = 'AR030';
    end if;
    if public.opened_from_copied_link(new.user_id) then
      raise exception 'this account was opened from a copied invitation link: invite it'
        using errcode = 'AR290';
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
