-- Fewer roles (maintainer, 2026-12-16): three roles and a reader, and one four-eyes rule of two
-- persons on both circuits.
--
--   lead "Project lead"       = administrator + change_manager
--   contributor "Contributor" = producer + checker
--   approver "Approver"       = approver
--   reader                    = a member of the contractor's party with no role
--
-- The values of project_role stay (the functions and policies that read them are unchanged); a
-- row of project_member now always comes with the other rows of its bundle, written and removed
-- together by the triggers below, whichever function writes it. compliance_officer and
-- management are retired: nobody is granted them any more, the rows that held them are mapped
-- below, and their labels stay for the audit trail.
--
-- The four-eyes rule: whoever checks produced nothing of what they check, and whoever approves
-- did not check it. Two persons are enough:
--   - revisions: the checker is no author (check_revision, unchanged); the approver is not the
--     checker, and may be an author (approve_revision). A derogation and the fire safety
--     acknowledgement still come from a person who neither produced nor checked the revision
--     (grant_derogation, acknowledge_fire_safety, unchanged): they are granted after the check,
--     so nobody else would read them;
--   - register indexes: the checker did not draft the index (new), the approver is not the
--     checker (unchanged).
-- "An administrator does not check or approve" is lifted, and the owner of a new project holds
-- the three roles, so that two persons can run a project. Nobody grants a role to themself.
--
-- The data below makes nobody an administrator who was not one: a change manager who is not an
-- administrator becomes a contributor, and the project's administrators make them a lead if they
-- choose to (an administrator reads the tender file, the assistant exchanges and the sampled
-- audits, and names members). The owner of an existing project gets the three roles, as the
-- owner of a new project does. Rows are added only for active members (an insert would bring a
-- revoked member back, project_member_rules). Two effects follow, said in docs/DEPLOY.md: a
-- checker named as a reader of the tender file becomes a contributor and writes in it, as a
-- producer named there did; a former compliance officer or management account that has trades
-- (account_domain) reads only the work packages of its trades, the dashboard and the tender file
-- no longer.

-- 1. Bundles --------------------------------------------------------------------------------------

/** The roles written together with this one (itself included). */
create function public.role_bundle(p_role public.project_role)
returns public.project_role[]
language sql immutable set search_path = '' as $$
  select case p_role
    when 'administrator' then array['administrator', 'change_manager']::public.project_role[]
    when 'change_manager' then array['administrator', 'change_manager']::public.project_role[]
    when 'producer' then array['producer', 'checker']::public.project_role[]
    when 'checker' then array['producer', 'checker']::public.project_role[]
    else array[p_role]
  end;
$$;

-- The account kind lock stays, as before; the separation of administrators goes; a retired role is
-- refused. The trigger keeps its name and its place among the triggers of project_member.
create or replace function public.project_member_separation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_account_kind(new.user_id);
  if new.role in ('compliance_officer', 'management') then
    raise exception 'role % is no longer granted', new.role using errcode = 'AR002';
  end if;
  return new;
end;
$$;

-- 2. The rows already written ---------------------------------------------------------------------

-- A row deleted here is attributed to nobody in the audit chain (audit_row falls back on
-- granted_by when no person acts); a row inserted here is granted by nobody.
update public.project_member set granted_by = null
where role in ('compliance_officer', 'management')
   or (role = 'change_manager' and not exists (
     select 1 from public.project_member a
     where a.project_id = project_member.project_id and a.user_id = project_member.user_id
       and a.role = 'administrator'));

-- A compliance officer approves; management reads, as every member who reads the whole project.
insert into public.project_member (project_id, user_id, role, granted_by)
select m.project_id, m.user_id, 'approver', null
from public.project_member m where m.role = 'compliance_officer'
  and exists (select 1 from public.party_member pm
             where pm.project_id = m.project_id and pm.user_id = m.user_id and pm.revoked_at is null)
on conflict do nothing;

-- A change manager who is not an administrator contributes.
insert into public.project_member (project_id, user_id, role, granted_by)
select m.project_id, m.user_id, r.role, null
from public.project_member m
cross join (values ('producer'::public.project_role), ('checker')) r (role)
where m.role = 'change_manager' and not exists (
  select 1 from public.project_member a
  where a.project_id = m.project_id and a.user_id = m.user_id and a.role = 'administrator')
  and exists (select 1 from public.party_member pm
             where pm.project_id = m.project_id and pm.user_id = m.user_id and pm.revoked_at is null)
on conflict do nothing;

delete from public.project_member m
where m.role in ('compliance_officer', 'management')
   or (m.role = 'change_manager' and not exists (
     select 1 from public.project_member a
     where a.project_id = m.project_id and a.user_id = m.user_id and a.role = 'administrator'));

-- Every bundle complete: an administrator manages changes, a producer checks, a checker produces.
insert into public.project_member (project_id, user_id, role, granted_by)
select m.project_id, m.user_id, b.role, null
from public.project_member m
cross join lateral unnest(public.role_bundle(m.role)) b (role)
where exists (select 1 from public.party_member pm
             where pm.project_id = m.project_id and pm.user_id = m.user_id and pm.revoked_at is null)
on conflict do nothing;

-- The owner of a project holds the three roles, as the owner of a new project does (section 4).
insert into public.project_member (project_id, user_id, role, granted_by)
select p.id, p.owner_id, r.role, null
from public.project p
cross join (values ('administrator'::public.project_role), ('change_manager'), ('producer'),
  ('checker'), ('approver')) r (role)
where exists (select 1 from public.party_member m
              where m.project_id = p.id and m.user_id = p.owner_id and m.revoked_at is null)
on conflict do nothing;

-- 3. Bundles kept by the database -----------------------------------------------------------------

create function public.project_member_bundle_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.project_member (project_id, user_id, role, granted_by)
  select new.project_id, new.user_id, b.role, new.granted_by
  from unnest(public.role_bundle(new.role)) b (role)
  where b.role <> new.role
  on conflict do nothing;
  return null;
end;
$$;
revoke execute on function public.project_member_bundle_insert from public, anon, authenticated;
create trigger project_member_bundle_insert after insert on public.project_member
for each row execute function public.project_member_bundle_insert();

create function public.project_member_bundle_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.project_member m
  where m.project_id = old.project_id and m.user_id = old.user_id
    and m.role = any (public.role_bundle(old.role)) and m.role <> old.role;
  return null;
end;
$$;
revoke execute on function public.project_member_bundle_delete from public, anon, authenticated;
create trigger project_member_bundle_delete after delete on public.project_member
for each row execute function public.project_member_bundle_delete();

-- 4. Granting and removing a role -----------------------------------------------------------------

-- Grants the bundle of the role. Nobody grants a role to themself.
create or replace function public.grant_role(p_project_id uuid, p_email text, p_role public.project_role)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid;
begin
  perform public.require_aal2();
  perform public.require_full_access(p_project_id);
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
  select u.id into v_user_id from auth.users u where lower(u.email) = lower(btrim(p_email));
  if v_user_id is null then
    raise exception 'no account with this e-mail' using errcode = 'no_data_found';
  end if;
  if v_user_id = auth.uid() then
    raise exception 'nobody grants a role to themself' using errcode = 'insufficient_privilege';
  end if;
  insert into public.project_member (project_id, user_id, role, granted_by)
  values (p_project_id, v_user_id, p_role, auth.uid())
  on conflict do nothing;
  return v_user_id;
end;
$$;

-- Removes the bundle of the role. Nobody removes their own lead role, nor the owner's.
create or replace function public.revoke_role(p_project_id uuid, p_user_id uuid, p_role public.project_role)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  perform public.require_full_access(p_project_id);
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
  perform public.lock_project_access(p_project_id);
  if 'administrator' = any (public.role_bundle(p_role)) and (p_user_id = auth.uid() or exists (
    select 1 from public.project p where p.id = p_project_id and p.owner_id = p_user_id
  )) then
    raise exception 'this administrator role cannot be removed' using errcode = 'insufficient_privilege';
  end if;
  delete from public.project_member m
  where m.project_id = p_project_id and m.user_id = p_user_id
    and m.role = any (public.role_bundle(p_role));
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

-- The owner of a new project holds the three roles.
create or replace function public.project_bootstrap_members() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_party uuid;
begin
  insert into public.party (project_id, kind, created_by)
  values (new.id, 'internal', new.owner_id)
  returning id into v_party;
  insert into public.party_member (project_id, user_id, party_id, scope_all, granted_by)
  values (new.id, new.owner_id, v_party, true, new.owner_id);
  insert into public.project_member (project_id, user_id, role)
  values (new.id, new.owner_id, 'administrator'), (new.id, new.owner_id, 'change_manager'),
    (new.id, new.owner_id, 'producer'), (new.id, new.owner_id, 'checker'),
    (new.id, new.owner_id, 'approver');
  return new;
end;
$$;

-- A project goes to an account of the contractor that reads it whole, whatever its roles.
create or replace function public.may_own(p_project_id uuid, p_user_id uuid)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return public.account_full_access(p_project_id, p_user_id)
    and public.account_active(p_user_id);
end;
$$;

-- 5. Invitations ----------------------------------------------------------------------------------

-- A lead reads every work package; the retired roles are no longer offered.
create or replace function public.create_invitation(p_party_id uuid, p_email text,
  p_work_package_ids uuid[] default null, p_confirmed_ids uuid[] default null,
  p_role public.project_role default null, p_locale text default 'en')
returns uuid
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
  if p_role in ('compliance_officer', 'management') then
    raise exception 'role % is no longer granted', p_role using errcode = 'AR002';
  end if;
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
  elsif p_work_package_ids is not null and p_role in ('administrator', 'change_manager') then
    raise exception 'a project lead reads every work package' using errcode = 'AR030';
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

-- An invitation written before this migration with a retired role grants its successor; one
-- naming a change manager grants a contributor, as the migration does to change managers (the
-- screens invite a lead as `administrator`, so such a row is always an old one).
create or replace function public.accept_invitation(p_token text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_hash text := encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  v public.invitation;
  v_email text := (select lower(u.email) from auth.users u where u.id = auth.uid());
  v_role public.project_role;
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
  v_role := case
    when v.role = 'compliance_officer' then 'approver'
    when v.role = 'management' then null
    when v.role = 'change_manager' then 'producer'
    else v.role
  end;
  insert into public.party_member (project_id, user_id, party_id, scope_all, granted_by)
  values (v.project_id, auth.uid(), v.party_id, v.work_package_ids is null, v.created_by);
  insert into public.member_work_package (project_id, user_id, work_package_id, granted_by)
  select v.project_id, auth.uid(), w.id, v.created_by
  from public.work_package w where w.project_id = v.project_id and w.id = any (v.work_package_ids);
  if v_role is not null then
    insert into public.project_member (project_id, user_id, role, granted_by)
    values (v.project_id, auth.uid(), v_role, v.created_by);
  end if;
  update public.invitation i set accepted_at = now(), accepted_by = auth.uid() where i.id = v.id;
  return v.project_id;
end;
$$;

-- 6. Four eyes ------------------------------------------------------------------------------------

-- The approver of a revision is not its checker; an author may approve once another person
-- checked it (check_revision keeps every author out of the check).
create or replace function public.approve_revision(p_revision_id uuid, p_action text,
  p_reason text, p_content_digest text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_revision public.revision;
  v_stage public.workflow_stage;
  v_checker uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('revision', p_revision_id);
  select * into v_revision from public.revision r where r.id = p_revision_id;
  perform public.require_role(v_revision.project_id,
    array['approver', 'compliance_officer']::public.project_role[]);
  perform 1 from public.revision r where r.id = p_revision_id for update;
  select s.stage into v_stage from public.revision_stage s where s.revision_id = p_revision_id;
  if v_stage is distinct from 'approval' then
    raise exception 'revision % is not awaiting approval', p_revision_id using errcode = 'AR005';
  end if;
  select t.author_id into v_checker from public.revision_transition t
  where t.revision_id = p_revision_id and t.action = 'validate' order by t.seq desc limit 1;
  if auth.uid() = v_checker then
    raise exception 'the checker of a revision does not approve it' using errcode = 'AR002';
  end if;
  perform public.require_fresh(v_revision, p_content_digest);
  if p_action not in ('approve', 'return') then
    raise exception 'an approver approves or returns' using errcode = 'invalid_parameter_value';
  end if;
  if p_action = 'approve' and exists (select 1 from public.blocking_results(p_revision_id)) then
    raise exception 'revision % has a blocking result without derogation', p_revision_id
      using errcode = 'AR004';
  end if;
  insert into public.revision_transition (project_id, revision_id, action, stage, author_id,
    reason, content_digest)
  values (v_revision.project_id, p_revision_id, p_action,
    case p_action when 'approve' then 'approved'::public.workflow_stage else 'returned' end,
    auth.uid(), nullif(btrim(p_reason), ''), p_content_digest);
end;
$$;

-- An index: whoever drafted it (under this label, any time) neither verifies nor returns it at
-- verification; whoever verified it neither approves nor returns it at approval.
create or replace function public.register_approver_not_checker() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind in ('verified', 'verification_returned') and exists (
    select 1 from public.register_index_event v
    where v.entry_id = new.entry_id and v.index_label = new.index_label and v.kind = 'drafted'
      and v.author_id = new.author_id
  ) then
    raise exception 'the author of an index does not verify it' using errcode = 'AR002';
  end if;
  if new.kind in ('approved', 'approval_returned') and exists (
    select 1 from public.register_index_event v
    where v.entry_id = new.entry_id and v.index_label = new.index_label and v.kind = 'verified'
      and v.author_id = new.author_id
  ) then
    raise exception 'the checker of an index does not approve it' using errcode = 'AR002';
  end if;
  return new;
end;
$$;

-- The checklist of an index is ticked by a person who did not draft it.
create or replace function public.mark_checklist_item(p_entry_id uuid, p_item_id uuid,
  p_mark public.checklist_mark, p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.register_entry;
  v_step text;
  v_round uuid;
  v_label text;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('register_entry', p_entry_id);
  select * into v_entry from public.register_entry e where e.id = p_entry_id;
  if auth.uid() is null or v_entry.id is null
     or public.access_level(v_entry.project_id) not in ('full', 'limited') then
    raise exception 'entry % not found', p_entry_id using errcode = 'insufficient_privilege';
  end if;
  perform public.require_role(v_entry.project_id, array['checker']::public.project_role[]);
  perform 1 from public.register_entry e where e.id = p_entry_id for no key update;
  select s.step into v_step from public.register_entry_state s where s.entry_id = p_entry_id;
  if v_step is distinct from 'verification' then
    raise exception 'entry % is not at verification', p_entry_id using errcode = 'AR005';
  end if;
  if not exists (select 1 from public.entry_checklist_items(p_entry_id) i where i.id = p_item_id)
  then
    raise exception 'item % does not apply to this entry', p_item_id
      using errcode = 'check_violation';
  end if;
  select v.id, v.index_label into v_round, v_label from public.register_index_event v
  where v.entry_id = p_entry_id and v.kind = 'drafted' order by v.seq desc limit 1;
  if exists (select 1 from public.register_index_event v
             where v.entry_id = p_entry_id and v.index_label = v_label and v.kind = 'drafted'
               and v.author_id = auth.uid()) then
    raise exception 'the author of an index does not verify it' using errcode = 'AR002';
  end if;
  insert into public.checklist_tick (project_id, entry_id, drafted_event_id, item_id, mark, note,
    decided_by)
  values (v_entry.project_id, p_entry_id, v_round, p_item_id, p_mark, nullif(btrim(p_note), ''),
    auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 7. Fire safety marks -------------------------------------------------------------------------

-- A contributor marks a requirement as a fire safety one; lifting a mark stays with a lead or an
-- approver (before: change manager, checker or approver, and a producer did not lift). A checker
-- now always produces, and the check of a lifted requirement is set up and run by producers.
do $$
declare
  v_def text := pg_get_functiondef('public.set_requirement_fire_safety'::regproc);
  v_old text := $old$when v_lift then array['change_manager', 'checker', 'approver']$old$;
begin
  if position(v_old in v_def) = 0 then
    raise exception 'public.set_requirement_fire_safety: the roles of a lift are not found';
  end if;
  execute replace(v_def, v_old, $new$when v_lift then array['change_manager', 'approver']$new$);
end;
$$;

-- 8. The dashboard --------------------------------------------------------------------------------

-- Every member of the contractor who reads the whole project reads its dashboard, a reader
-- included; an account limited to some work packages, an external one or a stranger does not.
do $$
declare
  v_name text;
  v_def text;
  v_old text := $old$  perform public.require_role(p_project_id, array['management', 'change_manager',
    'compliance_officer', 'producer', 'checker', 'approver']::public.project_role[]);$old$;
  v_new text := $new$  if public.access_level(p_project_id) is distinct from 'full' then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;$new$;
begin
  foreach v_name in array array['dashboard_counts', 'dashboard_items'] loop
    v_def := pg_get_functiondef(('public.' || v_name || '(uuid)')::regprocedure);
    if position(v_old in v_def) = 0 then
      raise exception 'public.%: the role check to replace is not found', v_name;
    end if;
    execute replace(v_def, v_old, v_new);
  end loop;
end;
$$;
