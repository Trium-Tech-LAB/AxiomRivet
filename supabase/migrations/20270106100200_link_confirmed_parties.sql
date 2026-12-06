-- Independent audit of 1.2, review of the bug 1 fix: a link confirmed with "an external party
-- will read this piece" was not bound to the parties the person was shown. A party invited to
-- the package between the display and the click read the piece although nobody confirmed it.
-- The confirmation may now carry the parties shown; under the project access lock the link is
-- refused (AR032) unless they are exactly the parties that would read it. Without the list the
-- function behaves as before (an administrator's own call, already confirmed).

drop function public.link_document_work_package(uuid, uuid, boolean);

create function public.link_document_work_package(
  p_document_id uuid,
  p_work_package_id uuid,
  p_confirm_external boolean default false,
  p_confirmed_parties uuid[] default null
) returns void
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
  if coalesce(p_confirm_external, false) and p_confirmed_parties is not null
     and (select coalesce(array_agg(distinct x.party_id order by x.party_id), '{}')
          from public.link_exposure(p_document_id, p_work_package_id) x)
       is distinct from (select coalesce(array_agg(distinct c order by c), '{}')
          from unnest(p_confirmed_parties) c) then
    raise exception 'the parties that would read this piece changed: confirm them again'
      using errcode = 'AR032';
  end if;
  -- The composite keys refuse a work package of another project.
  insert into public.document_work_package (project_id, document_id, work_package_id)
  values (v_project_id, p_document_id, p_work_package_id)
  on conflict do nothing;
end;
$$;

revoke execute on function public.link_document_work_package from public, anon;
grant execute on function public.link_document_work_package to authenticated;
