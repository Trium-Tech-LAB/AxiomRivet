-- R31 (PLAN-v3 step 51, items 1 and 2): an invitation by e-mail, before the account exists. An
-- administrator invites an address to a party, with its work packages and at most one role; the
-- account joins the party and takes the role only when it accepts, signed in with the second
-- factor under that same address. The token is random (32 bytes), single-use and expires after
-- seven days; only its SHA-256 is stored. The application issues it with the service role, so the
-- administrator's own session never reads it: when the server sends e-mail, only the mailbox
-- receives the link (docs/DEPLOY.md, "Invitation and password-reset e-mails").

create table public.invitation (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  party_id uuid not null,
  email text not null check (email = lower(btrim(email)) and length(email) <= 320
    and email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  -- null: every work package of the project (the contractor's own accounts only).
  work_package_ids uuid[],
  role public.project_role,
  -- The language of the e-mail, chosen by the administrator for the person invited.
  locale text not null check (locale ~ '^[a-z]{2}$'),
  token_hash text unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null default now() + interval '7 days',
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id),
  withdrawn_at timestamptz,
  foreign key (party_id, project_id) references public.party (id, project_id),
  check ((accepted_at is null) = (accepted_by is null))
);
create index invitation_project_idx on public.invitation (project_id, email);

alter table public.invitation enable row level security;
-- No policy: read and written through the functions below and by the service role only.
revoke all on public.invitation from anon, authenticated;

create trigger invitation_refuse_update before update on public.invitation
  for each row execute function public.refuse_update_except(
    'token_hash', 'accepted_at', 'accepted_by', 'withdrawn_at');
create trigger invitation_refuse_delete before delete on public.invitation
  for each row execute function public.refuse_delete();
create trigger invitation_refuse_truncate before truncate on public.invitation
  for each statement execute function public.refuse_truncate();
create trigger audit after insert or update on public.invitation
  for each row execute function public.audit_row();

/**
 * Invites an address to a party. The same checks as add_party_member, except those that depend on
 * an account: the answer is the same whether the address has an account or not. An earlier
 * invitation of the same address to this project is withdrawn.
 */
create function public.create_invitation(
  p_party_id uuid,
  p_email text,
  p_work_package_ids uuid[] default null,
  p_confirmed_ids uuid[] default null,
  p_role public.project_role default null,
  p_locale text default 'en'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_party public.party;
  v_email text := lower(btrim(p_email));
  v_id uuid;
begin
  perform public.require_aal2();
  select y.* into v_party from public.party y where y.id = p_party_id;
  perform public.require_role(v_party.project_id, array['administrator']::public.project_role[]);
  perform public.lock_project_access(v_party.project_id);
  if exists (select unnest(p_work_package_ids)
             except select w.id from public.work_package w where w.project_id = v_party.project_id)
  then
    raise exception 'a work package of another project' using errcode = 'AR030';
  end if;
  if v_party.kind <> 'internal' then
    if p_work_package_ids is null or p_role is not null then
      raise exception 'an account of an external party has a list of work packages and no role'
        using errcode = 'AR030';
    end if;
    perform public.require_confirmed_list(p_party_id, p_work_package_ids, p_confirmed_ids);
  elsif p_work_package_ids is not null
        and p_role in ('administrator', 'compliance_officer', 'management') then
    raise exception 'an administrator, a compliance officer and management read every work package'
      using errcode = 'AR030';
  end if;
  -- The administrator sees the project's accounts already: this tells nothing about others.
  if exists (select 1 from public.party_member m join auth.users u on u.id = m.user_id
             where m.project_id = v_party.project_id and lower(u.email) = v_email) then
    raise exception 'this account already belongs to a party of this project'
      using errcode = 'AR030';
  end if;
  update public.invitation i set withdrawn_at = now()
  where i.project_id = v_party.project_id and i.email = v_email
    and i.accepted_at is null and i.withdrawn_at is null;
  insert into public.invitation (project_id, party_id, email, work_package_ids, role, locale,
    created_by)
  values (v_party.project_id, p_party_id, v_email, p_work_package_ids, p_role, p_locale, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** The invitations of a project not yet accepted nor withdrawn, for its administrators. */
create function public.project_invitations(p_project_id uuid)
returns table (id uuid, party_id uuid, email text, role public.project_role,
  work_package_ids uuid[], expires_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  return query
  select i.id, i.party_id, i.email, i.role, i.work_package_ids, i.expires_at
  from public.invitation i
  where i.project_id = p_project_id and i.accepted_at is null and i.withdrawn_at is null
    and public.account_has_role(p_project_id, auth.uid(),
      array['administrator']::public.project_role[])
  order by i.created_at;
end;
$$;

create function public.withdraw_invitation(p_invitation_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid := (select i.project_id from public.invitation i where i.id = p_invitation_id);
begin
  perform public.require_aal2();
  perform public.require_role(v_project_id, array['administrator']::public.project_role[]);
  perform public.lock_project_access(v_project_id);
  update public.invitation i set withdrawn_at = now()
  where i.id = p_invitation_id and i.accepted_at is null and i.withdrawn_at is null;
end;
$$;

/**
 * Accepts an invitation: the signed-in account, at aal2, under the invited address, joins the
 * party with the work packages and the role the invitation names. One refusal for every invalid
 * case (unknown, used, withdrawn, expired, another address, an inviter no longer administrator).
 */
create function public.accept_invitation(p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_hash text := encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  v public.invitation;
  v_email text := (select lower(u.email) from auth.users u where u.id = auth.uid());
begin
  perform public.require_aal2();
  -- The project's lock first, as every other writer of its access takes it.
  perform public.lock_project_access(
    (select i.project_id from public.invitation i where i.token_hash = v_hash));
  select i.* into v from public.invitation i where i.token_hash = v_hash for update;
  if v.id is null or v.accepted_at is not null or v.withdrawn_at is not null
     or v.expires_at <= now() or v.email is distinct from v_email
     or not public.account_has_role(v.project_id, v.created_by,
       array['administrator']::public.project_role[]) then
    raise exception 'this invitation is not valid' using errcode = 'AR033';
  end if;
  if exists (select 1 from public.party_member m
             where m.project_id = v.project_id and m.user_id = auth.uid()) then
    raise exception 'this account already belongs to a party of this project'
      using errcode = 'AR030';
  end if;
  insert into public.party_member (project_id, user_id, party_id, scope_all, granted_by)
  values (v.project_id, auth.uid(), v.party_id, v.work_package_ids is null, v.created_by);
  insert into public.member_work_package (project_id, user_id, work_package_id, granted_by)
  select v.project_id, auth.uid(), w.id, v.created_by
  from public.work_package w where w.project_id = v.project_id and w.id = any (v.work_package_ids);
  if v.role is not null then
    insert into public.project_member (project_id, user_id, role, granted_by)
    values (v.project_id, auth.uid(), v.role, v.created_by);
  end if;
  update public.invitation i set accepted_at = now(), accepted_by = auth.uid() where i.id = v.id;
  return v.project_id;
end;
$$;

revoke all on function public.create_invitation(uuid, text, uuid[], uuid[], public.project_role,
  text), public.project_invitations(uuid), public.withdraw_invitation(uuid),
  public.accept_invitation(text) from public, anon;
grant execute on function public.create_invitation(uuid, text, uuid[], uuid[],
  public.project_role, text), public.project_invitations(uuid), public.withdraw_invitation(uuid),
  public.accept_invitation(text) to authenticated;
