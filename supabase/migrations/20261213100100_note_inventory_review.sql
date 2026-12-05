-- R19, adversarial review of 20261213100000_note_inventory.sql:
-- - a result that computed nothing (not_verifiable, not_checked) leaves its item pending
--   (`not_computed`), never "checked by the engine";
-- - an item whose check is pending may still be marked "not checked by the engine" or reasoned
--   not applicable, so a check that can no longer run does not block its note for good;
-- - a note superseded by a document at the entry's current index turns its checks to_revalidate
--   whatever their results, takes no new check, and only a document at the current index flags
--   the others;
-- - a note check's values are cited passages of the note only (no drawing zone, whose value is
--   typed), and the input a validated item fills is never entered again;
-- - a note check's requirement belongs to the note entry's work package, or to none;
-- - a proposal and the settled-note guard of the same note are serialised;
-- - nobody is shown as the decider of a proposal; a design office reads no review reason.

-- The input of the check the item's value fills, bound by create_note_check.
alter table public.note_item_outcome
  add column input_name text check (input_name is null or char_length(input_name) between 1 and 40);

-- A note is superseded once the entry's current index has its own document.
create function public.note_superseded(p_document_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.document d
    join public.register_entry_state s on s.entry_id = d.register_entry_id
    join public.document n on n.register_entry_id = d.register_entry_id
      and n.index_label = s.index_label and n.type = 'execution_document'
    where d.id = p_document_id and d.index_label is distinct from s.index_label
  );
$$;

create or replace function public.note_item_states(p_document_id uuid)
returns table (item_id uuid, row_id uuid, outcome_id uuid, check_id uuid, result_id uuid,
  state text)
language sql stable security definer set search_path = '' as $$
  select i.item_id, i.id, o.id, o.check_id, r.id,
    case
      when i.status = 'rejected' then 'rejected'
      when i.status = 'proposed' then 'proposed'
      when o.kind is null then 'validated'
      when o.kind = 'not_checked' then 'not_checked'
      when o.kind = 'reviewed' then 'reviewed'
      when o.kind = 'not_applicable' then 'not_applicable'
      when public.note_superseded(p_document_id) then 'to_revalidate'
      when r.id is null then 'awaiting_run'
      when exists (select 1 from public.check_revalidation v where v.result_id = r.id)
        then 'to_revalidate'
      when r.state = 'not_applicable' then 'not_applicable'
      when r.state in ('not_verifiable', 'not_checked') then 'not_computed'
      else 'checked'
    end
  from (
    select distinct on (n.item_id) n.* from public.note_item n
    where n.document_id = p_document_id order by n.item_id, n.seq desc
  ) i
  left join lateral (
    select * from public.note_item_outcome o where o.item_id = i.item_id
    order by o.seq desc limit 1
  ) o on true
  left join lateral (
    select x.id, x.state from public.check_result x where x.check_id = o.check_id
    order by x.seq desc limit 1
  ) r on o.kind = 'check';
$$;

create or replace function public.is_note_pending(p_state text) returns boolean
language sql immutable set search_path = '' as $$
  select p_state in ('proposed', 'validated', 'not_checked', 'awaiting_run', 'to_revalidate',
    'not_computed');
$$;

-- Serialised with propose_note_item on the same note.
create or replace function public.require_note_settled(p_document_id uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_pending integer;
  v_items integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('axr.note:' || p_document_id::text, 0));
  select count(*) filter (where public.is_note_pending(s.state)), count(*)
  into v_pending, v_items
  from public.note_item_states(p_document_id) s;
  if v_items = 0 then
    raise exception 'calculation note % has no inventory yet', p_document_id using errcode = 'AR070';
  end if;
  if v_pending > 0 then
    raise exception 'calculation note % has % pending items', p_document_id, v_pending
      using errcode = 'AR070';
  end if;
end;
$$;

-- Only a document at the entry's current index revises the others.
create or replace function public.flag_note_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.type <> 'execution_document' or new.register_entry_id is null
     or new.index_label is distinct from (
       select s.index_label from public.register_entry_state s
       where s.entry_id = new.register_entry_id) then
    return new;
  end if;
  insert into public.check_revalidation (project_id, check_id, result_id, cause, cause_id, reason)
  select r.project_id, r.check_id, r.id, 'note_revised', new.id,
    format('note revised: index %s, %s', new.index_label, new.file_name)
  from public.document o
  join public.deliverable d on d.note_document_id = o.id
  join public.rule_check c on c.deliverable_id = d.id
  cross join lateral (
    select x.* from public.check_result x where x.check_id = c.id order by x.seq desc limit 1
  ) r
  where o.register_entry_id = new.register_entry_id
    and o.index_label is distinct from new.index_label
    and not exists (select 1 from public.check_revalidation v where v.result_id = r.id);
  return new;
end;
$$;

create or replace function public.check_input_note_source() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_note uuid;
begin
  select d.note_document_id into v_note
  from public.rule_check c join public.deliverable d on d.id = c.deliverable_id
  where c.id = new.check_id;
  if v_note is null then
    return new;
  end if;
  if not (new.source = 'passage' and exists (
    select 1 from public.fragment f where f.id = new.fragment_id and f.document_id = v_note
  )) then
    raise exception 'a value of a check of a calculation note is a passage of that note'
      using errcode = 'AR071';
  end if;
  if exists (
    select 1 from public.note_item_outcome o
    where o.check_id = new.check_id and o.input_name = new.name
  ) then
    raise exception 'input % of this check is the value of a validated item', new.name
      using errcode = 'AR071';
  end if;
  return new;
end;
$$;

create or replace function public.propose_note_item(
  p_document_id uuid,
  p_quantity text,
  p_value text,
  p_unit text,
  p_inputs text[],
  p_fragment_id uuid,
  p_passage text,
  p_anchor jsonb default null,
  p_origin text default 'manual',
  p_model text default null,
  p_prompt_version text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project := public.require_note_checker(p_document_id);
  if exists (select 1 from unnest(coalesce(p_inputs, '{}')) n
             where char_length(btrim(n)) not between 1 and 100) then
    raise exception 'an input is named in 1 to 100 characters' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('axr.note:' || p_document_id::text, 0));
  insert into public.note_item (project_id, document_id, status, quantity, value, unit, inputs,
    fragment_id, passage, anchor, origin, model, prompt_version, author_id)
  values (v_project, p_document_id, 'proposed', btrim(p_quantity), p_value,
    nullif(btrim(p_unit), ''), coalesce(p_inputs, '{}'), p_fragment_id, p_passage, p_anchor,
    p_origin, p_model, p_prompt_version, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- A pending check (not run, to revalidate, or computing nothing) may give way to "not checked by
-- the engine" or a reasoned not applicable.
create or replace function public.record_note_item_outcome(
  p_item_id uuid, p_kind public.note_item_outcome_kind, p_reason text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.note_item;
  v_last public.note_item_outcome_kind;
  v_state text;
  v_open boolean;
  v_id uuid;
begin
  perform public.require_aal2();
  v_row := public.validated_note_item(p_item_id);
  select o.kind into v_last from public.note_item_outcome o where o.item_id = p_item_id
  order by o.seq desc limit 1;
  select s.state into v_state from public.note_item_states(v_row.document_id) s
  where s.item_id = p_item_id;
  v_open := v_last is null
    or (v_last = 'check' and v_state in ('awaiting_run', 'to_revalidate', 'not_computed'));
  if p_kind = 'check' then
    raise exception 'a check is created with create_note_check' using errcode = 'invalid_parameter_value';
  end if;
  if (p_kind = 'not_checked' and not v_open)
     or (p_kind = 'reviewed' and v_last is distinct from 'not_checked')
     or (p_kind = 'not_applicable' and not v_open and v_last is distinct from 'not_checked') then
    raise exception 'item % cannot go from % to %', p_item_id, v_state, p_kind
      using errcode = 'AR005';
  end if;
  insert into public.note_item_outcome (project_id, document_id, item_id, kind, reason, author_id)
  values (v_row.project_id, v_row.document_id, p_item_id, p_kind, nullif(btrim(p_reason), ''),
    auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.create_note_check(
  p_item_id uuid,
  p_requirement_id uuid,
  p_rule public.check_rule,
  p_object_label text,
  p_input_name text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.note_item;
  v_package uuid;
  v_deliverable uuid;
  v_check uuid;
  v_input uuid;
begin
  perform public.require_aal2();
  v_row := public.validated_note_item(p_item_id);
  if exists (select 1 from public.note_item_outcome o where o.item_id = p_item_id) then
    raise exception 'item % already has an outcome', p_item_id using errcode = 'AR005';
  end if;
  if public.note_superseded(v_row.document_id) then
    raise exception 'note % is superseded by a later index', v_row.document_id
      using errcode = 'AR005';
  end if;
  if p_input_name is not null and v_row.unit is null then
    raise exception 'item % has no unit to enter as an input', p_item_id
      using errcode = 'invalid_parameter_value';
  end if;
  select e.work_package_id into v_package
  from public.document x join public.register_entry e on e.id = x.register_entry_id
  where x.id = v_row.document_id;
  if exists (
    select 1 from public.requirement q
    where q.id = p_requirement_id and q.work_package_id is not null
      and q.work_package_id is distinct from v_package
  ) then
    raise exception 'requirement % belongs to another work package than the note', p_requirement_id
      using errcode = 'AR071';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('axr.note:' || v_row.document_id::text, 0));
  select d.id into v_deliverable from public.deliverable d
  where d.note_document_id = v_row.document_id;
  if v_deliverable is null then
    insert into public.deliverable (project_id, title, work_package_id, note_document_id,
      created_by)
    select v_row.project_id, left(concat_ws(' ', e.code, x.index_label, '-', e.title), 200),
      e.work_package_id, x.id, auth.uid()
    from public.document x join public.register_entry e on e.id = x.register_entry_id
    where x.id = v_row.document_id
    returning id into v_deliverable;
  end if;
  v_check := public.create_check(v_deliverable, p_requirement_id, p_rule, p_object_label);
  if p_input_name is not null then
    v_input := public.enter_check_input(v_check, p_input_name, v_row.value, v_row.unit,
      'passage', v_row.fragment_id, v_row.passage);
    perform public.decide_check_input(v_input, 'validated');
  end if;
  insert into public.note_item_outcome (project_id, document_id, item_id, kind, check_id,
    input_name, author_id)
  values (v_row.project_id, v_row.document_id, p_item_id, 'check', v_check, p_input_name,
    auth.uid());
  return v_check;
end;
$$;

create or replace function public.note_items(p_document_id uuid)
returns table (item_id uuid, row_id uuid, seq bigint, status public.requirement_status,
  quantity text, value text, unit text, inputs text[], fragment_id uuid, passage text,
  anchor jsonb, origin text, model text, state text, outcome public.note_item_outcome_kind,
  reason text, decided_by uuid, check_id uuid, rule public.check_rule, object_label text,
  result_state text, assurance public.assurance_level, indicative boolean)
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
      and public.subject_status('rule', r.rule::text, r.rule_version) <> 'validated'
  from public.note_item_states(p_document_id) s
  join public.note_item n on n.id = s.row_id
  left join public.note_item_outcome o on o.id = s.outcome_id
  left join public.rule_check c on c.id = s.check_id
  left join public.check_result r on r.id = s.result_id
  order by n.seq;
end;
$$;

revoke execute on function public.note_superseded from public, anon, authenticated;
