-- R11, fifth part: the expert review of the access model (2026-12-04).
--
-- M1. Revoking an account's last role on a project ends its membership, as it ended every read
--     before R11; granting it a role again restores the membership.
-- M2. A design office reads a client's remark only when it concerns the entry its party produces
--     (no other reviewed document) and lies in one of its work packages. It reads the return's
--     file and fragments only when every remark of that return passes that test (lead's decision,
--     the prudent option); otherwise it reads its own remarks and their snapshots only.
-- S1. An account that has not opened its invitation yet joins no second project: whoever holds
--     its link would open both.
-- S2. The writes that change what an external party reads (members, links, shares, assignments)
--     take a lock per project before they compare a confirmed list with what will be read.
-- S3. Restoring an external account confirms what it reads again, like adding it.
-- S4. The rule "internal or external for the whole deployment" takes a lock per account, and a
--     new project checks it again under that lock.
-- Notes: require_aal2 first in the security-definer functions that lacked it (subject_status and
-- nine others); create_deliverable writes a row common to the project, so it needs every work
-- package; the project-wide review sheet settings likewise; shared_with is no longer callable.

/** Serialises the writes that change what external parties of a project read. */
create function public.lock_project_access(p_project_id uuid) returns void
language sql volatile security definer set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('axr.access:' || p_project_id::text, 0));
$$;

/** Serialises the writes that make an account internal or external. */
create function public.lock_account_kind(p_user_id uuid) returns void
language sql volatile security definer set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('axr.account:' || p_user_id::text, 0));
$$;
revoke execute on function public.lock_project_access, public.lock_account_kind
  from public, anon, authenticated;

-- M1 ----------------------------------------------------------------------------------------------

create or replace function public.revoke_role(p_project_id uuid, p_user_id uuid,
  p_role public.project_role)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  perform public.require_full_access(p_project_id);
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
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

-- S4 ----------------------------------------------------------------------------------------------

do $$
declare
  f record;
  v_def text;
begin
  for f in
    select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('party_member_rules', 'refuse_external_grant')
  loop
    v_def := regexp_replace(pg_get_functiondef(f.oid), '(\$function\$.*?\mbegin\M)',
      E'\\1\n  perform public.lock_account_kind(new.user_id);');
    execute v_def;
    if position('lock_account_kind' in (select prosrc from pg_proc where oid = f.oid)) = 0 then
      raise exception 'could not lock %', f.proname;
    end if;
  end loop;
end;
$$;

/** A new project: its owner must still be internal once no other write can change that. */
create function public.project_owner_internal() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_account_kind(new.owner_id);
  if exists (
    select 1 from public.party_member m join public.party y on y.id = m.party_id
    where m.user_id = new.owner_id and y.kind <> 'internal'
  ) then
    raise exception 'an account of an external party creates no project' using errcode = 'AR030';
  end if;
  return new;
end;
$$;
revoke execute on function public.project_owner_internal from public, anon, authenticated;
create trigger project_owner_internal before insert on public.project
  for each row execute function public.project_owner_internal();

-- S1, S2, S3 --------------------------------------------------------------------------------------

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
  insert into public.party_member (project_id, user_id, party_id, scope_all, granted_by)
  values (v_party.project_id, v_user_id, p_party_id, p_work_package_ids is null, auth.uid());
  perform public.replace_work_packages(v_party.project_id, v_user_id, p_work_package_ids);
  return v_user_id;
end;
$$;

create or replace function public.set_member_scope(p_project_id uuid, p_user_id uuid,
  p_work_package_ids uuid[], p_confirmed_ids uuid[] default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_member public.party_member;
  v_kind public.party_kind;
begin
  perform public.require_aal2();
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
  perform public.lock_project_access(p_project_id);
  select m.* into v_member from public.party_member m
  where m.project_id = p_project_id and m.user_id = p_user_id;
  if v_member.user_id is null or v_member.revoked_at is not null then
    raise exception 'no active account of this project' using errcode = 'no_data_found';
  end if;
  select y.kind into v_kind from public.party y where y.id = v_member.party_id;
  if v_kind <> 'internal' then
    if p_work_package_ids is null then
      raise exception 'an account of an external party has a list of work packages'
        using errcode = 'AR030';
    end if;
    perform public.require_confirmed_list(v_member.party_id, p_work_package_ids, p_confirmed_ids);
  end if;
  update public.party_member set scope_all = p_work_package_ids is null
  where project_id = p_project_id and user_id = p_user_id
    and scope_all is distinct from (p_work_package_ids is null);
  perform public.replace_work_packages(p_project_id, p_user_id, p_work_package_ids);
end;
$$;

drop function public.restore_party_member(uuid, uuid);
/** Gives a revoked account its access back; an external one confirms what it reads again. */
create function public.restore_party_member(p_project_id uuid, p_user_id uuid,
  p_confirmed_ids uuid[] default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_member public.party_member;
begin
  perform public.require_aal2();
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
  perform public.lock_project_access(p_project_id);
  select m.* into v_member from public.party_member m
  where m.project_id = p_project_id and m.user_id = p_user_id and m.revoked_at is not null;
  if v_member.user_id is null then
    raise exception 'no revoked account of this project' using errcode = 'no_data_found';
  end if;
  -- Revocation emptied its list: it reads again what is shared with its party.
  if (select y.kind from public.party y where y.id = v_member.party_id) <> 'internal' then
    perform public.require_confirmed_list(v_member.party_id, '{}', p_confirmed_ids);
  end if;
  update public.party_member set revoked_at = null
  where project_id = p_project_id and user_id = p_user_id;
end;
$$;
revoke execute on function public.restore_party_member from public, anon;
grant execute on function public.restore_party_member to authenticated;

create or replace function public.link_document_work_package(p_document_id uuid,
  p_work_package_id uuid, p_confirm_external boolean default false)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
begin
  perform public.require_aal2();
  v_project_id := (select d.project_id from public.document d where d.id = p_document_id);
  perform public.require_role(v_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_scope_of('document', p_document_id),
    public.require_scope_of('work_package', p_work_package_id);
  perform public.lock_project_access(v_project_id);
  if not coalesce(p_confirm_external, false)
     and exists (select 1 from public.link_exposure(p_document_id, p_work_package_id)) then
    raise exception 'an external party will read this piece: confirm what it will read'
      using errcode = 'AR032';
  end if;
  -- The composite keys refuse a work package of another project.
  insert into public.document_work_package (project_id, document_id, work_package_id)
  values (v_project_id, p_document_id, p_work_package_id)
  on conflict do nothing;
end;
$$;

do $$
declare
  f record;
  v_def text;
begin
  for f in
    select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('assign_register_entry', 'share_document')
  loop
    v_def := regexp_replace(pg_get_functiondef(f.oid),
      '(perform public\.require_scope_of\([^;]*\);)',
      E'\\1\n  perform public.lock_project_access(v_project_id);');
    execute v_def;
    if position('lock_project_access' in (select prosrc from pg_proc where oid = f.oid)) = 0 then
      raise exception 'could not lock %', f.proname;
    end if;
  end loop;
end;
$$;

-- M2 ----------------------------------------------------------------------------------------------

/** The client's returns of the entries the caller's external parties produce, in its packages. */
create function public.external_return_entries()
returns table (document_id uuid, code text, packages uuid[])
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select distinct r.document_id, e.code, array(
      select w.work_package_id from public.member_work_package w
      where w.project_id = m.project_id and w.user_id = m.user_id
    )
  from public.party_member m
  join public.party y on y.id = m.party_id and y.kind <> 'internal'
  join public.register_entry e on e.project_id = m.project_id
  join public.submission s on s.project_id = e.project_id and s.document_code = e.code
  join public.review_return r on r.submission_id = s.id
  join public.document d on d.id = r.document_id and d.type <> 'specification'
  where m.user_id = (select auth.uid()) and m.revoked_at is null
    and e.work_package_id in (
      select w.work_package_id from public.member_work_package w
      where w.project_id = m.project_id and w.user_id = m.user_id
    )
    and (
      select p.party_id from public.register_entry_party p
      where p.entry_id = e.id order by p.seq desc limit 1
    ) = m.party_id;
$$;

/** The remarks of those returns about the entry itself, in the caller's packages. */
create function public.external_remarks() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select c.id
  from public.external_return_entries() r
  join public.comment c on c.document_id = r.document_id
  where (c.work_package_id is null or c.work_package_id = any (r.packages))
    and (c.reviewed_document is null or c.reviewed_document = r.code);
$$;

/** The returns whose file and fragments the caller reads: every remark of them is its own. */
create or replace function public.external_returns() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select r.document_id
  from public.external_return_entries() r
  where not exists (
    select 1 from public.comment c
    where c.document_id = r.document_id
      and not ((c.work_package_id is null or c.work_package_id = any (r.packages))
        and (c.reviewed_document is null or c.reviewed_document = r.code))
  );
$$;
revoke execute on function public.external_return_entries, public.external_remarks
  from public, anon;
grant execute on function public.external_return_entries, public.external_remarks
  to authenticated;

drop policy comment_member_select on public.comment;
create policy comment_member_select on public.comment for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and (work_package_id is null
        or work_package_id in (select public.my_listed_work_packages()))
      and document_id in (select public.readable_documents()))
    or (project_id in (select public.external_projects())
      and id in (select public.external_remarks())));

drop policy review_return_member_select on public.review_return;
create policy review_return_member_select on public.review_return for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents()))
    or (project_id in (select public.external_projects())
      and document_id in (select r.document_id from public.external_return_entries() r)));

create or replace function public.can_read_object(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select case
      when l.level is null then false
      when l.level = 'full' then true
      else exists (
          select 1 from public.document d
          where d.project_id = p.id and d.storage_path = p_name and public.can_read_document(d.id)
        )
        or (l.level = 'limited' and exists (
          select 1 from public.comment c
          where c.project_id = p.id and c.snapshot_path = p_name
            and public.in_scope(p.id, c.work_package_id)
            and public.can_read_document(c.document_id)
        ))
        or (l.level = 'external' and exists (
          select 1 from public.comment c
          where c.project_id = p.id and c.snapshot_path = p_name
            and c.id in (select public.external_remarks())
        ))
        or exists (
          select 1 from public.intake_file i
          where i.project_id = p.id and p.id::text || '/' || i.sha256 = p_name
            and public.can_read_intake(p.id, i.work_package_ids)
        )
    end
    from public.project p
    cross join lateral (select public.access_level(p.id) as level) l
    where p.id::text = (storage.foldername(p_name))[1]
  ), false);
$$;

-- The activation list: a whole return when every remark of it is the party's, its own remarks
-- one by one otherwise.
create or replace function public.party_read_list(p_party_id uuid,
  p_work_package_ids uuid[] default null)
returns table (item text, id uuid, kind text, label text, work_package_ids uuid[])
language plpgsql stable security definer set search_path = '' as $$
declare
  v_party public.party;
  v_packages uuid[];
begin
  perform public.require_aal2();
  select y.* into v_party from public.party y where y.id = p_party_id;
  perform public.require_role(v_party.project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_full_access(v_party.project_id);
  if v_party.kind = 'internal' then
    raise exception 'the contractor''s party reads by account, not by list'
      using errcode = 'AR030';
  end if;
  v_packages := coalesce(p_work_package_ids, array(
    select w.work_package_id from public.member_work_package w
    join public.party_member m on m.project_id = w.project_id and m.user_id = w.user_id
    where m.party_id = p_party_id and m.revoked_at is null
  ));
  return query
  with entries as (
    select e.* from public.register_entry e
    where e.project_id = v_party.project_id and e.work_package_id = any (v_packages)
      and (select r.party_id from public.register_entry_party r
        where r.entry_id = e.id order by r.seq desc limit 1) = p_party_id
  ), returns as (
    select d.id, d.type, d.file_name, e.code, e.work_package_id
    from entries e
    join public.submission s on s.project_id = e.project_id and s.document_code = e.code
    join public.review_return r on r.submission_id = s.id
    join public.document d on d.id = r.document_id and d.type <> 'specification'
  ), remarks as (
    select c.id, c.ordinal, r.id as document_id,
      (c.work_package_id is null or c.work_package_id = any (v_packages))
        and (c.reviewed_document is null or c.reviewed_document = r.code) as readable
    from returns r join public.comment c on c.document_id = r.id
  )
  select 'document'::text, d.id, d.piece_kind::text, d.file_name,
    array(select l.work_package_id from public.document_work_package l
      where l.document_id = d.id and l.work_package_id = any (v_packages) order by 1)
  from public.document d
  where d.project_id = v_party.project_id
    and public.shareable_kind(d.type, d.piece_kind) and (
      (public.default_external_kind(d.type, d.piece_kind) and exists (
        select 1 from public.document_work_package l
        where l.document_id = d.id and l.work_package_id = any (v_packages)))
      or coalesce((select s.action = 'share' from public.document_share s
        where s.document_id = d.id and s.party_id = p_party_id order by s.seq desc limit 1), false)
    )
  union
  select 'document', r.id, r.type::text, r.file_name, array[r.work_package_id]
  from returns r
  where not exists (select 1 from remarks k where k.document_id = r.id and not k.readable)
  union
  select 'comment', k.id, r.type::text, r.file_name || ' #' || k.ordinal, array[r.work_package_id]
  from returns r join remarks k on k.document_id = r.id and k.readable
  where exists (select 1 from remarks x where x.document_id = r.id and not x.readable)
  union
  select 'register_entry', e.id, e.kind::text, e.code || ' ' || e.title, array[e.work_package_id]
  from entries e
  order by 1, 3, 4;
end;
$$;

-- Notes -------------------------------------------------------------------------------------------

-- Called only inside the definer predicates: no answer about another project's pieces.
revoke execute on function public.shared_with from authenticated;

-- A deliverable has no work package: a row common to the project, written with every package.
do $$
declare
  f record;
  v_def text;
begin
  for f in
    select p.oid, p.proname, l.lanname from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
    where n.nspname = 'public' and p.proname in ('subject_status', 'create_deliverable',
      'feedback_export', 'triage_feedback', 'record_sampled_audit_verdict',
      'sampled_audit_report', 'decide_validation', 'record_assessment', 'save_model_settings',
      'model_settings_status', 'record_account_action')
      and p.prosrc !~ '^\s*(declare.*?)?(select|begin\s+perform) public\.require_aal2\(\);'
  loop
    v_def := pg_get_functiondef(f.oid);
    if f.lanname = 'sql' then
      v_def := regexp_replace(v_def, '\$function\$', E'$function$\n  select public.require_aal2();');
    else
      v_def := regexp_replace(v_def, '(\$function\$.*?\mbegin\M)',
        E'\\1\n  perform public.require_aal2();' || case when f.proname = 'create_deliverable'
          then E'\n  perform public.require_full_access(p_project_id);' else '' end);
    end if;
    execute v_def;
    if (select p.prosrc !~ '^\s*(declare.*?)?(select|begin\s+perform) public\.require_aal2\(\);'
        from pg_proc p where p.oid = f.oid) then
      raise exception 'could not put require_aal2 first in %', f.proname;
    end if;
  end loop;
end;
$$;

-- Project-wide settings of the client's review sheets: written with every work package.
drop policy review_sheet_mapping_insert on public.review_sheet_mapping;
create policy review_sheet_mapping_insert on public.review_sheet_mapping for insert
  to authenticated
  with check (created_by = (select auth.uid())
    and public.has_role(project_id, array['change_manager', 'producer']::public.project_role[])
    and project_id in (select public.full_projects()));
drop policy review_code_meaning_insert on public.review_code_meaning;
create policy review_code_meaning_insert on public.review_code_meaning for insert
  to authenticated
  with check (created_by = (select auth.uid())
    and public.has_role(project_id, array['administrator', 'change_manager']::public.project_role[])
    and project_id in (select public.full_projects()));
