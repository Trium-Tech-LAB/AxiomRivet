-- R19 (step 60 of docs/PLAN-v3.md): the inventory of a calculation note and its checks.
--
-- A note is an execution document of a register entry of kind `calculation_note` (R15). The model
-- proposes the calculations it states, each cited by an exact substring of one of the note's
-- fragments; a person of the internal party validates, corrects or rejects each item (invariant 3).
-- A validated item then becomes a check (an existing rule_check under the note's own deliverable,
-- its values cited from that note only) or is marked "not checked by the engine", which a person
-- reviews with a reason; a reasoned `not_applicable` closes it too. A note does not leave internal
-- checking (register verification, workflow step 24) while an item is pending. A new note
-- document of the same entry turns the checks of the earlier ones `to_revalidate` (step 25).
-- The design office that produces the entry reads its notes' items and results through
-- note_list and note_items, never derogations. Every row is inserted, never updated.

-- 1. The note of a deliverable ----------------------------------------------------------------------

-- The deliverable that holds the checks of one note; its checks cite that note only.
alter table public.deliverable
  add column note_document_id uuid unique,
  add foreign key (note_document_id, project_id) references public.document (id, project_id);

-- 2. Tables -------------------------------------------------------------------------------------------

create type public.note_item_outcome_kind as enum (
  'check', 'not_checked', 'reviewed', 'not_applicable'
);

-- One row per version of an inventory item; the latest row of an item_id is authoritative.
create table public.note_item (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  item_id uuid not null default gen_random_uuid(),
  revises_id uuid,
  status public.requirement_status not null,
  -- What the note computes, as the note names it.
  quantity text not null check (char_length(btrim(quantity)) between 1 and 200),
  -- Ungrouped, point as decimal mark, as the note's reader writes it.
  value text not null check (value ~ '^-?[0-9]{1,12}([.][0-9]{1,12})?$'),
  unit text check (unit is null or char_length(btrim(unit)) between 1 and 20),
  -- The inputs the note names for it.
  inputs text[] not null default '{}' check (cardinality(inputs) <= 20),
  fragment_id uuid not null,
  passage text not null check (char_length(btrim(passage)) between 1 and 2000),
  -- Where the value sits in the file (page and rectangle, or sheet, cell and formula as written).
  anchor jsonb check (anchor is null or jsonb_typeof(anchor) = 'object'),
  origin text not null check (origin in ('llm', 'manual')),
  model text check (char_length(model) <= 200),
  prompt_version text check (char_length(prompt_version) <= 50),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id),
  foreign key (revises_id, project_id) references public.note_item (id, project_id),
  check ((origin = 'llm') = (model is not null)),
  unique (id, project_id)
);
create index note_item_document_idx on public.note_item (document_id, item_id, seq desc);

-- What became of a validated item: a check, "not checked by the engine", the human review of such
-- an item, or a reasoned not applicable. The latest row of an item is authoritative.
create table public.note_item_outcome (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  item_id uuid not null,
  kind public.note_item_outcome_kind not null,
  check_id uuid,
  reason text check (reason is null or char_length(btrim(reason)) between 1 and 2000),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id),
  foreign key (check_id, project_id) references public.rule_check (id, project_id),
  check ((kind = 'check') = (check_id is not null)),
  check (kind not in ('reviewed', 'not_applicable') or reason is not null)
);
create index note_item_outcome_item_idx on public.note_item_outcome (item_id, seq desc);

-- Invariant 2, and one note per item: the passage is an exact substring of a fragment of the
-- item's own note, which is a calculation note of the register; a version stays on its item.
create function public.note_item_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.document d join public.register_entry e on e.id = d.register_entry_id
    where d.id = new.document_id and d.type = 'execution_document' and e.kind = 'calculation_note'
  ) then
    raise exception 'document % is not a calculation note of the register', new.document_id
      using errcode = 'AR071';
  end if;
  if not exists (
    select 1 from public.fragment f
    where f.id = new.fragment_id and f.document_id = new.document_id
      and strpos(f.text, new.passage) > 0
  ) then
    raise exception 'the cited passage is not an exact substring of a fragment of this note'
      using errcode = 'AR071';
  end if;
  if new.revises_id is not null and not exists (
    select 1 from public.note_item n
    where n.id = new.revises_id and n.item_id = new.item_id and n.document_id = new.document_id
  ) then
    raise exception 'a version revises its own item' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger note_item_guard before insert on public.note_item
for each row execute function public.note_item_guard();

do $$
declare
  t text;
begin
  foreach t in array array['note_item', 'note_item_outcome'] loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy second_factor on public.%I as restrictive for all to authenticated '
      'using ((select public.require_aal2())) with check ((select public.require_aal2()))', t);
    -- Our accounts, within their work packages; a design office reads through note_items.
    execute format('create policy %1$s_select on public.%1$s for select to authenticated
      using (project_id in (select public.full_projects())
        or (project_id in (select public.limited_projects())
          and document_id in (select public.readable_documents())))', t);
  end loop;
end;
$$;

revoke all on public.note_item, public.note_item_outcome from anon, authenticated;
grant select on public.note_item, public.note_item_outcome to authenticated;
revoke insert, update, delete, truncate on public.note_item, public.note_item_outcome
  from service_role;
revoke all on sequence public.note_item_seq_seq, public.note_item_outcome_seq_seq
  from anon, authenticated;

-- 3. The state of each item ---------------------------------------------------------------------------

-- Pending: proposed, validated without a decision, not checked and not yet reviewed, a check without
-- a result, or a check whose result is to revalidate. Done: checked by the engine, reviewed by a
-- person, not applicable. Rejected items count apart.
create function public.note_item_states(p_document_id uuid)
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
      when r.id is null then 'awaiting_run'
      when exists (select 1 from public.check_revalidation v where v.result_id = r.id)
        then 'to_revalidate'
      when r.state = 'not_applicable' then 'not_applicable'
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

create function public.is_note_pending(p_state text) returns boolean
language sql immutable set search_path = '' as $$
  select p_state in ('proposed', 'validated', 'not_checked', 'awaiting_run', 'to_revalidate');
$$;

-- AR070 while a note has no inventory or a pending item.
create function public.require_note_settled(p_document_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_pending integer;
  v_items integer;
begin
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

-- 4. Guards on the workflow ---------------------------------------------------------------------------

-- Register: an index of a calculation note is not verified while a note imported at that index
-- has a pending item.
create function public.note_verification_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_document uuid;
begin
  if new.kind <> 'verified' then
    return new;
  end if;
  for v_document in
    select d.id from public.document d join public.register_entry e on e.id = d.register_entry_id
    where d.register_entry_id = new.entry_id and d.index_label = new.index_label
      and d.type = 'execution_document' and e.kind = 'calculation_note'
  loop
    perform public.require_note_settled(v_document);
  end loop;
  return new;
end;
$$;
create trigger note_verification_guard before insert on public.register_index_event
for each row execute function public.note_verification_guard();

-- Workflow (step 24): a revision of a note's deliverable is not validated out of checking while
-- the note has a pending item.
create function public.note_checking_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_document uuid;
begin
  if new.action <> 'validate' then
    return new;
  end if;
  select d.note_document_id into v_document
  from public.revision r join public.deliverable d on d.id = r.deliverable_id
  where r.id = new.revision_id;
  if v_document is not null then
    perform public.require_note_settled(v_document);
  end if;
  return new;
end;
$$;
create trigger note_checking_guard before insert on public.revision_transition
for each row execute function public.note_checking_guard();

-- A value of a note's check is cited from that note: a passage of one of its fragments or a zone
-- of its pages, never a figure typed in or taken from another note.
create function public.check_input_note_source() returns trigger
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
  if not (
    (new.source = 'passage' and exists (
      select 1 from public.fragment f where f.id = new.fragment_id and f.document_id = v_note
    ))
    or (new.source = 'drawing_zone' and new.document_id = v_note)
  ) then
    raise exception 'a value of a check of a calculation note is cited from that note'
      using errcode = 'AR071';
  end if;
  return new;
end;
$$;
create trigger check_input_note_source before insert on public.check_input
for each row execute function public.check_input_note_source();

-- Step 25: a new document of a note's register entry turns the checks of its earlier documents
-- to_revalidate.
alter table public.check_revalidation drop constraint check_revalidation_cause_check;
alter table public.check_revalidation add constraint check_revalidation_cause_check
  check (cause in ('requirement_version', 'input_value', 'note_revised'));

create function public.flag_note_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.type <> 'execution_document' or new.register_entry_id is null then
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
  where o.register_entry_id = new.register_entry_id and o.id <> new.id
    and not exists (select 1 from public.check_revalidation v where v.result_id = r.id);
  return new;
end;
$$;
create trigger flag_note_revision after insert on public.document
for each row execute function public.flag_note_revision();

-- 5. Functions ----------------------------------------------------------------------------------------

-- The caller is a person of the internal party with a role that checks notes, within the note's
-- work packages (42501 otherwise). Returns the note's project.
create function public.require_note_checker(p_document_id uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_project uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('document', p_document_id);
  select d.project_id into v_project from public.document d where d.id = p_document_id;
  if v_project is null or auth.uid() is null
     or public.access_level(v_project) not in ('full', 'limited') then
    raise exception 'only a person of the internal party decides on a note'
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_role(v_project, array['producer', 'checker']::public.project_role[]);
  return v_project;
end;
$$;

-- A proposed item, from the model or typed by a person; proposed until a person decides.
create function public.propose_note_item(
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
  insert into public.note_item (project_id, document_id, status, quantity, value, unit, inputs,
    fragment_id, passage, anchor, origin, model, prompt_version, author_id)
  values (v_project, p_document_id, 'proposed', btrim(p_quantity), p_value,
    nullif(btrim(p_unit), ''), coalesce(p_inputs, '{}'), p_fragment_id, p_passage, p_anchor,
    p_origin, p_model, p_prompt_version, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- Validates (as written or corrected) or rejects the current version of an item, before any
-- outcome: a correction keeps the item's fragment and needs its passage to be found there again.
create function public.decide_note_item(
  p_revises_id uuid,
  p_status public.requirement_status,
  p_quantity text default null,
  p_value text default null,
  p_unit text default null,
  p_passage text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.note_item;
  v_current uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select * into v_row from public.note_item n where n.id = p_revises_id;
  if v_row.id is null then
    raise exception 'item % not found', p_revises_id using errcode = 'insufficient_privilege';
  end if;
  perform public.require_note_checker(v_row.document_id);
  if p_status is distinct from 'validated' and p_status is distinct from 'rejected' then
    raise exception 'a decision validates or rejects' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('axr.note_item:' || v_row.item_id::text, 0));
  select n.id into v_current from public.note_item n
  where n.item_id = v_row.item_id order by n.seq desc limit 1;
  if v_current <> p_revises_id then
    raise exception 'item version % is no longer the current one', p_revises_id
      using errcode = 'AR003';
  end if;
  if exists (select 1 from public.note_item_outcome o where o.item_id = v_row.item_id) then
    raise exception 'item % already has an outcome', v_row.item_id using errcode = 'AR005';
  end if;
  insert into public.note_item (project_id, document_id, item_id, revises_id, status, quantity,
    value, unit, inputs, fragment_id, passage, anchor, origin, model, prompt_version, author_id)
  values (v_row.project_id, v_row.document_id, v_row.item_id, v_row.id, p_status,
    coalesce(btrim(p_quantity), v_row.quantity), coalesce(p_value, v_row.value),
    case when p_unit is null then v_row.unit else nullif(btrim(p_unit), '') end, v_row.inputs,
    v_row.fragment_id, coalesce(p_passage, v_row.passage), v_row.anchor, v_row.origin,
    v_row.model, v_row.prompt_version, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- The current version of an item, validated, locked for the caller's decision.
create function public.validated_note_item(p_item_id uuid) returns public.note_item
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.note_item;
begin
  select * into v_row from public.note_item n where n.item_id = p_item_id
  order by n.seq desc limit 1;
  if v_row.id is null then
    raise exception 'item % not found', p_item_id using errcode = 'insufficient_privilege';
  end if;
  perform public.require_note_checker(v_row.document_id);
  perform pg_advisory_xact_lock(hashtextextended('axr.note_item:' || p_item_id::text, 0));
  select * into v_row from public.note_item n where n.item_id = p_item_id
  order by n.seq desc limit 1;
  if v_row.status <> 'validated' then
    raise exception 'item % is not validated', p_item_id using errcode = 'AR005';
  end if;
  return v_row;
end;
$$;

-- Not checked by the engine (no rule covers it), the human review of such an item, or a reasoned
-- not applicable. A review follows "not checked"; the reviewer is the caller.
create function public.record_note_item_outcome(
  p_item_id uuid, p_kind public.note_item_outcome_kind, p_reason text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.note_item;
  v_last public.note_item_outcome_kind;
  v_id uuid;
begin
  perform public.require_aal2();
  v_row := public.validated_note_item(p_item_id);
  select o.kind into v_last from public.note_item_outcome o where o.item_id = p_item_id
  order by o.seq desc limit 1;
  if p_kind = 'check' then
    raise exception 'a check is created with create_note_check' using errcode = 'invalid_parameter_value';
  end if;
  if (p_kind = 'not_checked' and v_last is not null)
     or (p_kind = 'reviewed' and v_last is distinct from 'not_checked')
     or (p_kind = 'not_applicable' and v_last is not null and v_last <> 'not_checked') then
    raise exception 'item % cannot go from % to %', p_item_id, v_last, p_kind
      using errcode = 'AR005';
  end if;
  insert into public.note_item_outcome (project_id, document_id, item_id, kind, reason, author_id)
  values (v_row.project_id, v_row.document_id, p_item_id, p_kind, nullif(btrim(p_reason), ''),
    auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- A validated item checked by a rule against a validated requirement: the check goes under the
-- note's own deliverable (created with the note's entry and work package), and the item's value
-- becomes the input the caller names, cited from the note and validated by this act.
create function public.create_note_check(
  p_item_id uuid,
  p_requirement_id uuid,
  p_rule public.check_rule,
  p_object_label text,
  p_input_name text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.note_item;
  v_deliverable uuid;
  v_check uuid;
  v_input uuid;
begin
  perform public.require_aal2();
  v_row := public.validated_note_item(p_item_id);
  if exists (select 1 from public.note_item_outcome o where o.item_id = p_item_id) then
    raise exception 'item % already has an outcome', p_item_id using errcode = 'AR005';
  end if;
  if p_input_name is not null and v_row.unit is null then
    raise exception 'item % has no unit to enter as an input', p_item_id
      using errcode = 'invalid_parameter_value';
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
    author_id)
  values (v_row.project_id, v_row.document_id, p_item_id, 'check', v_check, auth.uid());
  return v_check;
end;
$$;

-- 6. Reads, for our accounts and for the design office that produces the note -------------------------

-- Whether the caller reads a note: ours within its work packages, or an account of the party that
-- produces the note's entry.
create function public.can_read_note(p_document_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select case public.access_level(d.project_id)
      when 'external' then public.can_read_entry(d.register_entry_id)
      when 'full' then true
      when 'limited' then public.can_read_document(d.id)
      else false
    end
    from public.document d join public.register_entry e on e.id = d.register_entry_id
    where d.id = p_document_id and d.type = 'execution_document'
      and e.kind = 'calculation_note'
  ), false);
$$;

-- The calculation notes the caller reads, with their counts; never a single verdict on a note.
create function public.note_list(p_project_id uuid)
returns table (document_id uuid, entry_id uuid, code text, title text, index_label text,
  file_name text, imported_at timestamptz, producer text, checked integer, reviewed integer,
  not_applicable integer, pending integer, rejected integer, items integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  return query
  select d.id, e.id, e.code, e.title, d.index_label, d.file_name, d.imported_at,
    (select y.name from public.register_entry_party a join public.party y on y.id = a.party_id
     where a.entry_id = e.id order by a.seq desc limit 1),
    coalesce(c.checked, 0), coalesce(c.reviewed, 0), coalesce(c.not_applicable, 0),
    coalesce(c.pending, 0), coalesce(c.rejected, 0), coalesce(c.items, 0)
  from public.document d
  join public.register_entry e on e.id = d.register_entry_id and e.kind = 'calculation_note'
  left join lateral (
    select count(*) filter (where s.state = 'checked')::integer as checked,
      count(*) filter (where s.state = 'reviewed')::integer as reviewed,
      count(*) filter (where s.state = 'not_applicable')::integer as not_applicable,
      count(*) filter (where public.is_note_pending(s.state))::integer as pending,
      count(*) filter (where s.state = 'rejected')::integer as rejected,
      count(*)::integer as items
    from public.note_item_states(d.id) s
  ) c on true
  where d.project_id = p_project_id and d.type = 'execution_document'
    and public.can_read_note(d.id)
  order by e.code, d.imported_at;
end;
$$;

-- The current version of each item of a note, its state, and its check's latest result as
-- displayed (a fire safety rule not validated never shows a result that finds no gap). Reviewers
-- and authors are ours: a design office gets neither.
create function public.note_items(p_document_id uuid)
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
    n.passage, n.anchor, n.origin, n.model, s.state, o.kind, o.reason,
    case when v_external then null else coalesce(o.author_id, n.author_id) end,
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

-- 7. Grants ---------------------------------------------------------------------------------------

revoke execute on function public.note_item_guard, public.note_item_states,
  public.is_note_pending, public.require_note_settled, public.note_verification_guard,
  public.note_checking_guard, public.check_input_note_source, public.flag_note_revision,
  public.require_note_checker, public.propose_note_item, public.decide_note_item,
  public.validated_note_item, public.record_note_item_outcome, public.create_note_check,
  public.can_read_note, public.note_list, public.note_items
  from public, anon, authenticated;
grant execute on function public.propose_note_item, public.decide_note_item,
  public.record_note_item_outcome, public.create_note_check, public.note_list, public.note_items
  to authenticated;
