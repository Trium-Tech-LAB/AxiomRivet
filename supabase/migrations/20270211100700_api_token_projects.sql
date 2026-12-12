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
-- A session that is not an API session, or whose token names no project, is not affected.

-- 1. Whether the API session reaches a project --------------------------------------------------

/**
 * True unless the request is an API session whose token names a list of projects without this
 * one. Reads the token named by the session's claim; a session whose token is gone reaches none.
 */
create function public.api_reaches(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not public.is_api_session() or coalesce((
    select t.project_ids is null or p_project_id = any (t.project_ids)
    from public.api_token t
    where t.id = nullif((select auth.jwt()) ->> 'axr_api_token', '')::uuid), false);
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

drop function pg_temp.patch(text, text, text);
