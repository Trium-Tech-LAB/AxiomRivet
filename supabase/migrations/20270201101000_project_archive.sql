-- R103 (docs/ROADMAP.md, "Daily exchanges"): the archive of a whole project.
--
-- The owner of a project or a deployment administrator asks for one archive. The request freezes
-- the plan of its parts: part 0 holds the project's rows (JSON lines, and workbooks for the
-- registers), its rows of the audit chain up to the chain's head at the request, and the
-- manifest; parts 1 and after hold the stored files, grouped by work package and cut so that no
-- part exceeds 100 MiB (a larger file is a part of its own). Each download of a part is recorded.
-- Both are insert-only and audited (audit_row), so the request and every download are audit
-- events of the project.
--
-- A deployment administrator reads no row of a project under row-level security, so the server
-- builds a part with the service role, and only after `project_archive_part` below, called with
-- the person's own session, has checked again who asks and returned that part's files. The
-- exclusions the service role would bypass are decided here, in one place:
-- * the text of a standard held under a licence (R17): the files and fragments of a document whose
--   kind is a standard (is_standard_kind), the stored object excluded by its name, since storage is
--   content-addressed and another row may point at the same bytes;
-- * the tender file (1.8): its own bucket is never read, and the service role keeps no read on its
--   tables (20270126100000);
-- * feedback comments and secrets: columns the server never selects (src/lib/archive/tables.ts).
--
-- Errors: AR228 a part the archive does not have.

-- 1. Tables ---------------------------------------------------------------------------------------

create table public.project_archive (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  -- The head of the audit chain when the archive was asked for: the archive holds the project's
  -- rows up to it, and a holder of the whole chain or of its anchors can tie the archive to it.
  audit_seq bigint not null check (audit_seq >= 0),
  audit_hash text not null check (audit_hash ~ '^[0-9a-f]{64}$'),
  -- {"parts": [{"package": code | null, "items": [{"name", "sha256", "source", "bytes"}]}],
  --  "unlisted": [{"name", "bytes"}]}: the files frozen at the request.
  plan jsonb not null check (jsonb_typeof(plan -> 'parts') = 'array'),
  actor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index project_archive_project_idx on public.project_archive (project_id, seq desc);

create table public.project_archive_download (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  archive_id uuid not null references public.project_archive (id) on delete cascade,
  part integer not null check (part >= 0),
  actor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index project_archive_download_archive_idx
  on public.project_archive_download (archive_id, seq);

do $$
declare
  t text;
begin
  foreach t in array array['project_archive', 'project_archive_download'] loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy second_factor on public.%I as restrictive for all to authenticated '
      'using ((select public.require_aal2())) with check ((select public.require_aal2()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%I from service_role', t);
    execute format('revoke all on sequence public.%I from anon, authenticated', t || '_seq_seq');
  end loop;
end;
$$;

-- 2. Who may archive ------------------------------------------------------------------------------

-- The project's current owner, or a deployment administrator; an active account with its second
-- factor. Anyone else, or a project that does not exist, is refused alike.
create function public.require_project_archiver(p_project_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_owner uuid;
begin
  perform public.require_aal2();
  select p.owner_id into v_owner from public.project p where p.id = p_project_id;
  if auth.uid() is null or v_owner is null or not public.account_active(auth.uid())
     or (v_owner is distinct from auth.uid() and not public.is_deployment_admin()) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
end;
$$;

create policy project_archive_select on public.project_archive for select to authenticated
  using (project_id in (select p.id from public.project p where p.owner_id = (select auth.uid()))
    or (select public.is_deployment_admin()));
create policy project_archive_download_select on public.project_archive_download for select
  to authenticated
  using (project_id in (select p.id from public.project p where p.owner_id = (select auth.uid()))
    or (select public.is_deployment_admin()));

-- 3. The files of a project -----------------------------------------------------------------------

-- The stored objects whose text is a standard held under a licence: never in an archive.
create function public.project_archive_standard_objects(p_project_id uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select d.storage_path from public.document d
  where d.project_id = p_project_id and d.storage_path is not null
    and public.is_standard_kind(d.piece_kind);
$$;

-- Every stored file of the project, once per object, with its size and its work package (the
-- first by code; null for the files common to the whole project). The documents, the design
-- office's deposits and the snapshots of BCF topics; the objects of a standard left out.
create function public.project_archive_files(p_project_id uuid)
returns table (name text, sha256 text, source text, bytes bigint, package text)
language sql stable security definer set search_path = '' as $$
  with files as (
    select d.storage_path as name, d.sha256, 'document' as source,
      (select min(w.code) from public.document_work_package dw
        join public.work_package w on w.id = dw.work_package_id
        where dw.document_id = d.id) as package
    from public.document d
    where d.project_id = p_project_id and d.storage_path is not null
    union all
    select f.storage_path, f.sha256, 'index_file',
      (select w.code from public.register_entry e
        join public.work_package w on w.id = e.work_package_id where e.id = f.entry_id)
    from public.index_file f where f.project_id = p_project_id
    union all
    select c.snapshot_path, null, 'snapshot',
      (select min(w.code) from public.document_work_package dw
        join public.work_package w on w.id = dw.work_package_id
        where dw.document_id = c.document_id)
    from public.comment c where c.project_id = p_project_id and c.snapshot_path is not null
  )
  select distinct on (f.name) f.name, f.sha256, f.source, (o.metadata ->> 'size')::bigint,
    f.package
  from files f
  left join storage.objects o on o.bucket_id = 'documents' and o.name = f.name
  where starts_with(f.name, p_project_id::text || '/')
    and f.name not in (select public.project_archive_standard_objects(p_project_id))
  order by f.name, f.package nulls last, f.source;
$$;

-- 4. The request ----------------------------------------------------------------------------------

create function public.request_project_archive(p_project_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c_max constant bigint := 100 * 1024 * 1024;
  v_parts jsonb := '[]';
  v_items jsonb := '[]';
  v_size bigint := 0;
  v_package text;
  v_started boolean := false;
  v_unlisted jsonb;
  v_too_large jsonb := '[]';
  v_seq bigint;
  v_hash text;
  v_id uuid;
  r record;
begin
  perform public.require_aal2();
  perform public.require_project_archiver(p_project_id);
  -- The files grouped by work package, in the order of their codes (common files last), each
  -- group cut where the next file would pass the limit.
  for r in
    select * from public.project_archive_files(p_project_id)
    order by package is null, package, name
  loop
    -- A file larger than a part is not served through the browser: named in the manifest with
    -- its digest, for the operator to copy from the server's storage.
    if coalesce(r.bytes, 0) > c_max then
      v_too_large := v_too_large || jsonb_build_array(jsonb_build_object(
        'name', r.name, 'sha256', r.sha256, 'source', r.source, 'bytes', r.bytes,
        'package', r.package));
      continue;
    end if;
    if v_started and jsonb_array_length(v_items) > 0
       and (r.package is distinct from v_package or v_size + coalesce(r.bytes, 0) > c_max) then
      v_parts := v_parts || jsonb_build_array(
        jsonb_build_object('package', v_package, 'items', v_items));
      v_items := '[]';
      v_size := 0;
    end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'name', r.name, 'sha256', r.sha256, 'source', r.source, 'bytes', r.bytes));
    v_size := v_size + coalesce(r.bytes, 0);
    v_package := r.package;
    v_started := true;
  end loop;
  if jsonb_array_length(v_items) > 0 then
    v_parts := v_parts || jsonb_build_array(
      jsonb_build_object('package', v_package, 'items', v_items));
  end if;
  -- Objects stored under the project that no row points at (staged files of a drop nobody
  -- confirmed, for instance): named in the manifest, not included. A standard's object is not
  -- named either.
  select coalesce(jsonb_agg(jsonb_build_object('name', o.name,
      'bytes', (o.metadata ->> 'size')::bigint) order by o.name), '[]')
    into v_unlisted
  from storage.objects o
  where o.bucket_id = 'documents' and starts_with(o.name, p_project_id::text || '/')
    and o.name not in (select f.name from public.project_archive_files(p_project_id) f)
    and o.name not in (select public.project_archive_standard_objects(p_project_id));
  select a.seq, a.hash into v_seq, v_hash from public.audit_event a order by a.seq desc limit 1;
  insert into public.project_archive (project_id, audit_seq, audit_hash, plan)
  values (p_project_id, coalesce(v_seq, 0), coalesce(v_hash, repeat('0', 64)),
    jsonb_build_object('parts', v_parts, 'unlisted', v_unlisted, 'tooLarge', v_too_large))
  returning id into v_id;
  return v_id;
end;
$$;

-- 5. A part ---------------------------------------------------------------------------------------

-- Checks again who asks (the current owner or a deployment administrator, now), records the
-- download and returns what the server builds the part from: part 0 the archive's frame and the
-- documents whose text is a standard; part n its files as frozen, less any object that is now a
-- standard's. Only the archive's id and the part come from the caller.
create function public.project_archive_part(p_archive_id uuid, p_part integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_archive public.project_archive;
  v_parts integer;
  v_items jsonb;
begin
  perform public.require_aal2();
  select * into v_archive from public.project_archive a where a.id = p_archive_id;
  if v_archive.id is null then
    raise exception 'archive % not found', p_archive_id using errcode = 'insufficient_privilege';
  end if;
  perform public.require_project_archiver(v_archive.project_id);
  v_parts := jsonb_array_length(v_archive.plan -> 'parts');
  if p_part is null or p_part < 0 or p_part > v_parts then
    raise exception 'the archive has no part %', p_part using errcode = 'AR228';
  end if;
  insert into public.project_archive_download (project_id, archive_id, part)
  values (v_archive.project_id, v_archive.id, p_part);
  if p_part = 0 then
    return jsonb_build_object(
      'projectId', v_archive.project_id,
      'requestedAt', v_archive.created_at,
      'auditSeq', v_archive.audit_seq,
      'auditHash', v_archive.audit_hash,
      'parts', v_parts,
      'plan', v_archive.plan,
      'standardDocuments', (select coalesce(jsonb_agg(d.id order by d.id), '[]')
        from public.document d
        where d.project_id = v_archive.project_id and public.is_standard_kind(d.piece_kind)));
  end if;
  select coalesce(jsonb_agg(i), '[]') into v_items
  from jsonb_array_elements(v_archive.plan -> 'parts' -> (p_part - 1) -> 'items') i
  where i ->> 'name' not in (
    select public.project_archive_standard_objects(v_archive.project_id));
  return jsonb_build_object(
    'projectId', v_archive.project_id,
    'parts', v_parts,
    'package', v_archive.plan -> 'parts' -> (p_part - 1) -> 'package',
    'items', v_items);
end;
$$;

-- 6. The check results, as the screens show them ----------------------------------------------

-- The rows of displayed_check_result for every check of the archive's project, for its current
-- owner or a deployment administrator: the same state, masking and validation status as
-- shown_result, without the member's scope (reads_check), which an administrator who is no
-- member does not have and which the archive does not narrow.
create function public.project_archive_results(p_archive_id uuid)
returns table (id uuid, seq bigint, project_id uuid, check_id uuid,
  assurance public.assurance_level, requirement_version_id uuid, input_ids uuid[],
  snapshot_digest text, rule public.check_rule, rule_version integer, actor_id uuid,
  created_at timestamptz, reason text, snapshot jsonb, value_num text, value_den text,
  value_decimal text, unit text, certificate jsonb, engine_output jsonb, proof jsonb,
  validation_status public.validation_status, indicative boolean, displayed_state text,
  displayed_computed_state text, computed_indicative boolean, is_current boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_project uuid;
begin
  perform public.require_aal2();
  select a.project_id into v_project from public.project_archive a where a.id = p_archive_id;
  perform public.require_project_archiver(v_project);
  return query
  select r.id, r.seq, r.project_id, r.check_id,
    case when m.masked then null else r.assurance end,
    r.requirement_version_id, r.input_ids, r.snapshot_digest, r.rule, r.rule_version,
    r.actor_id, r.created_at,
    case when m.masked then null else r.reason end,
    case when m.masked then null else r.snapshot end,
    case when m.masked then null else r.value_num end,
    case when m.masked then null else r.value_den end,
    case when m.masked then null else r.value_decimal end,
    case when m.masked then null else r.unit end,
    case when m.masked then null else r.certificate end,
    case when m.masked then null else r.engine_output end,
    case when m.masked then null else r.proof end,
    case when r.rule_version is not null
      then public.subject_status('rule', r.rule::text, r.rule_version) end,
    r.rule_version is not null
      and public.subject_status('rule', r.rule::text, r.rule_version) <> 'validated',
    d.displayed_state, k.displayed_state, k.indicative,
    not exists (select 1 from public.check_result y where y.check_id = r.check_id
      and y.seq > r.seq)
  from public.check_result r
  cross join lateral (
    select public.displayed_result_state(r.check_id, r.state::text, r.rule, r.rule_version,
      r.requirement_version_id) as displayed_state
    offset 0
  ) d
  cross join lateral (select d.displayed_state = 'not_shown_fire_safety' as masked) m
  left join lateral (
    select public.displayed_result_state(x.check_id, x.state::text, x.rule, x.rule_version,
        x.requirement_version_id) as displayed_state,
      x.rule_version is not null and public.subject_status('rule', x.rule::text, x.rule_version)
        <> 'validated' as indicative
    from public.check_result x
    where r.state = 'not_applicable' and x.check_id = r.check_id and x.seq < r.seq
      and x.state <> 'not_applicable'
    order by x.seq desc limit 1
  ) k on true
  where r.project_id = v_project
  order by r.id;
end;
$$;

-- 7. Grants ---------------------------------------------------------------------------------------

revoke execute on function public.require_project_archiver, public.project_archive_standard_objects,
  public.project_archive_files, public.request_project_archive, public.project_archive_part,
  public.project_archive_results
  from public, anon, authenticated;
grant execute on function public.request_project_archive, public.project_archive_part,
  public.project_archive_results
  to authenticated;
