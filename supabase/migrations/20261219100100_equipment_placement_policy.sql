-- R22b: readable_documents() lists the documents of a limited or external account only; a full
-- account reads every placement of its project.

drop policy equipment_placement_select on public.equipment_placement;
create policy equipment_placement_select on public.equipment_placement for select
  to authenticated using (equipment_id in (select q.id from public.equipment q)
    and (project_id in (select public.full_projects())
      or document_id in (select public.readable_documents())));
