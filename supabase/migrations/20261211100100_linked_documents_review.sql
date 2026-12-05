-- R12a, expert review (docs/ROADMAP.md).
--   1. Link rules raise AR061: AR060 belongs to R14.
--   2. A link recorded with the origin `template` is one the template actually proposes: a
--      calculation note `sizes` a drawing, or `specifies_equipment_of` a datasheet, of its own work
--      package (src/lib/links/templates.ts). Anything else is a link by hand.
--   3. A possible impact is kept or dropped only on a remark that can travel: sorted `rework` by a
--      person, in the remarked entry's work package or common (send_rework_package's filter, which
--      reads the sort again when the package is sent).
-- Signatures and grants unchanged.

/** A person links two entries of a project: by hand, or confirming what the template proposes. */
create or replace function public.create_entry_link(
  p_from_entry_id uuid,
  p_to_entry_id uuid,
  p_kind public.entry_link_kind,
  p_origin public.entry_link_origin default 'manual'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('register_entry', p_from_entry_id);
  perform public.require_scope_of('register_entry', p_to_entry_id);
  select e.project_id into v_project from public.register_entry e where e.id = p_from_entry_id;
  perform public.require_role(v_project,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  if p_kind is null or p_origin is null or p_from_entry_id = p_to_entry_id or not exists (
    select 1 from public.register_entry e where e.id = p_to_entry_id and e.project_id = v_project
  ) then
    raise exception 'a link joins two entries of one project, with its kind'
      using errcode = 'invalid_parameter_value';
  end if;
  -- A template link is one the template of the source's type proposes (src/lib/links/templates.ts):
  -- a calculation note sizes the drawings and specifies the equipment of the datasheets of its
  -- own work package.
  if p_origin = 'template' and not exists (
    select 1 from public.register_entry f
    join public.register_entry t on t.id = p_to_entry_id
    where f.id = p_from_entry_id and f.kind = 'calculation_note'
      and f.work_package_id is not distinct from t.work_package_id
      and (t.kind, p_kind) in (('drawing'::public.register_kind, 'sizes'::public.entry_link_kind),
        ('datasheet', 'specifies_equipment_of'))
  ) then
    raise exception 'the template of this document type proposes no such link'
      using errcode = 'AR061';
  end if;
  -- One act at a time on a pair.
  perform 1 from public.register_entry e where e.id in (p_from_entry_id, p_to_entry_id)
  order by e.id for no key update;
  if exists (
    select 1 from public.entry_link l
    where l.from_entry_id = p_from_entry_id and l.to_entry_id = p_to_entry_id and l.kind = p_kind
      and not exists (select 1 from public.entry_link_withdrawal w where w.link_id = l.id)
  ) then
    raise exception 'these entries are already linked so' using errcode = 'AR061';
  end if;
  insert into public.entry_link (project_id, from_entry_id, to_entry_id, kind, origin, author_id)
  values (v_project, p_from_entry_id, p_to_entry_id, p_kind, p_origin, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** A link made by mistake is withdrawn, with its reason. Its flags and decisions stay readable. */
create or replace function public.withdraw_entry_link(p_link_id uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_link public.entry_link;
  v_id uuid;
begin
  perform public.require_aal2();
  select l.* into v_link from public.entry_link l where l.id = p_link_id;
  perform public.require_scope_of('register_entry', v_link.from_entry_id);
  perform public.require_scope_of('register_entry', v_link.to_entry_id);
  perform public.require_role(v_link.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  if nullif(btrim(p_reason), '') is null then
    raise exception 'a withdrawal has its reason' using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.register_entry e where e.id in (v_link.from_entry_id, v_link.to_entry_id)
  order by e.id for no key update;
  if exists (select 1 from public.entry_link_withdrawal w where w.link_id = p_link_id) then
    raise exception 'this link is already withdrawn' using errcode = 'AR061';
  end if;
  insert into public.entry_link_withdrawal (project_id, link_id, reason, author_id)
  values (v_link.project_id, p_link_id, btrim(p_reason), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** A person clears a flag: the flagged entry was checked, or a new index of it started. */
create or replace function public.clear_entry_flag(
  p_flag_id uuid,
  p_outcome public.entry_flag_outcome,
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_flag public.entry_flag;
  v_id uuid;
begin
  perform public.require_aal2();
  select f.* into v_flag from public.entry_flag f where f.id = p_flag_id;
  perform public.require_scope_of('register_entry', v_flag.entry_id);
  perform public.require_scope_of('register_entry', v_flag.source_entry_id);
  perform public.require_role(v_flag.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  if p_outcome is null then
    raise exception 'a flag is cleared with its outcome' using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.register_entry e where e.id = v_flag.entry_id for no key update;
  if exists (select 1 from public.entry_flag_clearance c where c.flag_id = p_flag_id) then
    raise exception 'this flag is already cleared' using errcode = 'AR061';
  end if;
  insert into public.entry_flag_clearance (project_id, flag_id, outcome, note, author_id)
  values (v_flag.project_id, p_flag_id, p_outcome, nullif(btrim(p_note), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * At the sort of a remark, a person keeps or drops one of its possible impacts: the other end of a
 * link of the remarked entry. Until the rework package of that return is sent.
 */
create or replace function public.decide_remark_impact(p_comment_id uuid, p_link_id uuid,
  p_kept boolean)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_comment public.comment;
  v_entry uuid;
  v_link public.entry_link;
  v_impacted uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('comment', p_comment_id);
  select c.* into v_comment from public.comment c where c.id = p_comment_id;
  perform public.require_role(v_comment.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  v_entry := public.remarked_entry(p_comment_id);
  select l.* into v_link from public.entry_link l where l.id = p_link_id;
  v_impacted := case v_entry
    when v_link.from_entry_id then v_link.to_entry_id
    when v_link.to_entry_id then v_link.from_entry_id
  end;
  if p_kept is null or v_impacted is null
     or exists (select 1 from public.entry_link_withdrawal w where w.link_id = p_link_id) then
    raise exception 'a possible impact is a link in force of the remarked entry'
      using errcode = 'AR061';
  end if;
  perform public.require_scope_of('register_entry', v_entry);
  perform public.require_scope_of('register_entry', v_impacted);
  -- Only what can travel: a remark sorted to rework by a person, in the remarked entry's package
  -- (send_rework_package's filter).
  if v_comment.work_package_id is not null and v_comment.work_package_id is distinct from
     (select e.work_package_id from public.register_entry e where e.id = v_entry) then
    raise exception 'this remark is outside the work package of the remarked entry'
      using errcode = 'AR061';
  end if;
  -- One act at a time on the entry: send_rework_package freezes the decisions.
  perform 1 from public.register_entry e where e.id = v_entry for no key update;
  if exists (
    select 1 from public.rework_package k
    where k.entry_id = v_entry and k.return_document_id = v_comment.document_id
  ) then
    raise exception 'the rework package of this return is already sent' using errcode = 'AR005';
  end if;
  if (select s.action from public.remark_sort s
      where s.comment_id = p_comment_id and s.origin = 'human' order by s.seq desc limit 1)
     is distinct from 'rework' then
    raise exception 'a possible impact is kept or dropped on a remark sorted rework'
      using errcode = 'AR005';
  end if;
  insert into public.remark_impact (project_id, comment_id, entry_id, link_id, impacted_entry_id,
    kept, author_id)
  values (v_comment.project_id, p_comment_id, v_entry, p_link_id, v_impacted, p_kept, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
