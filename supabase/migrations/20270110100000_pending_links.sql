-- Pending links survive a reload (re-verification of main after the 1.2 audit fixes): an import
-- that leaves a work package unlinked, because an external party holding it would read the piece
-- (R11), records the request. It stays pending until the link exists or a person leaves the
-- piece unlinked; the imports page lists what is pending, so a reload, another tab or another
-- person still sees it. Insert-only: the latest decision on a (piece, work package) applies.

create table public.link_request (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  work_package_id uuid not null,
  action text not null check (action in ('requested', 'left_unlinked')),
  decided_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  foreign key (work_package_id, project_id) references public.work_package (id, project_id)
    on delete cascade
);
create index link_request_idx on public.link_request (project_id, document_id, work_package_id, seq desc);

create trigger link_request_person before insert on public.link_request
  for each row execute function public.require_person_act();
create trigger link_request_refuse_update before update on public.link_request
  for each row execute function public.refuse_update();
create trigger link_request_refuse_delete before delete on public.link_request
  for each row execute function public.refuse_delete();
create trigger link_request_refuse_truncate before truncate on public.link_request
  for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.link_request
  for each row execute function public.audit_row();
alter table public.link_request enable row level security;
create policy second_factor on public.link_request as restrictive for all
  to authenticated using ((select public.require_aal2()))
  with check ((select public.require_aal2()));
revoke all on public.link_request from anon, authenticated;
grant select on public.link_request to authenticated;
revoke insert, update, delete, truncate on public.link_request from service_role;

-- Our accounts with full access read the requests; an external party reads none (it would learn
-- which pieces are meant for its packages before anyone confirmed what it reads).
create policy link_request_select on public.link_request for select to authenticated
  using (project_id in (select public.full_projects()));

/**
 * Records that an import left a piece unlinked from a work package (`requested`), or that a
 * person leaves it so (`left_unlinked`). The same people as the link itself (administrator,
 * change manager), within their scope.
 */
create function public.record_link_request(
  p_document_id uuid, p_work_package_id uuid, p_action text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project_id := (select d.project_id from public.document d where d.id = p_document_id);
  perform public.require_role(v_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_scope_of('document', p_document_id),
    public.require_scope_of('work_package', p_work_package_id);
  -- The composite keys refuse a work package of another project; the check refuses an action.
  insert into public.link_request (project_id, document_id, work_package_id, action, decided_by)
  values (v_project_id, p_document_id, p_work_package_id, p_action, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.record_link_request from public, anon;
grant execute on function public.record_link_request to authenticated;

/**
 * The links still pending in a project: the latest decision on the pair is `requested` and the
 * piece is not linked to the package. Invoker: what the caller reads decides what it sees.
 */
create function public.pending_links(p_project_id uuid)
returns table (document_id uuid, file_name text, work_package_id uuid, requested_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select r.document_id, d.file_name, r.work_package_id, r.decided_at
  from (
    select distinct on (l.document_id, l.work_package_id) l.*
    from public.link_request l
    where l.project_id = p_project_id
    order by l.document_id, l.work_package_id, l.seq desc
  ) r
  join public.document d on d.id = r.document_id and d.project_id = r.project_id
  where r.action = 'requested'
    and not exists (select 1 from public.document_work_package w
      where w.document_id = r.document_id and w.work_package_id = r.work_package_id)
  order by r.decided_at, d.file_name;
$$;
revoke execute on function public.pending_links from public, anon;
grant execute on function public.pending_links to authenticated;
