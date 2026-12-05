-- R39 (docs/ROADMAP.md; step 41 of docs/PLAN-v3.md, second half; decision D7): ranking criteria
-- 2 and 3 of the document register.
--
--   2. Documents waiting on it: the documents of the register and the interface items whose
--      recorded prerequisite the entry is, still open (a waiting document not validated, a
--      waiting interface item validated and not done), most first.
--   3. Latest submission date: the date the document is needed by (on site, by another work
--      package, by the schedule) minus the client's review delay and a resubmission margin,
--      both entered per project. Already past first, then the nearest.
--
-- Every row is inserted by a person, never updated: the latest needed-by date of an entry wins
-- (a null date clears it), a prerequisite is withdrawn by a withdrawal row, the latest value of
-- each project duration wins (a null clears it). R40 adds calibrated durations per work package
-- and document kind; the values here stay the entered fallback.
--
-- Read access. External accounts read none of these rows: an external party never learns of an
-- entry outside its scope (R12a). A limited internal account reads a needed-by date of an entry
-- it reads, and a prerequisite when it reads both ends. The waiting counts come from a definer
-- function over every prerequisite, so that the order is the same for every internal reader; a
-- limited account gets, beside the counts, how many waiting ends it does not read. Two things it
-- can thus learn without reading them: that a hidden waiting document was validated (the open
-- count falls), and, from a cycle refusal, that a chain of prerequisites runs through entries it
-- does not read.
--
-- Error codes: 42501 refusal (role, scope, unknown or unreadable row, one answer for all);
-- AR110 a prerequisite rule (itself, already recorded, a cycle, an item not validated, already
-- withdrawn).

-- 1. Types and tables ----------------------------------------------------------------------------

-- Where a value comes from (decision D5).
create type public.register_value_source as enum ('entered', 'imported');
-- What needs the document by that date.
create type public.needed_by_need as enum ('site', 'work_package', 'schedule');
-- The durations entered per project; R40 calibrates them.
create type public.project_duration as enum ('client_review', 'resubmission_margin');
create type public.project_duration_source as enum ('entered');

create table public.register_needed_by (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  entry_id uuid not null,
  needed_on date,
  need public.needed_by_need,
  source public.register_value_source not null,
  note text check (note is null or (char_length(note) between 1 and 500
    and note !~ '[[:cntrl:]]')),
  decided_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  check ((needed_on is null) = (need is null))
);
create index register_needed_by_idx on public.register_needed_by (entry_id, seq desc);

create table public.register_prerequisite (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  -- The document waited on.
  prerequisite_entry_id uuid not null,
  -- What waits on it: a document of the register or an interface item, exactly one.
  waiting_entry_id uuid,
  waiting_item_id uuid,
  origin public.register_value_source not null,
  decided_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (prerequisite_entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (waiting_entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (waiting_item_id, project_id) references public.interface_item (id, project_id)
    on delete cascade,
  check (num_nonnulls(waiting_entry_id, waiting_item_id) = 1),
  check (prerequisite_entry_id <> waiting_entry_id),
  unique (id, project_id)
);
create index register_prerequisite_prerequisite_idx
  on public.register_prerequisite (prerequisite_entry_id);
create index register_prerequisite_waiting_entry_idx
  on public.register_prerequisite (waiting_entry_id);
create index register_prerequisite_waiting_item_idx
  on public.register_prerequisite (waiting_item_id);

create table public.register_prerequisite_withdrawal (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  prerequisite_id uuid not null unique,
  reason text not null check (char_length(reason) between 1 and 500
    and reason !~ '[[:cntrl:]]'),
  decided_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (prerequisite_id, project_id)
    references public.register_prerequisite (id, project_id) on delete cascade
);

create table public.project_duration_value (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  duration public.project_duration not null,
  -- Calendar days; null clears the value.
  days integer check (days between 0 and 365),
  source public.project_duration_source not null default 'entered',
  decided_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now()
);
create index project_duration_value_idx
  on public.project_duration_value (project_id, duration, seq desc);

-- 2. Every table: a signed-in person's insert-only rows, audited, second factor -------------------

do $$
declare
  t text;
begin
  foreach t in array array['register_needed_by', 'register_prerequisite',
    'register_prerequisite_withdrawal', 'project_duration_value']
  loop
    execute format('create trigger %1$s_person before insert on public.%1$s
      for each row execute function public.require_person_act()', t);
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
    execute format('alter table public.%1$s enable row level security', t);
    execute format('create policy second_factor on public.%1$s as restrictive for all
      to authenticated using ((select public.require_aal2()))
      with check ((select public.require_aal2()))', t);
    execute format('revoke all on public.%1$s from anon, authenticated', t);
    execute format('grant select on public.%1$s to authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%1$s from service_role', t);
  end loop;
end;
$$;

-- 3. Read policies and current views -------------------------------------------------------------

create policy register_needed_by_select on public.register_needed_by for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and entry_id in (select public.readable_entries())));

-- Both ends read, as R12a links: a row naming a hidden end would show its id, its author and the
-- withdrawal reason, which describes a document the reader does not read.
create policy register_prerequisite_select on public.register_prerequisite for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and prerequisite_entry_id in (select public.readable_entries())
      and (waiting_entry_id is null or waiting_entry_id in (select public.readable_entries()))
      and (waiting_item_id is null
        or waiting_item_id in (select public.readable_interface_items()))));

create policy register_prerequisite_withdrawal_select on public.register_prerequisite_withdrawal
  for select to authenticated
  using (prerequisite_id in (select p.id from public.register_prerequisite p));

create policy project_duration_value_select on public.project_duration_value for select
  to authenticated
  using (project_id in (select public.full_projects())
    or project_id in (select public.limited_projects()));

create view public.register_needed_by_current with (security_invoker = true) as
select distinct on (n.entry_id) n.id, n.project_id, n.entry_id, n.needed_on, n.need, n.source,
  n.note, n.decided_by, n.decided_at
from public.register_needed_by n
order by n.entry_id, n.seq desc;

create view public.register_prerequisite_in_force with (security_invoker = true) as
select p.id, p.seq, p.project_id, p.prerequisite_entry_id, p.waiting_entry_id, p.waiting_item_id,
  p.origin, p.decided_by, p.decided_at
from public.register_prerequisite p
where not exists (
  select 1 from public.register_prerequisite_withdrawal w where w.prerequisite_id = p.id
);

create view public.project_duration_current with (security_invoker = true) as
select distinct on (d.project_id, d.duration) d.id, d.project_id, d.duration, d.days, d.source,
  d.decided_by, d.decided_at
from public.project_duration_value d
order by d.project_id, d.duration, d.seq desc;

revoke all on public.register_needed_by_current, public.register_prerequisite_in_force,
  public.project_duration_current from anon, authenticated;
grant select on public.register_needed_by_current, public.register_prerequisite_in_force,
  public.project_duration_current to authenticated;

-- 4. Ranking criterion 2: the waiting counts ------------------------------------------------------

/**
 * Per entry the caller reads that has an in-force prerequisite row: every such row (`recorded`),
 * those whose waiting end is still open (`open_entries`, `open_items`), and how many waiting ends
 * the caller does not read (`hidden`, counted in the other figures). Internal accounts only; any
 * other caller gets no row. Direct prerequisites only: no chain is followed.
 */
create function public.register_waiting(p_project_id uuid)
returns table (
  entry_id uuid, recorded integer, open_entries integer, open_items integer, hidden integer
)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  with level as (
    select public.access_level(p_project_id) as level
  ),
  readable as (
    select e.id from public.register_entry e, level
    where e.project_id = p_project_id
      and (level.level = 'full' or (level.level = 'limited'
        and e.id in (select public.readable_entries())))
  ),
  rows as (
    select p.prerequisite_entry_id as entry_id, p.waiting_entry_id, p.waiting_item_id,
      case
        when p.waiting_entry_id is not null then coalesce((
          select coalesce(s.recorded_status, s.derived_status)::text <> 'validated'
          from public.register_entry_state s where s.entry_id = p.waiting_entry_id), false)
        else coalesce((
          select v.review = 'validated' from public.interface_item_version v
          where v.item_id = p.waiting_item_id order by v.seq desc limit 1), false)
          and coalesce((
            select t.status <> 'done' from public.interface_status t
            where t.item_id = p.waiting_item_id order by t.seq desc limit 1), true)
      end as open,
      (select level from level) = 'full'
        or (p.waiting_entry_id is not null
          and p.waiting_entry_id in (select id from readable))
        or (p.waiting_item_id is not null
          and p.waiting_item_id in (select public.readable_interface_items())) as shown
    from public.register_prerequisite p
    where p.project_id = p_project_id
      and p.prerequisite_entry_id in (select id from readable)
      and not exists (
        select 1 from public.register_prerequisite_withdrawal w where w.prerequisite_id = p.id
      )
  )
  select r.entry_id,
    count(*)::integer,
    (count(*) filter (where r.open and r.waiting_entry_id is not null))::integer,
    (count(*) filter (where r.open and r.waiting_item_id is not null))::integer,
    (count(*) filter (where not r.shown))::integer
  from rows r
  group by r.entry_id
  order by r.entry_id;
$$;

-- 5. Writes --------------------------------------------------------------------------------------

/** The one answer to a refused write on an entry: unknown, unreadable, out of role. */
create function public.require_entry_steerer(p_entry_id uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_project uuid;
begin
  perform public.require_aal2();
  select e.project_id into v_project from public.register_entry e where e.id = p_entry_id;
  if v_project is null or auth.uid() is null
     or coalesce(public.access_level(v_project), 'external') not in ('full', 'limited')
     or not public.can_read_entry(p_entry_id)
     or not public.has_role(v_project, array['change_manager']::public.project_role[]) then
    raise exception 'entry % not found', p_entry_id using errcode = 'insufficient_privilege';
  end if;
  return v_project;
end;
$$;

create function public.set_needed_by(
  p_entry_id uuid, p_needed_on date, p_need public.needed_by_need default null,
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid := public.require_entry_steerer(p_entry_id);
  v_id uuid;
begin
  perform public.require_aal2();
  insert into public.register_needed_by (project_id, entry_id, needed_on, need, source, note,
    decided_by)
  values (v_project, p_entry_id, p_needed_on, case when p_needed_on is not null then p_need end,
    'entered', nullif(btrim(coalesce(p_note, '')), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * Records one prerequisite after the caller's access was checked: the project's lock first, then
 * the rules, then the row. Returns the refused rule, or null with the new row. Called by
 * add_prerequisite and import_register_list only, so that both apply the same rules.
 */
create function public.insert_prerequisite(
  p_project_id uuid, p_prerequisite uuid, p_waiting_entry uuid, p_waiting_item uuid,
  p_origin public.register_value_source, out o_id uuid, out o_reason text
)
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(726179, hashtext(p_project_id::text));
  if p_waiting_entry is not null and p_waiting_entry = p_prerequisite then
    o_reason := 'self';
    return;
  end if;
  if p_waiting_item is not null and coalesce((
    select v.review <> 'validated' from public.interface_item_version v
    where v.item_id = p_waiting_item order by v.seq desc limit 1), true) then
    o_reason := 'item_not_validated';
    return;
  end if;
  if exists (
    select 1 from public.register_prerequisite p
    where p.prerequisite_entry_id = p_prerequisite
      and p.waiting_entry_id is not distinct from p_waiting_entry
      and p.waiting_item_id is not distinct from p_waiting_item
      and not exists (
        select 1 from public.register_prerequisite_withdrawal w where w.prerequisite_id = p.id)
  ) then
    o_reason := 'duplicate';
    return;
  end if;
  -- A cycle: the waiting document already comes, directly or through a chain, before the
  -- prerequisite. UNION (not UNION ALL) ends even on a cycle already recorded.
  if p_waiting_entry is not null and exists (
    with recursive after_waiting(entry_id) as (
      select p_waiting_entry
      union
      select p.waiting_entry_id
      from public.register_prerequisite p
      join after_waiting a on a.entry_id = p.prerequisite_entry_id
      where p.waiting_entry_id is not null
        and not exists (
          select 1 from public.register_prerequisite_withdrawal w where w.prerequisite_id = p.id)
    )
    select 1 from after_waiting where entry_id = p_prerequisite
  ) then
    o_reason := 'cycle';
    return;
  end if;
  insert into public.register_prerequisite (project_id, prerequisite_entry_id, waiting_entry_id,
    waiting_item_id, origin, decided_by)
  values (p_project_id, p_prerequisite, p_waiting_entry, p_waiting_item, p_origin, auth.uid())
  returning id into o_id;
end;
$$;

create function public.add_prerequisite(
  p_prerequisite_entry_id uuid, p_waiting_entry_id uuid default null,
  p_waiting_item_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_result record;
begin
  perform public.require_aal2();
  if num_nonnulls(p_waiting_entry_id, p_waiting_item_id) <> 1 then
    raise exception 'one waiting document or interface item' using errcode = '22023';
  end if;
  -- Every access condition first, with one answer, before any rule: a rule refusal on a hidden
  -- end would tell its state.
  select e.project_id into v_project from public.register_entry e
  where e.id = p_prerequisite_entry_id;
  if v_project is null or auth.uid() is null
     or coalesce(public.access_level(v_project), 'external') not in ('full', 'limited')
     or not public.has_role(v_project, array['change_manager']::public.project_role[])
     or not public.can_read_entry(p_prerequisite_entry_id)
     or (p_waiting_entry_id is not null and not (
       exists (select 1 from public.register_entry e
         where e.id = p_waiting_entry_id and e.project_id = v_project)
       and public.can_read_entry(p_waiting_entry_id)))
     or (p_waiting_item_id is not null and not (
       exists (select 1 from public.interface_item i
         where i.id = p_waiting_item_id and i.project_id = v_project)
       and p_waiting_item_id in (select public.readable_interface_items()))) then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
  select * into v_result from public.insert_prerequisite(v_project, p_prerequisite_entry_id,
    p_waiting_entry_id, p_waiting_item_id, 'entered');
  if v_result.o_reason is not null then
    raise exception 'prerequisite refused: %', v_result.o_reason using errcode = 'AR110';
  end if;
  return v_result.o_id;
end;
$$;

create function public.withdraw_prerequisite(p_prerequisite_id uuid, p_reason text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.register_prerequisite;
  v_id uuid;
begin
  perform public.require_aal2();
  select * into v_row from public.register_prerequisite p where p.id = p_prerequisite_id;
  if v_row.id is null or auth.uid() is null
     or coalesce(public.access_level(v_row.project_id), 'external') not in ('full', 'limited')
     or not public.has_role(v_row.project_id, array['change_manager']::public.project_role[])
     or not public.can_read_entry(v_row.prerequisite_entry_id)
     or (v_row.waiting_entry_id is not null and not public.can_read_entry(v_row.waiting_entry_id))
     or (v_row.waiting_item_id is not null
       and v_row.waiting_item_id not in (select public.readable_interface_items())) then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.register_prerequisite_withdrawal (project_id, prerequisite_id, reason,
    decided_by)
  values (v_row.project_id, v_row.id, btrim(coalesce(p_reason, '')), auth.uid())
  on conflict (prerequisite_id) do nothing
  returning id into v_id;
  if v_id is null then
    raise exception 'prerequisite refused: already_withdrawn' using errcode = 'AR110';
  end if;
  return v_id;
end;
$$;

/** A project's duration, by an administrator or a change manager reading the whole project. */
create function public.set_project_duration(
  p_project_id uuid, p_duration public.project_duration, p_days integer
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_latest public.project_duration_value;
  v_id uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null
     or public.access_level(p_project_id) is distinct from 'full'
     or not (public.owns_project(p_project_id) or public.has_role(p_project_id,
       array['administrator', 'change_manager']::public.project_role[])) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  perform public.lock_project_access(p_project_id);
  select d.* into v_latest from public.project_duration_value d
  where d.project_id = p_project_id and d.duration = p_duration order by d.seq desc limit 1;
  if v_latest.id is not null and v_latest.days is not distinct from p_days then
    return v_latest.id;
  end if;
  insert into public.project_duration_value (project_id, duration, days, decided_by)
  values (p_project_id, p_duration, p_days, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * The imported list of documents (step 41), in one transaction: the new entries, their needed-by
 * dates and their prerequisites, so that a refused part never leaves entries a retry would skip.
 * `p_rows` holds, in source row order: row, code, title, kind, work_package_id, planned_on,
 * needed_on, prerequisites (codes, at most 50). Entries keep the insert rules of the register
 * (role, scope); dates and prerequisites need the change manager role. Each prerequisite code
 * read is created or returned as skipped with its reason: unknown (no entry of the project with
 * that code that the caller reads), self, duplicate, cycle.
 */
create function public.import_register_list(
  p_project_id uuid, p_rows jsonb, p_need public.needed_by_need default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb;
  v_entry uuid;
  v_code text;
  v_prerequisite uuid;
  v_result record;
  v_ids jsonb := '{}';
  v_created integer := 0;
  v_references integer := 0;
  v_linked integer := 0;
  v_skipped jsonb := '[]';
  v_duplicates jsonb := '[]';
  v_steering boolean;
begin
  perform public.require_aal2();
  if auth.uid() is null or jsonb_typeof(p_rows) is distinct from 'array'
     or coalesce(public.access_level(p_project_id), 'external') not in ('full', 'limited')
     or not public.has_role(p_project_id,
       array['change_manager', 'producer']::public.project_role[]) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  v_steering := exists (
    select 1 from jsonb_array_elements(p_rows) r
    where r ->> 'needed_on' is not null
      or jsonb_array_length(coalesce(r -> 'prerequisites', '[]')) > 0
  );
  if v_steering
     and not public.has_role(p_project_id, array['change_manager']::public.project_role[]) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  if p_need is null and exists (
    select 1 from jsonb_array_elements(p_rows) r where r ->> 'needed_on' is not null
  ) then
    raise exception 'a needed-by date needs what needs it' using errcode = '22023';
  end if;
  -- The project's prerequisite lock before the first audited insert, which takes the audit
  -- lock: add_prerequisite takes them in the same order, so the two never deadlock.
  perform pg_advisory_xact_lock(726179, hashtext(p_project_id::text));
  for v_row in select * from jsonb_array_elements(p_rows) loop
    if not public.in_scope(p_project_id, (v_row ->> 'work_package_id')::uuid) then
      raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
    end if;
    begin
      insert into public.register_entry (project_id, code, title, kind, work_package_id,
        planned_on, planned_source, created_by)
      values (p_project_id, v_row ->> 'code', v_row ->> 'title',
        (v_row ->> 'kind')::public.register_kind, (v_row ->> 'work_package_id')::uuid,
        (v_row ->> 'planned_on')::date,
        case when v_row ->> 'planned_on' is not null then 'imported' end, auth.uid())
      returning id into v_entry;
    exception when unique_violation then
      -- A code already in the register (one the caller may not read, or imported meanwhile):
      -- the row is skipped and counted, never the whole list lost.
      v_duplicates := v_duplicates || jsonb_build_object('row', (v_row ->> 'row')::integer,
        'reason', 'duplicate');
      continue;
    end;
    v_created := v_created + 1;
    v_ids := v_ids || jsonb_build_object(v_row ->> 'row', v_entry);
    if v_row ->> 'needed_on' is not null then
      insert into public.register_needed_by (project_id, entry_id, needed_on, need, source,
        decided_by)
      values (p_project_id, v_entry, (v_row ->> 'needed_on')::date, p_need, 'imported',
        auth.uid());
    end if;
  end loop;
  -- Prerequisites once every entry exists, in row order, so that the refused edge of a cycle
  -- is always the same one.
  for v_row in select * from jsonb_array_elements(p_rows) loop
    if jsonb_array_length(coalesce(v_row -> 'prerequisites', '[]')) > 50 then
      raise exception 'at most 50 prerequisites per row' using errcode = '22023';
    end if;
    v_entry := (v_ids ->> (v_row ->> 'row'))::uuid;
    if v_entry is null then
      continue;
    end if;
    for v_code in select jsonb_array_elements_text(coalesce(v_row -> 'prerequisites', '[]'))
    loop
      v_references := v_references + 1;
      select e.id into v_prerequisite from public.register_entry e
      where e.project_id = p_project_id and e.code = v_code;
      if v_prerequisite is null or not public.can_read_entry(v_prerequisite) then
        v_skipped := v_skipped || jsonb_build_object('row', (v_row ->> 'row')::integer,
          'code', v_code, 'reason', 'unknown');
        continue;
      end if;
      select * into v_result from public.insert_prerequisite(p_project_id, v_prerequisite,
        v_entry, null, 'imported');
      if v_result.o_reason is not null then
        v_skipped := v_skipped || jsonb_build_object('row', (v_row ->> 'row')::integer,
          'code', v_code, 'reason', v_result.o_reason);
      else
        v_linked := v_linked + 1;
      end if;
    end loop;
  end loop;
  return jsonb_build_object('created', v_created, 'duplicates', v_duplicates,
    'references', v_references, 'linked', v_linked, 'skipped', v_skipped);
end;
$$;

revoke execute on function public.register_waiting, public.require_entry_steerer,
  public.set_needed_by, public.insert_prerequisite, public.add_prerequisite,
  public.withdraw_prerequisite, public.set_project_duration, public.import_register_list
  from public, anon;
revoke execute on function public.insert_prerequisite, public.require_entry_steerer
  from authenticated;
grant execute on function public.register_waiting, public.set_needed_by,
  public.add_prerequisite, public.withdraw_prerequisite, public.set_project_duration,
  public.import_register_list to authenticated;
