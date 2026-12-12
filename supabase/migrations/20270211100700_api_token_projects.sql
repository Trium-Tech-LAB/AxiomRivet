-- R120 (docs/ROADMAP.md, "Reverse questions and the code-mode API", 1.11): a token's list of
-- projects, kept by the database itself.
--
-- R119 checked a token's projects in the application, on the path of each endpoint. The read and
-- analysis endpoints of R120 and R121 run the screens' own code, which loads rows by their
-- identifiers: a check in the application could be forgotten there. So an API session whose token
-- names projects reaches no row of any other project, whatever code reads it:
--   - every table with a `project_id` carries a restrictive policy `api_projects`, and `project`
--     one on its `id` (a catalog test asserts it of every such table, the future ones included);
--   - the roots that grant reading a project (`full_projects`, `limited_projects`,
--     `external_projects`, `owns_project`, `access_level`) give nothing beyond the list, so the
--     tables that hold no `project_id` and reach their project through them follow too.
--   - the helpers by which security-definer functions authorise (has_role, my_roles, my_party,
--     my_parties, my_access, my_work_packages, my_listed_work_packages, account_has_role and
--     account_full_access for the session's own person, readable_documents, readable_entries,
--     external_return_entries, require_project_archiver) answer nothing of such a project, and
--     the two scope guards (require_full_access, require_scope_of) refuse it outright, since
--     access_level answers null for it; the account-wide lists (transferable_projects,
--     settings_source_projects) leave it out. A catalog test lists every function that grants a
--     project from the person's own rows without asking api_reaches, each with its reason.
-- A session that is not an API session, or whose token names no project, is not affected.
-- Rows of no project in a table of projects (project_id null: an audit line of the deployment, a
-- bug report) stay out of a limited token. The deployment-wide tables (the validation of rules,
-- checklist items, glossary, model prices) stay readable to it as to its person.

-- 1. Whether the API session reaches a project --------------------------------------------------

/**
 * True unless the request is an API session whose token names a list of projects without this
 * one. Reads the token named by the session's claim; a session whose token is gone reaches none.
 */
create function public.api_reaches(p_project_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  -- Outside an API session, at once: a policy or a root may call it per row.
  if not public.is_api_session() then
    return true;
  end if;
  return coalesce((
    select t.project_ids is null or p_project_id = any (t.project_ids)
    from public.api_token t
    where t.id = nullif((select auth.jwt()) ->> 'axr_api_token', '')::uuid), false);
end;
$$;
revoke execute on function public.api_reaches(uuid) from public, anon, authenticated, service_role;
grant execute on function public.api_reaches(uuid) to authenticated, service_role;

-- 2. A restrictive policy on every table of a project --------------------------------------------

do $$
declare
  v_table text;
begin
  for v_table in
    select c.relname from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'project_id' and not a.attisdropped
    where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
    order by 1
  loop
    -- The first operand is computed once per statement: outside an API session the policy costs
    -- nothing per row.
    execute format('create policy api_projects on public.%I as restrictive for all
      using ((select not public.is_api_session()) or public.api_reaches(project_id))
      with check ((select not public.is_api_session()) or public.api_reaches(project_id))',
      v_table);
  end loop;
end;
$$;

create policy api_projects on public.project as restrictive for all
  using ((select not public.is_api_session()) or public.api_reaches(id))
  with check ((select not public.is_api_session()) or public.api_reaches(id));

-- 3. The roots of project access ----------------------------------------------------------------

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

select pg_temp.patch(
  'public.full_projects()',
  $o$  select p.id from public.project p where p.owner_id = (select auth.uid())$o$,
  $n$  select p.id from public.project p where p.owner_id = (select auth.uid())
    and public.api_reaches(p.id)$n$);
select pg_temp.patch(
  'public.full_projects()',
  $o$    and m.scope_all and not public.domain_limited(m.project_id, m.user_id);$o$,
  $n$    and m.scope_all and not public.domain_limited(m.project_id, m.user_id)
    and public.api_reaches(m.project_id);$n$);
select pg_temp.patch(
  'public.limited_projects()',
  $o$      and p.owner_id = m.user_id);$o$,
  $n$      and p.owner_id = m.user_id)
    and public.api_reaches(m.project_id);$n$);
select pg_temp.patch(
  'public.external_projects()',
  $o$  where m.user_id = (select auth.uid()) and m.revoked_at is null and y.kind <> 'internal';$o$,
  $n$  where m.user_id = (select auth.uid()) and m.revoked_at is null and y.kind <> 'internal'
    and public.api_reaches(m.project_id);$n$);
select pg_temp.patch(
  'public.owns_project(uuid)',
  $o$    select 1 from public.project p where p.id = p_project_id and p.owner_id = (select auth.uid())
  );$o$,
  $n$    select 1 from public.project p where p.id = p_project_id and p.owner_id = (select auth.uid())
  ) and public.api_reaches(p_project_id);$n$);
select pg_temp.patch(
  'public.access_level(uuid)',
  $o$  select case
    when exists ($o$,
  $n$  select case
    when not public.api_reaches(p_project_id) then null
    when exists ($n$);

-- 4. The roles and scopes of the person in a project ------------------------------------------------
--
-- Security-definer functions authorise through these helpers rather than through the tables'
-- policies, so each gives nothing of a project outside the token's list: the role checks answer
-- false, the lists leave the project out, and the two scope guards refuse it outright (they read
-- `access_level`, whose null for such a project would otherwise let them pass).

select pg_temp.patch(
  'public.has_role(uuid, public.project_role[])',
  $o$    where m.project_id = p_project_id and m.user_id = (select auth.uid()) and m.role = any (p_roles)
  );$o$,
  $n$    where m.project_id = p_project_id and m.user_id = (select auth.uid()) and m.role = any (p_roles)
  ) and public.api_reaches(p_project_id);$n$);
select pg_temp.patch(
  'public.my_roles(uuid)',
  $o$  where m.project_id = p_project_id and m.user_id = (select auth.uid());$o$,
  $n$  where m.project_id = p_project_id and m.user_id = (select auth.uid())
    and public.api_reaches(p_project_id);$n$);
select pg_temp.patch(
  'public.my_party(uuid)',
  $o$  where m.project_id = p_project_id and m.user_id = (select auth.uid()) and m.revoked_at is null;$o$,
  $n$  where m.project_id = p_project_id and m.user_id = (select auth.uid()) and m.revoked_at is null
    and public.api_reaches(m.project_id);$n$);
select pg_temp.patch(
  'public.my_parties()',
  $o$  where m.user_id = (select auth.uid()) and m.revoked_at is null;$o$,
  $n$  where m.user_id = (select auth.uid()) and m.revoked_at is null
    and public.api_reaches(m.project_id);$n$);
select pg_temp.patch(
  'public.my_access(uuid)',
  $o$  where m.project_id = p_project_id and m.user_id = (select auth.uid()) and m.revoked_at is null;$o$,
  $n$  where m.project_id = p_project_id and m.user_id = (select auth.uid()) and m.revoked_at is null
    and public.api_reaches(m.project_id);$n$);
select pg_temp.patch(
  'public.my_work_packages(uuid)',
  $o$  select case when exists ($o$,
  $n$  select case when public.api_reaches(p_project_id) and exists ($n$);
select pg_temp.patch(
  'public.my_listed_work_packages()',
  $o$  where m.user_id = (select auth.uid()) and m.revoked_at is null;$o$,
  $n$  where m.user_id = (select auth.uid()) and m.revoked_at is null
    and public.api_reaches(m.project_id);$n$);
-- The helpers by account: for the session's own person, the token's list holds too.
select pg_temp.patch(
  'public.account_has_role(uuid, uuid, public.project_role[])',
  $o$    where m.project_id = p_project_id and m.user_id = p_user_id and m.role = any (p_roles)
  );$o$,
  $n$    where m.project_id = p_project_id and m.user_id = p_user_id and m.role = any (p_roles)
  ) and (p_user_id is distinct from (select auth.uid()) or public.api_reaches(p_project_id));$n$);
select pg_temp.patch(
  'public.account_full_access(uuid, uuid)',
  $o$  select exists (
    select 1 from public.project p where p.id = p_project_id and p.owner_id = p_user_id
  ) or exists (
    select 1 from public.party_member m join public.party y on y.id = m.party_id
    where m.project_id = p_project_id and m.user_id = p_user_id and m.revoked_at is null
      and y.kind = 'internal' and m.scope_all
      and not public.domain_limited(m.project_id, m.user_id)
  );$o$,
  $n$  select (p_user_id is distinct from (select auth.uid()) or public.api_reaches(p_project_id))
  and (exists (
    select 1 from public.project p where p.id = p_project_id and p.owner_id = p_user_id
  ) or exists (
    select 1 from public.party_member m join public.party y on y.id = m.party_id
    where m.project_id = p_project_id and m.user_id = p_user_id and m.revoked_at is null
      and y.kind = 'internal' and m.scope_all
      and not public.domain_limited(m.project_id, m.user_id)
  ));$n$);
select pg_temp.patch(
  'public.require_project_archiver(uuid)',
  $o$  if auth.uid() is null or v_owner is null or not public.account_active(auth.uid())$o$,
  $n$  if auth.uid() is null or v_owner is null or not public.account_active(auth.uid())
     or not public.api_reaches(p_project_id)$n$);
select pg_temp.patch(
  'public.readable_documents()',
  $o$    where m.user_id = (select auth.uid()) and m.revoked_at is null
      and not (y.kind = 'internal' and m.scope_all$o$,
  $n$    where m.user_id = (select auth.uid()) and m.revoked_at is null
      and public.api_reaches(m.project_id)
      and not (y.kind = 'internal' and m.scope_all$n$);
select pg_temp.patch(
  'public.readable_entries()',
  $o$    where m.user_id = (select auth.uid()) and m.revoked_at is null
      and not (y.kind = 'internal' and m.scope_all$o$,
  $n$    where m.user_id = (select auth.uid()) and m.revoked_at is null
      and public.api_reaches(m.project_id)
      and not (y.kind = 'internal' and m.scope_all$n$);
select pg_temp.patch(
  'public.external_return_entries()',
  $o$  where m.user_id = (select auth.uid()) and m.revoked_at is null
    and e.work_package_id in ($o$,
  $n$  where m.user_id = (select auth.uid()) and m.revoked_at is null
    and public.api_reaches(m.project_id)
    and e.work_package_id in ($n$);
select pg_temp.patch(
  'public.require_full_access(uuid)',
  $o$  if public.access_level(p_project_id) in ('limited', 'external') then$o$,
  $n$  if not public.api_reaches(p_project_id)
     or public.access_level(p_project_id) in ('limited', 'external') then$n$);
select pg_temp.patch(
  'public.require_scope_of(text, uuid)',
  $o$  if v_project is not null and public.access_level(v_project) in ('limited', 'external')$o$,
  $n$  if v_project is not null and not public.api_reaches(v_project) then
    raise exception 'outside the projects of this API token' using errcode = 'insufficient_privilege';
  end if;
  if v_project is not null and public.access_level(v_project) in ('limited', 'external')$n$);

-- Lists of projects a person owns or administers, read by screens of the whole account.
select pg_temp.patch(
  'public.transferable_projects()',
  $o$  where p.owner_id = auth.uid() or (select public.is_deployment_admin())$o$,
  $n$  where (p.owner_id = auth.uid() or (select public.is_deployment_admin()))
    and public.api_reaches(p.id)$n$);
select pg_temp.patch(
  'public.settings_source_projects()',
  $o$  ) and public.administers_project(p.id)$o$,
  $n$  ) and public.administers_project(p.id) and public.api_reaches(p.id)$n$);

drop function pg_temp.patch(text, text, text);
