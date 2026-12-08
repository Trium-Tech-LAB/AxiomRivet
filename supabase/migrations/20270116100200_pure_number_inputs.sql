-- R64 to R67 follow-up: a pure number written without a unit in a calculation note (C = 120, a
-- power factor of 0,85, a loss coefficient of 0,5) fills an input the engine reads as a pure
-- number, entered with the unit `1`. Before, an item without a unit could fill no input, and a
-- note had to write a coefficient as a percentage (12 000 %) to be read.

-- The inputs the engine reads as a pure number (Dimension::Ratio in engine/src), by name; a list
-- input by its prefix and field. Mirrored by PURE_NUMBER_INPUT in src/lib/checks/rules.ts, which
-- a unit test compares with the engine's sources.
create function public.pure_number_input_pattern() returns text
language sql immutable set search_path = '' as $$
  select '^(coefficient|power_factor|phase_factor|device_factor|laminar_limit|directivity'
    || '|fitting\.[1-9][0-9]*\.zeta|consumer\.[1-9][0-9]*\.(utilisation|simultaneity)'
    || '|correction\.[1-9][0-9]*|factor\.[1-9][0-9]*)$'
$$;

revoke all on function public.pure_number_input_pattern() from public, anon, authenticated;

create or replace function public.bind_note_item_input(
  p_item_id uuid,
  p_check_id uuid,
  p_input_name text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.note_item;
  v_check public.rule_check;
  v_input uuid;
  v_unit text;
begin
  perform public.require_aal2();
  v_row := public.validated_note_item(p_item_id);
  if p_input_name is null or btrim(p_input_name) = '' then
    raise exception 'an input name is required' using errcode = 'invalid_parameter_value';
  end if;
  if public.note_superseded(v_row.document_id) then
    raise exception 'note % is superseded by a later index', v_row.document_id
      using errcode = 'AR005';
  end if;
  -- A pure number (a Hazen-Williams coefficient, a power factor, a loss coefficient) is written
  -- without a unit: it enters as the unit `1`, and only into an input the engine reads as a pure
  -- number. Any other item without a unit is refused, as before.
  if v_row.unit is null then
    if p_input_name !~ public.pure_number_input_pattern() then
      raise exception 'item % has no unit to enter as an input', p_item_id
        using errcode = 'invalid_parameter_value';
    end if;
    v_unit := '1';
  else
    v_unit := v_row.unit;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('axr.note:' || v_row.document_id::text, 0));
  if exists (select 1 from public.note_item_outcome o where o.item_id = p_item_id) then
    raise exception 'item % already has an outcome', p_item_id using errcode = 'AR005';
  end if;
  -- The check belongs to this note: its deliverable is the note's own.
  select c.* into v_check from public.rule_check c
  join public.deliverable d on d.id = c.deliverable_id and d.project_id = c.project_id
  where c.id = p_check_id and c.project_id = v_row.project_id
    and d.note_document_id = v_row.document_id;
  if v_check.id is null then
    raise exception 'check % is not a check of this note', p_check_id
      using errcode = 'AR005';
  end if;
  -- One value per input: an input already entered, by hand or from another item, is not
  -- replaced from here (the checks screen enters a new version, with its own trace).
  perform pg_advisory_xact_lock(hashtextextended('axr.check:' || p_check_id::text, 0));
  if exists (select 1 from public.check_input i
             where i.check_id = p_check_id and i.name = p_input_name) then
    raise exception 'input % of check % is already entered', p_input_name, p_check_id
      using errcode = 'AR005';
  end if;
  v_input := public.enter_check_input(p_check_id, p_input_name, v_row.value, v_unit,
    'passage', v_row.fragment_id, v_row.passage);
  perform public.decide_check_input(v_input, 'validated');
  insert into public.note_item_outcome (project_id, document_id, item_id, kind, check_id,
    input_name, author_id)
  values (v_row.project_id, v_row.document_id, p_item_id, 'check', p_check_id, p_input_name,
    auth.uid());
  return v_input;
end;
$$;
