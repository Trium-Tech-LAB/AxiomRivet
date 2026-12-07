-- R19a (maintainer, 2026-12-07): every input of a check filled from the calculation note. A
-- validated item without an outcome fills one input of a check another item of the same note
-- opened; its value is entered as a passage of the note and validated by the same action, and
-- the item records the outcome `check` with that check, so its state follows the check's result.

create function public.bind_note_item_input(
  p_item_id uuid,
  p_check_id uuid,
  p_input_name text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.note_item;
  v_check public.rule_check;
  v_input uuid;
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
  if v_row.unit is null then
    raise exception 'item % has no unit to enter as an input', p_item_id
      using errcode = 'invalid_parameter_value';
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
  v_input := public.enter_check_input(p_check_id, p_input_name, v_row.value, v_row.unit,
    'passage', v_row.fragment_id, v_row.passage);
  perform public.decide_check_input(v_input, 'validated');
  insert into public.note_item_outcome (project_id, document_id, item_id, kind, check_id,
    input_name, author_id)
  values (v_row.project_id, v_row.document_id, p_item_id, 'check', p_check_id, p_input_name,
    auth.uid());
  return v_input;
end;
$$;

revoke all on function public.bind_note_item_input(uuid, uuid, text) from public, anon;
grant execute on function public.bind_note_item_input(uuid, uuid, text) to authenticated;

-- The input each item fills, shown beside the item.
drop function public.note_items(uuid);
create function public.note_items(p_document_id uuid)
returns table (item_id uuid, row_id uuid, seq bigint, status public.requirement_status,
  quantity text, value text, unit text, inputs text[], fragment_id uuid, passage text,
  anchor jsonb, origin text, model text, state text, outcome public.note_item_outcome_kind,
  reason text, decided_by uuid, check_id uuid, rule public.check_rule, object_label text,
  result_state text, assurance public.assurance_level, indicative boolean, input_name text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_external boolean;
begin
  perform public.require_aal2();
  if not public.can_read_note(p_document_id) then
    raise exception 'note % not found', p_document_id using errcode = 'insufficient_privilege';
  end if;
  v_external := public.access_level(
    (select d.project_id from public.document d where d.id = p_document_id)) = 'external';
  return query
  select n.item_id, n.id, n.seq, n.status, n.quantity, n.value, n.unit, n.inputs, n.fragment_id,
    n.passage, n.anchor, n.origin, n.model, s.state, o.kind,
    case when v_external then null else o.reason end,
    case
      when v_external then null
      when o.id is not null then o.author_id
      when n.status <> 'proposed' then n.author_id
    end,
    c.id, c.rule, c.object_label,
    public.displayed_check_state(r.state::text, r.rule, r.rule_version), r.assurance,
    r.rule_version is not null
      and public.subject_status('rule', r.rule::text, r.rule_version) <> 'validated',
    o.input_name
  from public.note_item_states(p_document_id) s
  join public.note_item n on n.id = s.row_id
  left join public.note_item_outcome o on o.id = s.outcome_id
  left join public.rule_check c on c.id = s.check_id
  left join public.check_result r on r.id = s.result_id
  order by n.seq;
end;
$$;

revoke all on function public.note_items(uuid) from public, anon;
grant execute on function public.note_items(uuid) to authenticated;

-- A passage cited by a check input holds at least three letters or digits, so that a bare number
-- is never a citation. A note's value is cited as the reader found it ("80 %", "−5 °C"): the
-- person validated that very item, on that very fragment of the note, and the item's passage has
-- no such minimum. So the minimum holds for every check except a check of a calculation note,
-- whose values are always the passages of that note's items (check_input_note_source).
alter table public.check_input drop constraint check_input_passage_check;
alter table public.check_input add constraint check_input_passage_check
  check (passage is null or char_length(regexp_replace(passage, '[^[:alnum:]]', '', 'g')) >= 1);

create function public.check_input_passage_length() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.passage is not null
     and char_length(regexp_replace(new.passage, '[^[:alnum:]]', '', 'g')) < 3
     and not exists (
       select 1 from public.rule_check c join public.deliverable d on d.id = c.deliverable_id
       where c.id = new.check_id and d.note_document_id is not null
     ) then
    raise exception 'a cited passage holds at least three letters or digits'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

revoke all on function public.check_input_passage_length() from public, anon, authenticated;

create trigger check_input_passage_length before insert on public.check_input
  for each row execute function public.check_input_passage_length();
