-- Expert review of 1.5 (2026-12-08): a feedback on a whole list of the fire detection
-- reconciliation (R61), anchored on the project, needs a low-current work package the caller
-- reads, as R68's does for a sprinkler package; before, an account limited to another package
-- could send one. The rest of the function is unchanged.

create or replace function public.send_fire_detection_feedback(
  p_anchor_id uuid,
  p_locator jsonb,
  p_category public.feedback_category,
  p_comment text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_list text := p_locator ->> 'list';
  v_tag text := p_locator ->> 'tag';
  v_zone uuid;
  v_project uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null or p_anchor_id is null or p_locator is null
     or jsonb_typeof(p_locator) <> 'object'
     or v_list is null or v_list not in ('not_sought', 'schedules_missing', 'schedules_extra',
       'drawings_missing', 'drawings_extra', 'operated_item_not_in_zone', 'row_zone_not_smoke',
       'smoke_zone_without_row', 'smoke_item_not_operated', 'smoke_item_not_read')
     or (v_tag is not null and v_tag !~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$')
     or coalesce(p_locator ->> 'zone_id', '') !~ ('(' || v_uuid || ')|^$') then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  v_zone := nullif(p_locator ->> 'zone_id', '')::uuid;
  if v_zone is null and v_tag is null then
    -- The list as a whole, of the project's reconciliation: the anchor is the project.
    v_project := p_anchor_id;
    if not exists (select 1 from public.work_package w
                   where w.project_id = p_anchor_id and w.trade = 'low_current'
                     and public.in_scope(p_anchor_id, w.id)) then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    end if;
  else
    select d.project_id into v_project from public.document d where d.id = p_anchor_id;
    if v_project is null or not public.can_read_document(p_anchor_id) then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    end if;
    if v_list in ('not_sought', 'schedules_missing', 'drawings_missing',
        'operated_item_not_in_zone', 'row_zone_not_smoke') then
      if v_zone is null or (v_list = 'row_zone_not_smoke') <> (v_tag is null) or not exists (
          select 1 from public.correspondence_row r
          where r.id = v_zone and r.document_id = p_anchor_id and not r.withdrawn
            and (v_tag is null or v_tag = any (r.devices))
            -- The current row of its safety zone, never one a later row replaced.
            and not exists (select 1 from public.correspondence_row l
              where l.document_id = r.document_id and l.seq > r.seq
                and public.safety_zone_key(l.safety_zone) = public.safety_zone_key(r.safety_zone))) then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
    elsif v_list in ('smoke_zone_without_row', 'smoke_item_not_operated', 'smoke_item_not_read') then
      if v_zone is null or (v_list = 'smoke_zone_without_row') <> (v_tag is null) or not exists (
          select 1 from public.smoke_zone z
          where z.id = v_zone and z.document_id = p_anchor_id and not z.withdrawn
            and (v_tag is null or v_tag = any (z.fans || z.devices))
            -- The current version of its zone (R27's key), never one a later entry replaced.
            and not exists (select 1 from public.smoke_zone l
              where l.document_id = z.document_id and l.seq > z.seq
                and lower(btrim(l.zone)) = lower(btrim(z.zone)))) then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
    elsif v_zone is not null or v_tag is null
        or not public.document_in_trade(p_anchor_id, 'low_current') then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    elsif v_list = 'drawings_extra' and not exists (
        select 1 from public.tag_occurrence o
        where o.document_id = p_anchor_id and o.tag = v_tag) then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    end if;
  end if;
  if v_project is null or not public.is_member(v_project)
     or public.access_level(v_project) not in ('full', 'limited') then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.feedback (project_id, subject_kind, subject_id, subject_key, subject_version,
    category, comment, author_id, detail)
  values (v_project, 'fire_detection_reconciliation_item', p_anchor_id,
    'fire_detection_reconciliation', 1, p_category, nullif(btrim(p_comment), ''), auth.uid(),
    jsonb_build_object('list', v_list, 'tag', v_tag, 'zone_id', v_zone, 'anchor_id', p_anchor_id))
  returning id into v_id;
  return v_id;
end;
$$;
