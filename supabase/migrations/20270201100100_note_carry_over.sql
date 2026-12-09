-- R96 (docs/ROADMAP.md, "Daily exchanges", maintainer 2026-12-09): a note's inventory carried
-- over to its next index.
--
-- When a calculation note comes back at its next index (B), the decided items of the note at the
-- previous index (A) are looked for in B by the server, without a model (src/lib/calc-note/
-- carry.ts reads both files again). A person then confirms the carry-over of the lines found
-- unchanged: each becomes a validated item of B, cited from B's own fragment, linked to the item
-- of A it comes from (note_item_carry). Nothing is carried without that action (invariant 3); the
-- confirmation is the decision, made with the unchanged, changed and gone lines on screen.
--
-- What this function proves is the citation (A's passage is an exact substring of a fragment of
-- B), that the item of A is decided and still as the screen showed it, and the caller's rights.
-- It does not prove "unchanged": the server's matcher decides that, from both readings, as R19's
-- guard decides a model's item. The sampled audit draws each carried line for that reason.
--
-- A line of A that is not carried needs a person's word (note_carry_word): withdrawn by the author,
-- or found in B by hand (a changed value decided on B). Until every decided item of A is carried or
-- has a word, B does not leave internal checking (only for a B imported after this step).
--
-- A check is never copied. A check of A whose every input came from an item of A carried over
-- unchanged, whose result was computed by the engine and is stale for no reason but the new index,
-- is set up again on B through create_note_check and bind_note_item_input, and the server runs
-- the engine on it: a new result. Any other check of A stays to revalidate.
--
-- Error codes: 42501 refusal; 22023 an invalid value; AR003 a row no longer the current one;
-- AR005 a note superseded; AR071 a passage that is not an exact substring of a fragment of B;
-- AR210 no single note at the previous index; AR211 not a decided item of the previous note;
-- AR212 already carried; AR213 a value that reads two ways; AR214 a note that is not the current
-- file of its index; AR215 a check that cannot be set up again; AR216 an invalid word;
-- AR217 a line of B already decided on that passage.

-- 1. Types and tables -----------------------------------------------------------------------------

-- Only carry_note_items writes this origin (propose_note_item refuses it).
alter table public.note_item drop constraint note_item_origin_check;
alter table public.note_item add constraint note_item_origin_check
  check (origin in ('llm', 'manual', 'carried_over'));

create type public.note_carry_word_kind as enum ('withdrawn', 'found');

-- The moment this step was deployed: a note imported before it is not held by its earlier lines.
create table public.note_carry_setting (
  id boolean primary key default true check (id),
  since timestamptz not null default now()
);
insert into public.note_carry_setting default values;

-- A carried line: the item of B, the row that carried it, and the item of A it comes from.
create table public.note_item_carry (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  item_id uuid not null unique,
  row_id uuid not null unique,
  earlier_document_id uuid not null,
  earlier_item_id uuid not null,
  earlier_row_id uuid not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id),
  foreign key (row_id, project_id) references public.note_item (id, project_id),
  foreign key (earlier_document_id, project_id) references public.document (id, project_id),
  foreign key (earlier_row_id, project_id) references public.note_item (id, project_id),
  check (document_id <> earlier_document_id),
  unique (document_id, earlier_item_id)
);
create index note_item_carry_earlier_idx on public.note_item_carry (earlier_item_id);

-- A person's word on a decided line of A that was not carried; the latest row holds.
create table public.note_carry_word (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  earlier_item_id uuid not null,
  word public.note_carry_word_kind not null,
  item_id uuid,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id),
  check ((word = 'found') = (item_id is not null))
);
create index note_carry_word_idx on public.note_carry_word (document_id, earlier_item_id, seq desc);

-- A check of B set up again from a check of A.
create table public.note_check_carry (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  check_id uuid not null unique,
  earlier_check_id uuid not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id),
  foreign key (check_id, project_id) references public.rule_check (id, project_id),
  foreign key (earlier_check_id, project_id) references public.rule_check (id, project_id),
  unique (document_id, earlier_check_id)
);

do $$
declare
  t text;
begin
  foreach t in array array['note_item_carry', 'note_carry_word', 'note_check_carry'] loop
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
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%I from service_role', t);
    -- Read by our accounts as the note's items are; a design office reads none of these rows.
    execute format('create policy %1$s_select on public.%1$s for select to authenticated using ('
      '(project_id in (select public.full_projects())) or ((project_id in (select '
      'public.limited_projects())) and (document_id in (select public.readable_documents()))))', t);
  end loop;
end;
$$;

-- The setting is read by the functions below only.
create trigger note_carry_setting_refuse_update before update on public.note_carry_setting
  for each row execute function public.refuse_update();
create trigger note_carry_setting_refuse_delete before delete on public.note_carry_setting
  for each row execute function public.refuse_delete();
create trigger note_carry_setting_refuse_truncate before truncate on public.note_carry_setting
  for each statement execute function public.refuse_truncate();
alter table public.note_carry_setting enable row level security;
create policy second_factor on public.note_carry_setting as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
revoke all on public.note_carry_setting from anon, authenticated, service_role;

-- The sampled audit draws each carried line under a feature of its own (R5b).
insert into public.validation_subject (kind, key, version, fire_safety, enabled)
values ('feature', 'note_carry_over', 1, false, true);

-- 2. Which note is the earlier one ----------------------------------------------------------------

-- The note at the index just before B's, in the order the register recorded the indices: the
-- single current file of that index, or null (no earlier index, or several files there). Never an
-- older index, never another file of B's own index. Null too when B is not the single current
-- file of its own index (an earlier deposit of the same index, or an index of several files):
-- a line of A then has no one file of B to be carried to, and nothing is pending on B.
create function public.note_previous_document(p_document_id uuid) returns uuid
language sql stable security definer set search_path = ''
as $$
  with b as (
    select d.register_entry_id as entry_id, d.index_label
    from public.document d
    join public.register_entry e on e.id = d.register_entry_id and e.kind = 'calculation_note'
    where d.id = p_document_id and d.type = 'execution_document'
  ), labels as (
    select v.index_label, min(v.seq) as first_seq
    from public.register_index_event v join b on v.entry_id = b.entry_id
    group by v.index_label
  ), previous as (
    select l.index_label from labels l, b
    where l.first_seq < (select x.first_seq from labels x where x.index_label = b.index_label)
    order by l.first_seq desc limit 1
  ), own as (
    select n.id from b
    cross join lateral public.index_note_documents(b.entry_id, b.index_label) as n(id)
  ), files as (
    select n.id from b cross join previous p
    cross join lateral public.index_note_documents(b.entry_id, p.index_label) as n(id)
  )
  select case when (select count(*) from files) = 1
      and (select count(*) from own) = 1 and p_document_id in (select o.id from own o)
    then (select f.id from files f) end;
$$;

-- Whether B is the current file of its current index.
create function public.note_is_current(p_document_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select not public.note_superseded(p_document_id) and exists (
    select 1 from public.document d
    where d.id = p_document_id and d.type = 'execution_document'
      and p_document_id in (select public.index_note_documents(d.register_entry_id, d.index_label))
  );
$$;

-- The decided items of A as the carry-over panel of B reads them: the latest row of each, where it
-- is cited, the check input it filled, and what became of it on B.
create function public.note_carry_sources(p_document_id uuid)
returns table (
  earlier_document_id uuid, earlier_index text, item_id uuid, row_id uuid, quantity text,
  value text, unit text, inputs text[], fragment_id uuid, fragment_ordinal integer, passage text,
  check_id uuid, input_name text, carried_item_id uuid, word public.note_carry_word_kind,
  word_item_id uuid
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_a uuid;
begin
  perform public.require_aal2();
  perform public.require_note_checker(p_document_id);
  v_a := public.note_previous_document(p_document_id);
  if v_a is null then
    return;
  end if;
  perform public.require_scope_of('document', v_a);
  return query
  select v_a, a.index_label, n.item_id, n.id, n.quantity, n.value, n.unit, n.inputs,
    n.fragment_id, f.ordinal, n.passage, o.check_id, o.input_name, c.item_id, w.word, w.item_id
  from public.document a
  cross join lateral (
    select distinct on (x.item_id) x.* from public.note_item x
    where x.document_id = v_a order by x.item_id, x.seq desc
  ) n
  join public.fragment f on f.id = n.fragment_id
  left join lateral (
    select y.check_id, y.input_name from public.note_item_outcome y
    where y.item_id = n.item_id order by y.seq desc limit 1
  ) o on true
  left join public.note_item_carry c
    on c.document_id = p_document_id and c.earlier_item_id = n.item_id
  left join lateral (
    select z.word, z.item_id from public.note_carry_word z
    where z.document_id = p_document_id and z.earlier_item_id = n.item_id
    order by z.seq desc limit 1
  ) w on true
  where a.id = v_a and n.status = 'validated'
  order by f.ordinal, n.seq;
end;
$$;

-- Decided lines of A that B still owes a person's word or a carry-over; 0 for a B imported before
-- this step or without an earlier note.
create function public.note_carry_pending(p_document_id uuid) returns integer
language sql stable security definer set search_path = ''
as $$
  select case
    when (select d.imported_at from public.document d where d.id = p_document_id)
      < (select s.since from public.note_carry_setting s) then 0
    else coalesce((
      select count(*)::integer
      from (
        select distinct on (x.item_id) x.item_id, x.status from public.note_item x
        where x.document_id = public.note_previous_document(p_document_id)
        order by x.item_id, x.seq desc
      ) n
      where n.status = 'validated'
        and not exists (select 1 from public.note_item_carry c
                        where c.document_id = p_document_id and c.earlier_item_id = n.item_id)
        and not exists (select 1 from public.note_carry_word w
                        where w.document_id = p_document_id and w.earlier_item_id = n.item_id)
    ), 0)
  end;
$$;

-- 3. Carrying lines over --------------------------------------------------------------------------

-- p_items: [{earlier_item_id, earlier_row_id, fragment_id, anchor}], 1 to 200; the whole call is
-- refused on the first line refused.
create function public.carry_note_items(p_document_id uuid, p_items jsonb) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_project uuid;
  v_a uuid;
  v_element jsonb;
  v_src public.note_item;
  v_fragment uuid;
  v_anchor jsonb;
  v_matches uuid[];
  v_prop public.note_item;
  v_row uuid;
  v_item uuid;
  v_count integer := 0;
begin
  perform public.require_aal2();
  v_project := public.require_note_checker(p_document_id);
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) not between 1 and 200 then
    raise exception 'between 1 and 200 lines are carried at once'
      using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('axr.note:' || p_document_id::text, 0));
  if not public.note_is_current(p_document_id) then
    raise exception 'note % is not the current file of its index', p_document_id
      using errcode = 'AR214';
  end if;
  v_a := public.note_previous_document(p_document_id);
  if v_a is null then
    raise exception 'note % has no single note at its previous index', p_document_id
      using errcode = 'AR210';
  end if;
  perform public.require_scope_of('document', v_a);
  for v_element in select e from jsonb_array_elements(p_items) e loop
    if jsonb_typeof(v_element) <> 'object' then
      raise exception 'a line is an object' using errcode = 'invalid_parameter_value';
    end if;
    -- A's item as decide_note_item serialises it, so that it cannot change under the carry.
    perform pg_advisory_xact_lock(hashtextextended(
      'axr.note_item:' || (v_element ->> 'earlier_item_id')::uuid::text, 0));
    select * into v_src from public.note_item n
    where n.item_id = (v_element ->> 'earlier_item_id')::uuid order by n.seq desc limit 1;
    if v_src.id is null or v_src.document_id <> v_a or v_src.status <> 'validated' then
      raise exception 'item % is not a decided item of the previous note',
        v_element ->> 'earlier_item_id' using errcode = 'AR211';
    end if;
    if v_src.id is distinct from (v_element ->> 'earlier_row_id')::uuid then
      raise exception 'item % changed on the previous note since it was shown', v_src.item_id
        using errcode = 'AR003';
    end if;
    v_anchor := v_element -> 'anchor';
    if v_anchor is not null and jsonb_typeof(v_anchor) = 'null' then
      v_anchor := null;
    end if;
    if v_anchor is not null and (jsonb_typeof(v_anchor) <> 'object'
       or coalesce((v_anchor ->> 'ambiguous')::boolean, false)) then
      raise exception 'the number of item % reads two ways on this note', v_src.item_id
        using errcode = 'AR213';
    end if;
    select f.id into v_fragment from public.fragment f
    where f.id = (v_element ->> 'fragment_id')::uuid and f.document_id = p_document_id
      and strpos(f.text, v_src.passage) > 0;
    if v_fragment is null then
      raise exception 'the cited passage is not an exact substring of a fragment of this note'
        using errcode = 'AR071';
    end if;
    if exists (select 1 from public.note_item_carry c
               where c.document_id = p_document_id and c.earlier_item_id = v_src.item_id) then
      raise exception 'item % is already carried over', v_src.item_id using errcode = 'AR212';
    end if;
    -- A line of B already on that passage and value, and not rejected: carried onto it when it
    -- is a proposal, so that no line is there twice; refused when a person already validated it,
    -- or when several are there (a person sorts them first).
    select array_agg(m.item_id order by m.item_id) into v_matches
    from (
      select distinct on (x.item_id) x.item_id, x.fragment_id, x.passage, x.value, x.status
      from public.note_item x where x.document_id = p_document_id
      order by x.item_id, x.seq desc
    ) m
    where m.fragment_id = v_fragment and m.passage = v_src.passage and m.value = v_src.value
      and m.status <> 'rejected';
    if cardinality(v_matches) > 1 then
      raise exception 'several lines of this note cite that passage and value'
        using errcode = 'AR217';
    end if;
    if cardinality(v_matches) = 1 then
      perform pg_advisory_xact_lock(hashtextextended('axr.note_item:' || v_matches[1]::text, 0));
      select * into v_prop from public.note_item x
      where x.item_id = v_matches[1] order by x.seq desc limit 1;
      if v_prop.status <> 'proposed' then
        raise exception 'a line of this note on that passage is already decided'
          using errcode = 'AR217';
      end if;
      if coalesce((v_prop.anchor ->> 'ambiguous')::boolean, false) then
        raise exception 'the number of item % reads two ways on this note', v_src.item_id
          using errcode = 'AR213';
      end if;
      insert into public.note_item (project_id, document_id, item_id, revises_id, status,
        quantity, value, unit, inputs, fragment_id, passage, anchor, origin, model,
        prompt_version, author_id)
      values (v_project, p_document_id, v_prop.item_id, v_prop.id, 'validated', v_src.quantity,
        v_src.value, v_src.unit, v_src.inputs, v_fragment, v_src.passage,
        v_prop.anchor - 'ambiguous', v_prop.origin, v_prop.model, v_prop.prompt_version,
        auth.uid())
      returning id, item_id into v_row, v_item;
    else
      insert into public.note_item (project_id, document_id, status, quantity, value, unit,
        inputs, fragment_id, passage, anchor, origin, author_id)
      values (v_project, p_document_id, 'validated', v_src.quantity, v_src.value, v_src.unit,
        v_src.inputs, v_fragment, v_src.passage, v_anchor, 'carried_over', auth.uid())
      returning id, item_id into v_row, v_item;
    end if;
    insert into public.note_item_carry (project_id, document_id, item_id, row_id,
      earlier_document_id, earlier_item_id, earlier_row_id, author_id)
    values (v_project, p_document_id, v_item, v_row, v_a, v_src.item_id, v_src.id, auth.uid());
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- A row of origin `carried_over` that starts an item was written by carry_note_items, with its
-- link; a later row of such an item keeps the origin (decide_note_item copies it).
create function public.note_item_carried_link() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.origin = 'carried_over' and new.revises_id is null and not exists (
    select 1 from public.note_item_carry c where c.row_id = new.id
  ) then
    raise exception 'a carried line is written with its link to the earlier note'
      using errcode = 'check_violation';
  end if;
  return null;
end;
$$;
create constraint trigger note_item_carried_link after insert on public.note_item
  deferrable initially deferred for each row execute function public.note_item_carried_link();

-- A person's word on a line of A that was not carried.
create function public.record_note_carry_word(
  p_document_id uuid, p_earlier_item_id uuid, p_word public.note_carry_word_kind,
  p_item_id uuid default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_project uuid;
  v_a uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project := public.require_note_checker(p_document_id);
  perform pg_advisory_xact_lock(hashtextextended('axr.note:' || p_document_id::text, 0));
  if not public.note_is_current(p_document_id) then
    raise exception 'note % is not the current file of its index', p_document_id
      using errcode = 'AR214';
  end if;
  v_a := public.note_previous_document(p_document_id);
  if v_a is null then
    raise exception 'note % has no single note at its previous index', p_document_id
      using errcode = 'AR210';
  end if;
  perform public.require_scope_of('document', v_a);
  if not exists (
    select 1 from (
      select x.document_id, x.status from public.note_item x
      where x.item_id = p_earlier_item_id order by x.seq desc limit 1
    ) n where n.document_id = v_a and n.status = 'validated'
  ) then
    raise exception 'item % is not a decided item of the previous note', p_earlier_item_id
      using errcode = 'AR211';
  end if;
  if exists (select 1 from public.note_item_carry c
             where c.document_id = p_document_id and c.earlier_item_id = p_earlier_item_id) then
    raise exception 'item % is already carried over', p_earlier_item_id using errcode = 'AR212';
  end if;
  if p_word is null or (p_word = 'found') <> (p_item_id is not null) or (p_word = 'found'
     and not exists (
       select 1 from (
         select x.document_id, x.status from public.note_item x
         where x.item_id = p_item_id order by x.seq desc limit 1
       ) n where n.document_id = p_document_id and n.status <> 'rejected'
     )) then
    raise exception 'a line is withdrawn, or found as a line of this note'
      using errcode = 'AR216';
  end if;
  insert into public.note_carry_word (project_id, document_id, earlier_item_id, word, item_id,
    author_id)
  values (v_project, p_document_id, p_earlier_item_id, p_word, p_item_id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 4. Checks computed again ------------------------------------------------------------------------

-- Why a check of A cannot be set up again on B, or null when it can. The check's latest result was
-- computed by the engine; it is stale for no reason but a new index; every input of its snapshot
-- came from an item of A, each carried over to B unchanged since; its requirement is still in the
-- note's work package; it was not set up already.
create function public.note_carry_check_reason(p_document_id uuid, p_check_id uuid)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_a uuid;
  v_check public.rule_check;
  v_result public.check_result;
  v_input jsonb;
  v_link record;
  v_creator integer;
begin
  v_a := public.note_previous_document(p_document_id);
  select c.* into v_check from public.rule_check c
  join public.deliverable d on d.id = c.deliverable_id
  where c.id = p_check_id and d.note_document_id = v_a;
  if v_a is null or v_check.id is null then
    return 'not_of_note';
  end if;
  if exists (select 1 from public.note_check_carry k
             where k.document_id = p_document_id and k.earlier_check_id = p_check_id) then
    return 'set_up';
  end if;
  select r.* into v_result from public.check_result r where r.check_id = p_check_id
  order by r.seq desc limit 1;
  if v_result.id is null or v_result.rule_version is null then
    return 'not_computed';
  end if;
  if exists (select 1 from public.check_revalidation x
             where x.result_id = v_result.id and x.cause <> 'note_revised')
     or v_result.requirement_version_id is distinct from public.requirement_version_applicable(
       v_check.requirement_id, (now() at time zone 'utc')::date, now())
     or public.rule_superseded(v_result.rule, v_result.rule_version, now())
     or public.result_outside_fire_safety(v_result.check_id, v_result.rule,
       v_result.requirement_version_id) then
    return 'stale';
  end if;
  if exists (
    select 1 from public.requirement q
    join public.document x on x.id = p_document_id
    join public.register_entry e on e.id = x.register_entry_id
    where q.id = v_check.requirement_id and q.work_package_id is not null
      and q.work_package_id is distinct from e.work_package_id
  ) then
    return 'other_package';
  end if;
  -- Every input the engine computed on came from an item of A.
  for v_input in select e from jsonb_array_elements(v_result.snapshot -> 'inputs') e loop
    if not exists (
      select 1 from public.note_item_outcome o
      where o.check_id = p_check_id and o.kind = 'check' and o.input_name = v_input ->> 'name'
    ) then
      return 'input_by_hand';
    end if;
  end loop;
  -- Every item of A behind the check is carried to B, its carried row still the latest, with the
  -- value and unit the engine computed on.
  for v_link in
    select o.item_id, o.input_name, c.row_id,
      (select x.id from public.note_item x where x.item_id = c.item_id
       order by x.seq desc limit 1) as latest_id,
      b.value, b.unit
    from public.note_item_outcome o
    left join public.note_item_carry c
      on c.document_id = p_document_id and c.earlier_item_id = o.item_id
    left join public.note_item b on b.id = c.row_id
    where o.check_id = p_check_id and o.kind = 'check'
  loop
    if v_link.row_id is null then
      return 'input_not_carried';
    end if;
    if v_link.latest_id is distinct from v_link.row_id then
      return 'input_changed';
    end if;
    if v_link.input_name is not null and not exists (
      select 1 from jsonb_array_elements(v_result.snapshot -> 'inputs') e
      where e ->> 'name' = v_link.input_name and e ->> 'value' = v_link.value
        and e ->> 'unit' = coalesce(v_link.unit, '1')
    ) then
      return 'input_changed';
    end if;
  end loop;
  -- The check is opened again by an item create_note_check accepts: its own opener (no input
  -- name), or an item with a unit.
  select count(*) into v_creator
  from public.note_item_outcome o join public.note_item x on x.item_id = o.item_id
  where o.check_id = p_check_id and o.kind = 'check'
    and (o.input_name is null or x.unit is not null);
  if v_creator = 0 then
    return 'not_reproducible';
  end if;
  return null;
end;
$$;

-- The checks of A, each with whether it can be set up again on B.
create function public.note_carry_checks(p_document_id uuid)
returns table (
  earlier_check_id uuid, rule public.check_rule, object_label text, requirement_id uuid,
  reason text, check_id uuid
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_a uuid;
begin
  perform public.require_aal2();
  perform public.require_note_checker(p_document_id);
  v_a := public.note_previous_document(p_document_id);
  if v_a is null then
    return;
  end if;
  perform public.require_scope_of('document', v_a);
  return query
  select c.id, c.rule, c.object_label, c.requirement_id,
    public.note_carry_check_reason(p_document_id, c.id), k.check_id
  from public.rule_check c
  join public.deliverable d on d.id = c.deliverable_id
  left join public.note_check_carry k
    on k.document_id = p_document_id and k.earlier_check_id = c.id
  where d.note_document_id = v_a
  order by c.created_at, c.id;
end;
$$;

-- Sets a check of A up again on B, through the paths a person uses (create_note_check, then
-- bind_note_item_input), opened as A's was. The server then runs the engine on it.
create function public.set_up_carried_check(p_document_id uuid, p_earlier_check_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_project uuid;
  v_earlier public.rule_check;
  v_item uuid;
  v_reason text;
  v_opener record;
  v_bind record;
  v_check uuid;
begin
  perform public.require_aal2();
  v_project := public.require_note_checker(p_document_id);
  perform public.require_role(v_project, array['producer']::public.project_role[]);
  perform public.require_scope_of('document', public.note_previous_document(p_document_id));
  -- The items of B first, in one order, as validated_note_item takes them before the note's lock.
  for v_item in
    select c.item_id from public.note_item_outcome o
    join public.note_item_carry c
      on c.document_id = p_document_id and c.earlier_item_id = o.item_id
    where o.check_id = p_earlier_check_id and o.kind = 'check'
    order by c.item_id
  loop
    perform pg_advisory_xact_lock(hashtextextended('axr.note_item:' || v_item::text, 0));
  end loop;
  v_reason := public.note_carry_check_reason(p_document_id, p_earlier_check_id);
  if v_reason is not null then
    raise exception 'check % cannot be set up again on this note: %', p_earlier_check_id,
      v_reason using errcode = 'AR215';
  end if;
  if not public.note_is_current(p_document_id) then
    raise exception 'note % is not the current file of its index', p_document_id
      using errcode = 'AR214';
  end if;
  select * into v_earlier from public.rule_check c where c.id = p_earlier_check_id;
  -- The opener: the item that opened A's check without an input name, else the earliest item
  -- with a unit.
  select c.item_id, o.input_name, o.seq into v_opener
  from public.note_item_outcome o
  join public.note_item_carry c on c.document_id = p_document_id and c.earlier_item_id = o.item_id
  join public.note_item x on x.id = c.row_id
  where o.check_id = p_earlier_check_id and o.kind = 'check'
    and (o.input_name is null or x.unit is not null)
  order by (o.input_name is not null), o.seq
  limit 1;
  v_check := public.create_note_check(v_opener.item_id, v_earlier.requirement_id, v_earlier.rule,
    v_earlier.object_label, v_opener.input_name);
  for v_bind in
    select c.item_id, o.input_name
    from public.note_item_outcome o
    join public.note_item_carry c
      on c.document_id = p_document_id and c.earlier_item_id = o.item_id
    where o.check_id = p_earlier_check_id and o.kind = 'check' and o.seq <> v_opener.seq
    order by o.seq
  loop
    if v_bind.input_name is null then
      raise exception 'check % has two openers', p_earlier_check_id using errcode = 'AR215';
    end if;
    perform public.bind_note_item_input(v_bind.item_id, v_check, v_bind.input_name);
  end loop;
  insert into public.note_check_carry (project_id, document_id, check_id, earlier_check_id,
    author_id)
  values (v_project, p_document_id, v_check, p_earlier_check_id, auth.uid());
  return v_check;
end;
$$;
-- 5. Existing functions changed (each from its live definition) ------------------------------

-- Only the model or a person proposes; a carried line is not proposed.
CREATE OR REPLACE FUNCTION public.propose_note_item(p_document_id uuid, p_quantity text, p_value text, p_unit text, p_inputs text[], p_fragment_id uuid, p_passage text, p_anchor jsonb DEFAULT NULL::jsonb, p_origin text DEFAULT 'manual'::text, p_model text DEFAULT NULL::text, p_prompt_version text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_project uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project := public.require_note_checker(p_document_id);
  -- A carried line is written by carry_note_items only, with its link (R96).
  if p_origin is null or p_origin not in ('llm', 'manual') then
    raise exception 'an item is proposed by the model or by a person'
      using errcode = 'invalid_parameter_value';
  end if;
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
$function$;

CREATE OR REPLACE FUNCTION public.note_item_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- A version keeps the origin of the row it revises: a carried line stays carried (R96).
  if new.revises_id is not null and not exists (
    select 1 from public.note_item n where n.id = new.revises_id and n.origin = new.origin
  ) then
    raise exception 'a version keeps the origin of its item' using errcode = 'check_violation';
  end if;
  return new;
end;
$function$;

-- A passage cited only by a carried line is still to examine by the model (R96).
CREATE OR REPLACE FUNCTION public.note_passages(p_document_id uuid)
 RETURNS TABLE(with_number integer, examined integer, without_item integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select count(*)::integer,
    (count(*) filter (where p.recorded or p.cited))::integer,
    (count(*) filter (where p.recorded and not p.cited))::integer
  from public.fragment f
  cross join lateral (
    select exists (
        select 1 from public.note_fragment_examined x
        where x.document_id = f.document_id and x.fragment_id = f.id) as recorded,
      exists (
        select 1 from public.note_item i
        where i.document_id = f.document_id and i.fragment_id = f.id
          and i.origin <> 'carried_over') as cited
    offset 0
  ) p
  where f.document_id = p_document_id and f.text ~ '[0-9]';
$function$;

CREATE OR REPLACE FUNCTION public.require_note_settled(p_document_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- The lines of the previous note not carried over and without a person's word (R96).
  v_pending := v_pending + public.note_carry_pending(p_document_id);
  if v_pending > 0 then
    raise exception 'calculation note % has % pending items', p_document_id, v_pending
      using errcode = 'AR070';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.flag_note_revision()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_note uuid;
begin
  if new.type <> 'execution_document' or new.register_entry_id is null
     or new.index_label is distinct from (
       select s.index_label from public.register_entry_state s
       where s.entry_id = new.register_entry_id) then
    return new;
  end if;
  -- The earlier notes' locks, in one order, so that no result is recorded on them unmarked
  -- while this index arrives (record_check_result takes the same lock, R96).
  for v_note in
    select o.id from public.document o
    where o.register_entry_id = new.register_entry_id and o.type = 'execution_document'
      and o.index_label is distinct from new.index_label
    order by o.id
  loop
    perform pg_advisory_xact_lock(hashtextextended('axr.note:' || v_note::text, 0));
  end loop;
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
$function$;

CREATE OR REPLACE FUNCTION public.record_check_result(p_actor_id uuid, p_check_id uuid, p_snapshot_digest text, p_state check_state, p_reason text, p_assurance assurance_level, p_rule_version integer, p_value_num text, p_value_den text, p_value_decimal text, p_unit text, p_certificate jsonb, p_engine_output jsonb, p_proof jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_check public.rule_check;
  v_snapshot jsonb;
  v_id uuid;
  v_note uuid;
begin
  select * into v_check from public.rule_check c where c.id = p_check_id;
  if v_check.id is null or not public.account_has_role(v_check.project_id, p_actor_id,
    array['producer', 'checker']::public.project_role[]) then
    raise exception 'check % not found for this actor', p_check_id
      using errcode = 'insufficient_privilege';
  end if;
  -- A check of a note: no result lands on a note a later index superseded (R96).
  select d.note_document_id into v_note from public.deliverable d
  where d.id = v_check.deliverable_id;
  if v_note is not null then
    perform pg_advisory_xact_lock(hashtextextended('axr.note:' || v_note::text, 0));
    if public.note_superseded(v_note) then
      raise exception 'note % is superseded by a later index', v_note using errcode = 'AR005';
    end if;
  end if;
  if p_state not in ('satisfied', 'violated', 'not_verifiable', 'not_checked') then
    raise exception 'a computed result is satisfied, violated, not_verifiable or not_checked'
      using errcode = 'invalid_parameter_value';
  end if;
  v_snapshot := public.check_snapshot(p_check_id);
  if public.snapshot_digest(v_snapshot) <> p_snapshot_digest then
    raise exception 'the inputs of check % changed during the run', p_check_id
      using errcode = 'AR003';
  end if;
  insert into public.check_result (project_id, check_id, state, reason, assurance,
    requirement_version_id, input_ids, snapshot, snapshot_digest, rule, rule_version, value_num,
    value_den, value_decimal, unit, certificate, engine_output, proof, actor_id)
  values (v_check.project_id, p_check_id, p_state, p_reason, p_assurance,
    (v_snapshot -> 'requirement' ->> 'version_id')::uuid,
    array(select (e ->> 'id')::uuid from jsonb_array_elements(v_snapshot -> 'inputs') e),
    v_snapshot, p_snapshot_digest, v_check.rule, p_rule_version, p_value_num, p_value_den,
    p_value_decimal, p_unit, p_certificate, p_engine_output, p_proof, p_actor_id)
  returning id into v_id;
  return v_id;
end;
$function$;

-- The label "carried over from index N" while the carried row is the item's latest (R96).
drop function public.note_items(uuid);
CREATE FUNCTION public.note_items(p_document_id uuid)
 RETURNS TABLE(item_id uuid, row_id uuid, seq bigint, status requirement_status, quantity text, value text, unit text, inputs text[], fragment_id uuid, passage text, anchor jsonb, origin text, model text, state text, outcome note_item_outcome_kind, reason text, decided_by uuid, check_id uuid, rule check_rule, object_label text, result_state text, assurance assurance_level, indicative boolean, input_name text, carried_from_index text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    n.passage, n.anchor,
    -- A design office reads of a carried line what it reads of a person's line (R96).
    case when v_external and n.origin = 'carried_over' then 'manual' else n.origin end,
    n.model, s.state, o.kind,
    case when v_external then null else o.reason end,
    case
      when v_external then null
      when o.id is not null then o.author_id
      when n.status <> 'proposed' then n.author_id
    end,
    c.id, c.rule, c.object_label,
    public.displayed_result_state(r.check_id, r.state::text, r.rule, r.rule_version, r.requirement_version_id), case when public.displayed_result_state(r.check_id, r.state::text, r.rule, r.rule_version, r.requirement_version_id) = 'not_shown_fire_safety' then null else r.assurance end,
    r.rule_version is not null
      and public.subject_status('rule', r.rule::text, r.rule_version) <> 'validated',
    o.input_name,
    case when v_external then null else (
      select a.index_label from public.note_item_carry k
      join public.document a on a.id = k.earlier_document_id
      where k.item_id = n.item_id and k.row_id = n.id) end
  from public.note_item_states(p_document_id) s
  join public.note_item n on n.id = s.row_id
  left join public.note_item_outcome o on o.id = s.outcome_id
  left join public.rule_check c on c.id = s.check_id
  left join public.check_result r on r.id = s.result_id
  order by n.seq;
end;
$function$;
revoke execute on function public.note_items(uuid) from public, anon;
grant execute on function public.note_items(uuid) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.audit_population(p_project_id uuid, p_period_start timestamp with time zone, p_period_end timestamp with time zone)
 RETURNS TABLE(result_kind result_kind, result_id uuid, subject_kind subject_kind, subject_key text, subject_version integer, stratum audit_stratum)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select 'check_result'::public.result_kind, r.id, s.kind, s.key, s.version,
    case public.displayed_result_state(r.check_id, r.state::text, r.rule, r.rule_version, r.requirement_version_id)
      when 'violated' then 'finding' when 'possible_gap' then 'finding'
      when 'satisfied' then 'no_gap' when 'not_shown_fire_safety' then 'no_gap'
      else 'other'
    end::public.audit_stratum
  from public.check_result r
  join public.validation_subject s on s.rule = r.rule and s.version = r.rule_version and s.enabled
  where r.project_id = p_project_id
    and r.created_at >= p_period_start and r.created_at < p_period_end
  union all
  select 'assessment'::public.result_kind, a.id, s.kind, s.key, s.version,
    case a.contract_status
      when 'in_scope' then 'no_gap' when 'undetermined' then 'other' else 'finding'
    end::public.audit_stratum
  from public.assessment a
  join public.validation_subject s on s.kind = 'feature' and s.key = 'assessment'
    and s.version = public.prompt_number(a.prompt_version) and s.enabled
  where a.project_id = p_project_id and a.origin = 'llm'
    and a.created_at >= p_period_start and a.created_at < p_period_end
  union all
  select 'requirement_version'::public.result_kind, v.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.requirement_version v
  join public.validation_subject s on s.kind = 'feature' and s.key = 'requirement_proposal'
    and s.version = public.prompt_number(v.prompt_version) and s.enabled
  where v.project_id = p_project_id and v.origin = 'llm'
    and v.created_at >= p_period_start and v.created_at < p_period_end
  union all
  select 'intake_file'::public.result_kind, i.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.intake_file i
  join public.validation_subject s on s.kind = 'feature' and s.key = 'piece_classification'
    and s.version = public.prompt_number(i.prompt_version) and s.enabled
  where i.project_id = p_project_id and i.origin = 'model'
    and i.created_at >= p_period_start and i.created_at < p_period_end
  union all
  select 'datasheet_row'::public.result_kind, x.id, s.kind, s.key, s.version,
    case when x.flag = 'within' then 'no_gap' when x.flag = 'to_compare' then 'other'
      else 'finding' end::public.audit_stratum
  from public.datasheet_row x
  join public.datasheet_comparison c on c.id = x.comparison_id
  join public.validation_subject s on s.kind = 'feature' and s.key = 'datasheet_comparison'
    and s.version = public.prompt_number(c.prompt_version) and s.enabled
  where x.project_id = p_project_id
    and c.created_at >= p_period_start and c.created_at < p_period_end
  union all
  select 'interface_item_version'::public.result_kind, v.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.interface_item_version v
  join public.validation_subject s on s.kind = 'feature' and s.key = 'interface_proposal'
    and s.version = public.prompt_number(v.prompt_version) and s.enabled
  where v.project_id = p_project_id and v.origin = 'llm'
    and v.decided_at >= p_period_start and v.decided_at < p_period_end
  union all
  select 'assistant_exchange'::public.result_kind, x.id, s.kind, s.key, s.version,
    case when x.status = 'not_found' then 'not_found'
      when 'no_opinion' = any (x.fixed) then 'other'
      else 'finding' end::public.audit_stratum
  from public.assistant_exchange x
  join public.validation_subject s on s.kind = 'feature' and s.key = 'assistant'
    and s.version = public.prompt_number(x.prompt_version) and s.enabled
  where x.project_id = p_project_id and x.kind = 'question' and x.status <> 'error'
    and x.asked_at >= p_period_start and x.asked_at < p_period_end
  union all
  -- R19: the model's proposal of an item, never a person's decision copied from it.
  select 'note_item'::public.result_kind, n.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.note_item n
  join public.validation_subject s on s.kind = 'feature' and s.key = 'note_inventory'
    and s.version = public.prompt_number(n.prompt_version) and s.enabled
  where n.project_id = p_project_id and n.origin = 'llm' and n.revises_id is null
    and n.created_at >= p_period_start and n.created_at < p_period_end
  union all
  -- R18, R36: what the rule decided; a person's decision with a reason is not a result.
  select 'precedence_decision'::public.result_kind, d.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.precedence_decision d
  join public.validation_subject s on s.kind = 'feature' and s.key = 'precedence'
    and s.version = 1 and s.enabled
  where d.project_id = p_project_id and d.basis = 'rule'
    and d.decided_at >= p_period_start and d.decided_at < p_period_end
  union all
  -- R21: a reading of a drawing; one that found no tag is drawn as "not found".
  select 'tag_reading'::public.result_kind, t.id, s.kind, s.key, s.version,
    case when t.occurrence_count > 0 then 'finding' else 'not_found' end::public.audit_stratum
  from public.tag_reading t
  join public.validation_subject s on s.kind = 'feature' and s.key = 'tag_reading'
    and s.version = (substring(t.engine from 'tags-([0-9]{1,6})'))::integer and s.enabled
  where t.project_id = p_project_id
    and t.created_at >= p_period_start and t.created_at < p_period_end
  union all
  -- The model's proposed sort of a remark; a person's sort is a decision, not a result.
  select 'remark_sort'::public.result_kind, r.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.remark_sort r
  join public.validation_subject s on s.kind = 'feature' and s.key = 'remark_sort'
    and s.version = public.prompt_number(r.prompt_version) and s.enabled
  where r.project_id = p_project_id and r.origin = 'model'
    and r.created_at >= p_period_start and r.created_at < p_period_end
  union all
  -- R96: a line carried over as unchanged, as the server found it and a person confirmed it.
  select 'note_item'::public.result_kind, k.row_id, s.kind, s.key, s.version,
    'no_gap'::public.audit_stratum
  from public.note_item_carry k
  join public.validation_subject s on s.kind = 'feature' and s.key = 'note_carry_over'
    and s.version = 1 and s.enabled
  where k.project_id = p_project_id
    and k.created_at >= p_period_start and k.created_at < p_period_end;
$function$;

CREATE OR REPLACE FUNCTION public.send_feedback(p_subject_kind result_kind, p_subject_id uuid, p_category feedback_category, p_comment text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_project uuid;
  v_key text;
  v_version integer;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of(p_subject_kind::text, p_subject_id);
  case p_subject_kind
    when 'check_result' then
      select r.project_id, r.rule::text, r.rule_version into v_project, v_key, v_version
      from public.check_result r where r.id = p_subject_id;
    when 'assessment' then
      select a.project_id, 'assessment', public.prompt_number(a.prompt_version)
      into v_project, v_key, v_version
      from public.assessment a where a.id = p_subject_id;
    when 'requirement_version' then
      select v.project_id, 'requirement_proposal', public.prompt_number(v.prompt_version)
      into v_project, v_key, v_version
      from public.requirement_version v where v.id = p_subject_id;
    when 'intake_file' then
      select i.project_id, 'piece_classification', public.prompt_number(i.prompt_version)
      into v_project, v_key, v_version
      from public.intake_file i where i.id = p_subject_id and i.origin = 'model';
    when 'datasheet_row' then
      select x.project_id, 'datasheet_comparison', public.prompt_number(c.prompt_version)
      into v_project, v_key, v_version
      from public.datasheet_row x
      join public.datasheet_comparison c on c.id = x.comparison_id
      where x.id = p_subject_id;
    when 'interface_item_version' then
      select x.project_id, 'interface_proposal', public.prompt_number(x.prompt_version)
      into v_project, v_key, v_version
      from public.interface_item_version x
      where x.id = p_subject_id and x.origin = 'llm';
    when 'assistant_exchange' then
      select x.project_id, case x.kind when 'preset' then 'assistant_preset' else 'assistant' end, public.prompt_number(x.prompt_version)
      into v_project, v_key, v_version
      from public.assistant_exchange x
      where x.id = p_subject_id and x.status <> 'error'
        and (x.asked_by = auth.uid() or public.may_audit(x.project_id));
    when 'note_item' then
      select n.project_id, 'note_inventory', public.prompt_number(n.prompt_version)
      into v_project, v_key, v_version
      from public.note_item n
      where n.id = p_subject_id and n.origin = 'llm' and n.revises_id is null;
      -- R96: the row that carried a line over.
      if v_project is null then
        select k.project_id, 'note_carry_over', 1 into v_project, v_key, v_version
        from public.note_item_carry k where k.row_id = p_subject_id;
      end if;
    when 'precedence_decision' then
      select d.project_id, 'precedence', 1
      into v_project, v_key, v_version
      from public.precedence_decision d
      where d.id = p_subject_id and d.basis = 'rule';
    when 'tag_reading' then
      select t.project_id, 'tag_reading',
        (substring(t.engine from 'tags-([0-9]{1,6})'))::integer
      into v_project, v_key, v_version
      from public.tag_reading t where t.id = p_subject_id;
    when 'baseline_finding' then
      select f.project_id, 'baseline_' || f.pass::text, 1
      into v_project, v_key, v_version
      from public.baseline_finding f where f.id = p_subject_id;
    when 'remark_sort' then
      select s.project_id, 'remark_sort', public.prompt_number(s.prompt_version)
      into v_project, v_key, v_version
      from public.remark_sort s
      where s.id = p_subject_id and s.origin = 'model'
        and s.prompt_version is not null;
    else
      raise exception 'result not found' using errcode = 'insufficient_privilege';
  end case;
  if auth.uid() is null or v_project is null or not public.is_member(v_project) then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.feedback (project_id, subject_kind, subject_id, subject_key, subject_version,
    category, comment, author_id)
  values (v_project, p_subject_kind, p_subject_id, v_key, v_version, p_category,
    nullif(btrim(p_comment), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$function$;

-- 6. Grants --------------------------------------------------------------------------------------

revoke execute on function public.note_previous_document, public.note_is_current,
  public.note_carry_sources, public.note_carry_pending, public.carry_note_items,
  public.note_item_carried_link, public.record_note_carry_word, public.note_carry_check_reason,
  public.note_carry_checks, public.set_up_carried_check
  from public, anon, authenticated;
grant execute on function public.note_carry_sources, public.carry_note_items,
  public.record_note_carry_word, public.note_carry_checks, public.set_up_carried_check
  to authenticated;
