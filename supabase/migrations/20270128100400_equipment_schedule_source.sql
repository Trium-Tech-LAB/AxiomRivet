-- Audit lot 5 (J1): an equipment line confirmed from a proposal of an equipment schedule.
-- The proposals now come from pieces of kind `equipment_schedule` (origin `schedule`), and no
-- longer from the works planning (kind `schedule`); the source check of record_equipment_line
-- compared the origin with the piece kind by name and refused every such line (AR095).

create or replace function public.record_equipment_line(
  p_work_package_id uuid,
  p_tag text,
  p_designation text,
  p_datasheet_entry_id uuid default null,
  p_origin public.equipment_origin default 'manual',
  p_source_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_tag text := upper(btrim(p_tag));
  v_key text := regexp_replace(upper(btrim(p_tag)), '[-_./ ]', '', 'g');
  v_equipment uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project := public.require_equipment_writer(p_work_package_id);
  if p_origin is null or (p_origin = 'manual') <> (p_source_id is null) then
    raise exception 'a line confirmed from a proposal names its source'
      using errcode = 'invalid_parameter_value';
  end if;
  -- Its datasheet: a datasheet of the register, of the package or common to all.
  if p_datasheet_entry_id is not null then
    perform public.require_scope_of('register_entry', p_datasheet_entry_id);
    if not exists (
      select 1 from public.register_entry e
      where e.id = p_datasheet_entry_id and e.project_id = v_project and e.kind = 'datasheet'
        and (e.work_package_id is null or e.work_package_id = p_work_package_id)
    ) then
      raise exception 'the datasheet is a datasheet entry of this work package'
        using errcode = 'AR095';
    end if;
  end if;
  -- The source names the tag, and the account reads it.
  if p_origin = 'drawing' then
    perform public.require_scope_of('document',
      (select o.document_id from public.tag_occurrence o where o.id = p_source_id));
    if not exists (
      select 1 from public.tag_occurrence o
      join public.document d on d.id = o.document_id
      join public.register_entry e on e.id = d.register_entry_id
      where o.id = p_source_id and o.project_id = v_project
        and regexp_replace(o.tag, '[-_./ ]', '', 'g') = v_key
        and (e.work_package_id is null or e.work_package_id = p_work_package_id)
    ) then
      raise exception 'the occurrence is not this tag on a drawing of this work package'
        using errcode = 'AR095';
    end if;
  elsif p_origin = 'note' then
    perform public.require_scope_of('document',
      (select i.document_id from public.note_item i where i.id = p_source_id));
    if not exists (
      select 1 from public.note_item i
      join public.document d on d.id = i.document_id
      join public.register_entry e on e.id = d.register_entry_id
      where i.id = p_source_id and i.project_id = v_project and i.status = 'validated'
        and (e.work_package_id is null or e.work_package_id = p_work_package_id)
        and public.text_names_tag(concat_ws(' ', i.quantity, i.passage,
          array_to_string(i.inputs, ' ')), v_tag)
        -- The item's current version, as the proposals list it.
        and not exists (select 1 from public.note_item n
          where n.item_id = i.item_id and n.seq > i.seq)
    ) then
      raise exception 'the note item is not a validated item naming this tag'
        using errcode = 'AR095';
    end if;
  elsif p_origin in ('schedule', 'dpgf') then
    perform public.require_scope_of('fragment', p_source_id);
    if not exists (
      select 1 from public.fragment f join public.document d on d.id = f.document_id
      where f.id = p_source_id and f.project_id = v_project
        -- A `schedule` row is a row of an equipment schedule (audit J1): the works planning,
        -- kind `schedule`, lists no equipment.
        and d.piece_kind = case p_origin when 'schedule' then 'equipment_schedule'::public.piece_kind
          else 'dpgf'::public.piece_kind end
        and public.text_names_tag(f.text, v_tag)
        -- A piece common to every package, or one of the line's package.
        and (not exists (select 1 from public.document_work_package w where w.document_id = d.id)
          or exists (select 1 from public.document_work_package w
            where w.document_id = d.id and w.work_package_id = p_work_package_id))
    ) then
      raise exception 'the row is not a row of a % naming this tag', p_origin
        using errcode = 'AR095';
    end if;
  end if;
  insert into public.equipment (project_id, work_package_id, tag, author_id)
  values (v_project, p_work_package_id, v_tag, auth.uid())
  on conflict (project_id, work_package_id, tag_key) do nothing;
  select q.id into v_equipment from public.equipment q
  where q.project_id = v_project and q.work_package_id = p_work_package_id and q.tag_key = v_key
  for no key update;
  insert into public.equipment_line (project_id, equipment_id, designation, datasheet_entry_id,
    origin, source_id, author_id)
  values (v_project, v_equipment, btrim(p_designation), p_datasheet_entry_id, p_origin,
    p_source_id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
