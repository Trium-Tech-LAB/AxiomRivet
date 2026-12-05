-- R31, adversarial review of the invitations (20261221100000).
--
-- M1. An address invited to an external party gets its account when it opens the link, before
--     it accepts. Until then it belongs to no party, so the rules that keep an external account
--     external (no project of its own, no role) did not see it: it could create a project instead
--     of accepting, and stay internal for good. An account whose address has an invitation to an
--     external party that it has not accepted (in any state: pending, withdrawn or expired) is now
--     treated as external by those rules, unless it already belongs to our own party somewhere.
-- S3. Invitations are capped: 30 an hour per inviting account, 3 an hour per address, so that a
--     project administrator cannot turn the operator's mail server against an address.
-- The table gets the restrictive second-factor policy every table under row-level security has.

/** Whether an account's address was invited to an external party and has not accepted. */
create function public.invited_external(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.invitation i
    join public.party y on y.id = i.party_id
    where y.kind <> 'internal' and i.accepted_at is null
      and i.email = (select lower(u.email) from auth.users u where u.id = p_user_id)
  ) and not exists (
    select 1 from public.party_member m join public.party y on y.id = m.party_id
    where m.user_id = p_user_id and y.kind = 'internal'
  );
$$;
revoke execute on function public.invited_external from public, anon, authenticated;

create or replace function public.project_owner_internal() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_account_kind(new.owner_id);
  if exists (
    select 1 from public.party_member m join public.party y on y.id = m.party_id
    where m.user_id = new.owner_id and y.kind <> 'internal'
  ) or public.invited_external(new.owner_id) then
    raise exception 'an account of an external party creates no project' using errcode = 'AR030';
  end if;
  return new;
end;
$$;

-- The definition of 20261207200500, with the invited account in the "no party yet" branch.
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

create function public.invitation_rate_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- One inviter's invitations are judged one after the other.
  perform pg_advisory_xact_lock(hashtextextended('axr.invite:' || new.created_by::text, 0));
  if (select count(*) from public.invitation i
      where i.created_by = new.created_by and i.created_at > now() - interval '1 hour') >= 30
     or (select count(*) from public.invitation i
         where i.email = new.email and i.created_at > now() - interval '1 hour') >= 3 then
    raise exception 'too many invitations: try again later' using errcode = 'AR034';
  end if;
  return new;
end;
$$;
revoke execute on function public.invitation_rate_limit from public, anon, authenticated;
create trigger invitation_rate_limit before insert on public.invitation
  for each row execute function public.invitation_rate_limit();

create policy second_factor on public.invitation as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
