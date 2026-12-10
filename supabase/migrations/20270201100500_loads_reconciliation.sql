-- R100, part 1 (docs/ROADMAP.md, version 1.9): the electrical loads reconciled between trades.
--
-- Computed when read (src/lib/loads/): each equipment line of a package that is not an electrical
-- power one, stating an electrical power in a validated item of a current note of its package or
-- in a datasheet value a person validated as a check input, is looked for by its tag in the
-- validated items of the current notes of the electrical power packages (R50). The server lists
-- what is missing on either side and the pairs whose written powers differ, compared as written
-- values and units, never by the rule engine: nothing is a check result. No table is added.
--
-- Here: the subject of the R5a catalog (not validated until a person's recorded review), and the
-- feedback on one of its items or on a list as a whole, as R27, R61 and R68 take it. Like theirs,
-- the items are computed when read and are not drawn by the sampled audit (evals/AUDIT.md).

-- Fire safety: its items include smoke control, fire detection and sprinkler equipment, so
-- until a person's recorded review it lists possible gaps only and never says that none is found.
insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'trade_loads_reconciliation', 1, true, true);

alter table public.feedback drop constraint feedback_detail_computed;
alter table public.feedback add constraint feedback_detail_computed
  check ((subject_kind in ('duration_value', 'smoke_reconciliation_item',
    'lighting_reconciliation_item', 'fire_detection_reconciliation_item',
    'sprinkler_reconciliation_item', 'load_reconciliation_item')) = (detail is not null));

-- send_feedback refuses it, as it refuses every computed result: require_scope_of returns.
do $$
declare
  v_def text;
  v_old constant text :=
    E'when \'duration_value\', \'smoke_reconciliation_item\', \'lighting_reconciliation_item\', \'fire_detection_reconciliation_item\', \'sprinkler_reconciliation_item\' then';
begin
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if position(v_old in v_def) = 0 then
    raise exception 'require_scope_of: expected its computed-result branch';
  end if;
  execute replace(v_def, v_old,
    E'when \'duration_value\', \'smoke_reconciliation_item\', \'lighting_reconciliation_item\', \'fire_detection_reconciliation_item\', \'sprinkler_reconciliation_item\', \'load_reconciliation_item\' then');
end;
$$;

/** Whether the caller reads a piece of equipment, as the policy of public.equipment reads it. */
create function public.reads_equipment(p_equipment_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.equipment q
    where q.id = p_equipment_id
      and (public.access_level(q.project_id) = 'full'
        or (public.access_level(q.project_id) = 'limited'
          and q.work_package_id = any (public.my_work_packages(q.project_id)))));
$$;

-- A possible gap of the reconciliation, or one of its lists as a whole (no tag) for a "missed".
-- The database checks that what is reported is something the caller reads:
--   stated_not_in_balance, not_sought: the anchor is a piece of equipment the caller reads, of a
--     package that is not an electrical power one, and the tag is its own;
--   powers_differ: the same, and the item (zone_id) is the current version, validated, of a note
--     item of a document of an electrical power package that the caller reads, naming the tag;
--   balance_not_on_list: the anchor is such a note item, naming the tag, and no piece of
--     equipment the caller reads has that tag (a limited account reads only its packages' lines).
-- Whether the item is in the list as the screen computed it is not recomputed here: the server
-- reads the pattern and the notes; the report keeps what was shown.
create function public.send_loads_feedback(
  p_anchor_id uuid,
  p_locator jsonb,
  p_category public.feedback_category,
  p_comment text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_list text := p_locator ->> 'list';
  v_tag text := upper(p_locator ->> 'tag');
  v_key text;
  v_item uuid;
  v_project uuid;
  v_equipment public.equipment;
  v_id uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null or p_anchor_id is null or p_locator is null
     or jsonb_typeof(p_locator) <> 'object'
     or v_list is null or v_list not in ('stated_not_in_balance', 'balance_not_on_list',
       'powers_differ', 'not_sought')
     or (v_tag is not null and v_tag !~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$')
     or coalesce(p_locator ->> 'zone_id', '') !~ ('(' || v_uuid || ')|^$') then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  v_item := nullif(p_locator ->> 'zone_id', '')::uuid;
  v_key := regexp_replace(upper(coalesce(v_tag, '')), '[-_./ ]', '', 'g');
  if v_tag is null then
    -- The list as a whole: the anchor is the project. A list of the power balance's side needs an
    -- electrical power package the caller reads; the tags not looked for are listed to anyone.
    if v_item is not null or (v_list <> 'not_sought' and not exists (
        select 1 from public.work_package w
        where w.project_id = p_anchor_id and w.trade = 'electrical_power'
          and public.in_scope(p_anchor_id, w.id))) then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    end if;
    v_project := p_anchor_id;
  elsif v_list = 'balance_not_on_list' then
    select i.project_id into v_project from public.note_item i
    where i.id = p_anchor_id and i.status = 'validated'
      and not exists (select 1 from public.note_item n where n.item_id = i.item_id and n.seq > i.seq)
      and public.can_read_document(i.document_id)
      and public.document_in_trade(i.document_id, 'electrical_power')
      and public.text_names_tag(concat_ws(' ', i.quantity, i.passage,
        array_to_string(i.inputs, ' ')), v_tag);
    if v_project is null or v_item is not null or exists (
        select 1 from public.equipment q where q.project_id = v_project and q.tag_key = v_key
          and public.reads_equipment(q.id)) then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    end if;
  else
    select * into v_equipment from public.equipment q where q.id = p_anchor_id;
    if v_equipment.id is null or not public.reads_equipment(p_anchor_id)
       or v_equipment.tag <> v_tag
       or exists (select 1 from public.work_package w where w.id = v_equipment.work_package_id
         and w.trade = 'electrical_power') then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    end if;
    v_project := v_equipment.project_id;
    if (v_list = 'powers_differ') <> (v_item is not null) or (v_item is not null and not exists (
        select 1 from public.note_item i
        where i.id = v_item and i.project_id = v_project and i.status = 'validated'
          and not exists (select 1 from public.note_item n
            where n.item_id = i.item_id and n.seq > i.seq)
          and public.can_read_document(i.document_id)
          and public.document_in_trade(i.document_id, 'electrical_power')
          and public.text_names_tag(concat_ws(' ', i.quantity, i.passage,
            array_to_string(i.inputs, ' ')), v_equipment.tag))) then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    end if;
  end if;
  if v_project is null or not public.is_member(v_project)
     or public.access_level(v_project) not in ('full', 'limited') then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.feedback (project_id, subject_kind, subject_id, subject_key, subject_version,
    category, comment, author_id, detail)
  values (v_project, 'load_reconciliation_item', p_anchor_id,
    'trade_loads_reconciliation', 1, p_category, nullif(btrim(p_comment), ''), auth.uid(),
    jsonb_build_object('list', v_list, 'tag', v_tag, 'zone_id', v_item, 'anchor_id', p_anchor_id))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.reads_equipment, public.send_loads_feedback
  from public, anon, authenticated, service_role;
grant execute on function public.send_loads_feedback to authenticated;
