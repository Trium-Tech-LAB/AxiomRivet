-- R31: an invitation to a design office not yet accepted counts, like an account of the office,
-- when a piece is linked to one of its work packages. Without this, a piece linked while the
-- invitation waits would be read on acceptance without the administrator having confirmed it
-- (R11's exposure confirmation). The definition of 20261207200000 plus the second branch.

create or replace function public.link_exposure(p_document_id uuid, p_work_package_id uuid)
returns table (party_id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select distinct y.id, y.name
  from public.document d
  join public.party y on y.project_id = d.project_id and y.kind <> 'internal'
  where d.id = p_document_id
    and (
      exists (
        select 1 from public.party_member m
        join public.member_work_package w on w.project_id = m.project_id
          and w.user_id = m.user_id and w.work_package_id = p_work_package_id
        where m.party_id = y.id and m.revoked_at is null)
      or exists (
        select 1 from public.invitation i
        where i.party_id = y.id and i.accepted_at is null and i.withdrawn_at is null
          and i.expires_at > now() and p_work_package_id = any (i.work_package_ids)))
    and public.has_role(d.project_id,
      array['administrator', 'change_manager']::public.project_role[])
    and public.default_external_kind(d.type, d.piece_kind)
    and not exists (select 1 from public.document_work_package l
      where l.document_id = d.id and l.work_package_id = p_work_package_id)
  order by 2;
$$;
