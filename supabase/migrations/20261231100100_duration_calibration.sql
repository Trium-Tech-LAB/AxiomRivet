-- R40 (docs/ROADMAP.md; step 49 of docs/PLAN-v3.md; decision D8): durations calibrated from the
-- project's own history, deterministically and without any model.
--
-- Calibrated here, from stated dates (never recording timestamps):
--   client_review  the client's review delay: an index's deposit date (register_index_event
--                  `deposited`, occurred_on) to its return date (review_return.returned_on);
--   reply_time     the time to reply to a return: the return date to the deposit date of the
--                  entry's next index;
--   review_cycles  the number of indices deposited up to the first accepted return of an entry
--                  now validated.
-- The other durations of D8's proposed list (a remark's closing, an interface's agreement, a
-- change order's decision) have only recording timestamps as their end: a history recorded in
-- one sitting would give zeros. They are not calibrated in R40 (BUILD-STATUS.md).
--
-- The statistic (designed before any code, see docs/MEASUREMENT-v3.md): the completed
-- observations of a scope (work package x document kind), latest first by end date, then start
-- date, then source; the window is the first K (project setting, default 10). Below M completed
-- observations (default 5) the scope falls back to the same kind over the whole project, then to
-- the value a person entered (or the contract sets, with its citation), then to none. The value
-- is the upper median (element floor(n/2) of the ascending sort, always an observed value),
-- after adding once each open cycle whose elapsed time already exceeds the window's median and
-- that started no earlier than the window's oldest start. An open cycle never counts towards M.
-- The resubmission margin of the ranking is (cycles - 1) x (review delay + reply time) of the
-- entry's scope.
--
-- Values are computed when read, over every row of the project, so that every internal reader
-- (and every export) gets the same value; a limited account sees only the observations it reads,
-- the counts covering the others. External accounts get nothing. A person may override any value
-- for a scope or one entry, with a reason: an inserted row that always wins, the calibrated value
-- shown beside it.
--
-- No silent change: a remark due date counted by the project's rule is frozen once communicated
-- (exported, or confirmed by a person) as a row of remark_due; when the rule's date then moves,
-- the new date is proposed beside it, and only a person accepting it changes it (an inserted
-- row). The latest date to send of the ranking (an internal planning date) follows the calibrated
-- value and names it.
--
-- Error codes: 42501 refusal (one answer for all); 22023 an argument outside its domain; AR111 a
-- proposal that is no longer the current one.

-- 1. Settings, entered values with a citation, overrides ------------------------------------------

create table public.calibration_setting (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  window_k integer not null check (window_k between 3 and 50),
  minimum_m integer not null check (minimum_m >= 1),
  decided_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  check (minimum_m <= window_k)
);
create index calibration_setting_idx on public.calibration_setting (project_id, seq desc);

create table public.duration_override (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  duration public.project_duration not null,
  -- The scope: one entry, or a work package and/or a document kind (null: any).
  work_package_id uuid,
  kind public.register_kind,
  entry_id uuid,
  -- Days (cycles for review_cycles); null withdraws the override of that scope.
  value integer check (value between 0 and 365),
  reason text not null check (char_length(reason) between 1 and 500 and reason !~ '[[:cntrl:]]'),
  decided_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (work_package_id, project_id) references public.work_package (id, project_id)
    on delete cascade,
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  check (entry_id is null or (work_package_id is null and kind is null)),
  check (duration in ('client_review', 'reply_time', 'review_cycles', 'resubmission_margin'))
);
create index duration_override_idx on public.duration_override (project_id, duration, seq desc);

-- R39's entered values: the two durations it knows, now with an optional citation of the
-- contract (D5). A cited value is a value the contract sets.
alter table public.project_duration_value
  add column citation_fragment_id uuid references public.fragment (id) on delete cascade,
  add column citation_passage text,
  add constraint project_duration_value_entered_durations
    check (duration in ('client_review', 'resubmission_margin')),
  add constraint project_duration_value_citation
    check ((citation_fragment_id is null) = (citation_passage is null)
      and (source = 'contract') = (citation_fragment_id is not null));

create function public.duration_citation_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_text text;
begin
  if new.citation_fragment_id is null then
    return new;
  end if;
  select f.text into v_text from public.fragment f
  where f.id = new.citation_fragment_id and f.project_id = new.project_id;
  if v_text is null or position(new.citation_passage in v_text) = 0
     or btrim(new.citation_passage) = '' then
    raise exception 'the cited passage is not in the fragment' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke execute on function public.duration_citation_rules from public, anon, authenticated;
create trigger project_duration_value_citation before insert on public.project_duration_value
  for each row execute function public.duration_citation_rules();
create trigger project_duration_value_contract_source before insert
  on public.project_duration_value
  for each row execute function public.contract_source_only('citation_fragment_id');

drop view public.project_duration_current;
create view public.project_duration_current with (security_invoker = true) as
select distinct on (d.project_id, d.duration) d.id, d.project_id, d.duration, d.days, d.source,
  d.citation_fragment_id, d.citation_passage, d.decided_by, d.decided_at
from public.project_duration_value d
order by d.project_id, d.duration, d.seq desc;
revoke all on public.project_duration_current from anon, authenticated;
grant select on public.project_duration_current to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['calibration_setting', 'duration_override']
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

create policy calibration_setting_select on public.calibration_setting for select
  to authenticated
  using (project_id in (select public.full_projects())
    or project_id in (select public.limited_projects()));

-- A limited account reads the overrides of the whole project or a kind, those of its packages,
-- and those of the entries it reads.
create policy duration_override_select on public.duration_override for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and (entry_id is null or entry_id in (select public.readable_entries()))
      and (work_package_id is null
        or work_package_id = any (public.my_work_packages(project_id)))));

-- 2. Observations -----------------------------------------------------------------------------

create type public.duration_observation as (
  duration public.project_duration,
  work_package_id uuid,
  kind public.register_kind,
  start_on date,
  end_on date,
  -- Days (cycles for review_cycles); for an open cycle, the elapsed time (a lower bound).
  value integer,
  completed boolean,
  -- A completed observation that cannot be read as a duration (an end before its start): kept
  -- out of the statistic, counted and shown.
  excluded boolean,
  source_id uuid
);

/** Every observation of the project's history, for the three calibrated durations. */
create function public.duration_observation_rows(p_project_id uuid, p_today date)
returns setof public.duration_observation
language sql stable security definer set search_path = '' as $$
  with deposits as (
    select distinct on (ev.entry_id, ev.index_label) ev.entry_id, ev.index_label,
      ev.occurred_on, ev.seq
    from public.register_index_event ev
    where ev.project_id = p_project_id and ev.kind = 'deposited'
    order by ev.entry_id, ev.index_label, ev.seq desc
  ),
  d as (
    select dp.entry_id, dp.index_label, dp.occurred_on, dp.seq, e.work_package_id, e.kind,
      rr.id as return_id, rr.returned_on,
      public.review_code_meaning_of(p_project_id, rr.review_code)::text as meaning,
      (select min(x.seq) from deposits x where x.entry_id = dp.entry_id and x.seq > dp.seq)
        as next_seq,
      coalesce(coalesce(st.recorded_status, st.derived_status)::text = 'validated', false)
        as validated
    from deposits dp
    join public.register_entry e on e.id = dp.entry_id
    left join public.submission s on s.project_id = p_project_id and s.document_code = e.code
      and s.revision = dp.index_label
    left join public.review_return rr on rr.submission_id = s.id
    left join public.register_entry_state st on st.entry_id = dp.entry_id
  ),
  entries as (
    select d.entry_id, d.work_package_id, d.kind, bool_or(d.validated) as validated,
      min(d.occurred_on) as first_on,
      -- The first accepted return, by deposit order.
      (select min(x.seq) from d x where x.entry_id = d.entry_id and x.meaning = 'accepted')
        as accepted_seq
    from d group by d.entry_id, d.work_package_id, d.kind
  )
  -- 1. The client's review delay.
  select 'client_review'::public.project_duration, d.work_package_id, d.kind, d.occurred_on,
    d.returned_on, d.returned_on - d.occurred_on, true, d.returned_on < d.occurred_on, d.entry_id
  from d where d.returned_on is not null
  union all
  select 'client_review', d.work_package_id, d.kind, d.occurred_on, null,
    p_today - d.occurred_on, false, false, d.entry_id
  from d where d.return_id is null and d.next_seq is null and not d.validated
    and d.occurred_on <= p_today
  union all
  -- 2. The time to reply to a return: to the next index's deposit.
  select 'reply_time', d.work_package_id, d.kind, d.returned_on, nx.occurred_on,
    nx.occurred_on - d.returned_on, true, nx.occurred_on < d.returned_on, d.entry_id
  from d join deposits nx on nx.entry_id = d.entry_id and nx.seq = d.next_seq
  where d.returned_on is not null
  union all
  select 'reply_time', d.work_package_id, d.kind, d.returned_on, null,
    p_today - d.returned_on, false, false, d.entry_id
  from d where d.returned_on is not null and d.next_seq is null and not d.validated
    and d.meaning is distinct from 'accepted' and d.returned_on <= p_today
  union all
  -- 3. Review cycles: indices deposited up to the first accepted return (all of them when the
  -- entry was validated without one, by a person's recorded status).
  select 'review_cycles', en.work_package_id, en.kind, en.first_on,
    (select max(coalesce(x.returned_on, x.occurred_on)) from d x where x.entry_id = en.entry_id
      and x.seq <= coalesce(en.accepted_seq, x.seq)),
    (select count(*)::integer from d x where x.entry_id = en.entry_id
      and x.seq <= coalesce(en.accepted_seq, x.seq)),
    true, false, en.entry_id
  from entries en where en.validated
  union all
  -- Open: the indices so far, plus the one a refused or resubmit return calls for.
  select 'review_cycles', en.work_package_id, en.kind, en.first_on, null,
    (select count(*)::integer from d x where x.entry_id = en.entry_id)
      + case when (select x.meaning from d x where x.entry_id = en.entry_id
          order by x.seq desc limit 1) in ('resubmit', 'refused') then 1 else 0 end,
    false, false, en.entry_id
  from entries en where not en.validated;
$$;
revoke execute on function public.duration_observation_rows from public, anon, authenticated;

/** The upper median: element floor(n/2) of the ascending sort, an observed value. */
create function public.upper_median(p_values integer[]) returns integer
language sql immutable set search_path = '' as $$
  select (array(select x from unnest(p_values) x order by x))[cardinality(p_values) / 2 + 1];
$$;

/**
 * The statistic over one scope's observations: value (null below M completed), the window size,
 * the completed count, the open cycles counted.
 */
create function public.calibrate_window(
  p_obs public.duration_observation[], p_k integer, p_m integer
) returns table (value integer, n integer, total integer, open_counted integer, excluded integer)
language sql immutable set search_path = '' as $$
  with o as (select * from unnest(p_obs)),
  done as (select * from o where o.completed and not o.excluded),
  w as (
    select * from done order by done.end_on desc, done.start_on desc, done.source_id asc
    limit p_k
  ),
  m0 as (
    select public.upper_median(array(select w.value from w)) as v,
      (select min(w.start_on) from w) as first
  ),
  added as (
    select o.value from o, m0
    where not o.completed and o.value > m0.v and o.start_on >= m0.first
  ),
  enough as (select (select count(*) from done) >= p_m as ok)
  select
    case when (select ok from enough) then
      public.upper_median(array(select w.value from w union all select a.value from added a))
    end,
    (select count(*)::integer from w),
    (select count(*)::integer from done),
    case when (select ok from enough) then (select count(*)::integer from added) else 0 end,
    (select count(*)::integer from o where o.excluded);
$$;

-- 3. Resolution -------------------------------------------------------------------------------

/** Today in Paris, as the register bounds its dates. */
create function public.paris_today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Europe/Paris')::date;
$$;

/**
 * Per duration (the three calibrated ones and the resubmission margin), work package (null: the
 * entries common to the contract) and document kind: the value in force, its level (override,
 * scope, kind, computed, entered, none) and everything its basis shows. Internal accounts only.
 */
create function public.resolved_durations(p_project_id uuid, p_today date default null)
returns table (
  duration public.project_duration, work_package_id uuid, kind public.register_kind,
  value integer, level text, n integer, total integer, open_counted integer, excluded integer,
  kind_n integer, kind_total integer, window_k integer, minimum_m integer,
  calibrated_value integer, calibrated_level text,
  entered_days integer, entered_source text, entered_by uuid, entered_at timestamptz,
  entered_fragment_id uuid, entered_passage text,
  override_id uuid, override_reason text, override_by uuid, override_at timestamptz,
  components jsonb
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := coalesce(p_today, public.paris_today());
  v_obs public.duration_observation[];
  v_k integer := 10;
  v_m integer := 5;
  v_packages uuid[];
  v_kind public.register_kind;
  v_wp uuid;
  v_d public.project_duration;
  v_scope record;
  v_wide record;
  -- The entered value and the override in force of the scope (scalars: a record left unassigned
  -- cannot be read).
  e_days integer; e_source text; e_by uuid; e_at timestamptz; e_fragment uuid; e_passage text;
  o_id uuid; o_value integer; o_reason text; o_by uuid; o_at timestamptz;
  v_found jsonb := '{}';
  v_cycles integer;
  v_review integer;
  v_reply integer;
begin
  perform public.require_aal2();
  if coalesce(public.access_level(p_project_id), 'external') not in ('full', 'limited') then
    return;
  end if;
  select s.window_k, s.minimum_m into v_k, v_m from public.calibration_setting s
  where s.project_id = p_project_id order by s.seq desc limit 1;
  v_k := coalesce(v_k, 10);
  v_m := coalesce(v_m, 5);
  v_obs := array(select o from public.duration_observation_rows(p_project_id, v_today) o);
  v_packages := array(select w.id from public.work_package w where w.project_id = p_project_id
    order by w.code, w.id) || array[null::uuid];
  foreach v_wp in array v_packages loop
    foreach v_kind in array enum_range(null::public.register_kind) loop
      foreach v_d in array array['client_review', 'reply_time',
        'review_cycles']::public.project_duration[] loop
        select * into v_scope from public.calibrate_window(array(
          select o from unnest(v_obs) o where o.duration = v_d
            and o.work_package_id is not distinct from v_wp and o.kind = v_kind), v_k, v_m);
        select * into v_wide from public.calibrate_window(array(
          select o from unnest(v_obs) o where o.duration = v_d and o.kind = v_kind), v_k, v_m);
        e_days := null; e_source := null; e_by := null; e_at := null; e_fragment := null;
        e_passage := null;
        if v_d = 'client_review' then
          select c.days, c.source::text, c.decided_by, c.decided_at, c.citation_fragment_id,
            c.citation_passage
          into e_days, e_source, e_by, e_at, e_fragment, e_passage
          from public.project_duration_current c
          where c.project_id = p_project_id and c.duration = v_d and c.days is not null;
        elsif v_d = 'reply_time' then
          select r.delay_days, 'entered', r.decided_by, r.decided_at
          into e_days, e_source, e_by, e_at
          from public.remark_due_rule r
          where r.project_id = p_project_id order by r.seq desc limit 1;
          if e_days is null then
            e_source := null; e_by := null; e_at := null;
          end if;
        end if;
        o_id := null; o_value := null; o_reason := null; o_by := null; o_at := null;
        select o.id, o.value, o.reason, o.decided_by, o.decided_at
        into o_id, o_value, o_reason, o_by, o_at
        from (
          select distinct on (x.work_package_id, x.kind) x.*
          from public.duration_override x
          where x.project_id = p_project_id and x.duration = v_d and x.entry_id is null
            and (x.work_package_id is null or x.work_package_id is not distinct from v_wp)
            and (x.kind is null or x.kind = v_kind)
          order by x.work_package_id, x.kind, x.seq desc
        ) o
        where o.value is not null
        order by (o.work_package_id is not null) desc, (o.kind is not null) desc
        limit 1;
        duration := v_d;
        work_package_id := v_wp;
        kind := v_kind;
        n := v_scope.n;
        total := v_scope.total;
        excluded := v_scope.excluded;
        kind_n := v_wide.n;
        kind_total := v_wide.total;
        window_k := v_k;
        minimum_m := v_m;
        calibrated_value := coalesce(v_scope.value, v_wide.value);
        calibrated_level := case when v_scope.value is not null then 'scope'
          when v_wide.value is not null then 'kind' end;
        open_counted := case when v_scope.value is not null then v_scope.open_counted
          else v_wide.open_counted end;
        entered_days := e_days;
        entered_source := e_source;
        entered_by := e_by;
        entered_at := e_at;
        entered_fragment_id := e_fragment;
        entered_passage := e_passage;
        override_id := o_id;
        override_reason := o_reason;
        override_by := o_by;
        override_at := o_at;
        components := null;
        value := coalesce(o_value, calibrated_value, e_days);
        level := case when o_id is not null then 'override'
          when calibrated_level is not null then calibrated_level
          when e_days is not null then 'entered' else 'none' end;
        v_found := v_found || jsonb_build_object(v_d::text, value);
        return next;
      end loop;
      -- The resubmission margin of the ranking: an override, else (cycles - 1) x (review +
      -- reply) of this scope when the cycles are calibrated (or overridden) and both day terms
      -- resolve, else the entered value.
      v_cycles := (v_found ->> 'review_cycles')::integer;
      v_review := (v_found ->> 'client_review')::integer;
      v_reply := (v_found ->> 'reply_time')::integer;
      o_id := null; o_value := null; o_reason := null; o_by := null; o_at := null;
      select o.id, o.value, o.reason, o.decided_by, o.decided_at
      into o_id, o_value, o_reason, o_by, o_at
      from (
        select distinct on (x.work_package_id, x.kind) x.*
        from public.duration_override x
        where x.project_id = p_project_id and x.duration = 'resubmission_margin'
          and x.entry_id is null
          and (x.work_package_id is null or x.work_package_id is not distinct from v_wp)
          and (x.kind is null or x.kind = v_kind)
        order by x.work_package_id, x.kind, x.seq desc
      ) o
      where o.value is not null
      order by (o.work_package_id is not null) desc, (o.kind is not null) desc
      limit 1;
      e_days := null; e_source := null; e_by := null; e_at := null; e_fragment := null;
      e_passage := null;
      select c.days, c.source::text, c.decided_by, c.decided_at, c.citation_fragment_id,
        c.citation_passage
      into e_days, e_source, e_by, e_at, e_fragment, e_passage
      from public.project_duration_current c
      where c.project_id = p_project_id and c.duration = 'resubmission_margin'
        and c.days is not null;
      duration := 'resubmission_margin';
      work_package_id := v_wp;
      kind := v_kind;
      n := null; total := null; open_counted := null; excluded := null;
      kind_n := null; kind_total := null;
      window_k := v_k;
      minimum_m := v_m;
      calibrated_value := case when v_cycles is not null and v_review is not null
        and v_reply is not null then greatest(v_cycles - 1, 0) * (v_review + v_reply) end;
      calibrated_level := case when calibrated_value is not null then 'computed' end;
      components := case when calibrated_value is not null then jsonb_build_object(
        'cycles', v_cycles, 'review', v_review, 'reply', v_reply) end;
      entered_days := e_days;
      entered_source := e_source;
      entered_by := e_by;
      entered_at := e_at;
      entered_fragment_id := e_fragment;
      entered_passage := e_passage;
      override_id := o_id;
      override_reason := o_reason;
      override_by := o_by;
      override_at := o_at;
      value := coalesce(o_value, calibrated_value, e_days);
      level := case when o_id is not null then 'override'
        when calibrated_value is not null then 'computed'
        when e_days is not null then 'entered' else 'none' end;
      v_found := '{}';
      return next;
    end loop;
  end loop;
end;
$$;

/**
 * The observations of one scope (a work package, or every package with p_all_packages) that the
 * caller reads, each with its source entry: the basis of a calibrated value, row by row.
 */
create function public.duration_observations(
  p_project_id uuid, p_duration public.project_duration, p_kind public.register_kind,
  p_work_package_id uuid default null, p_all_packages boolean default false,
  p_today date default null
) returns table (
  start_on date, end_on date, value integer, completed boolean, excluded boolean,
  entry_id uuid, code text
)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select o.start_on, o.end_on, o.value, o.completed, o.excluded, o.source_id, e.code
  from public.duration_observation_rows(p_project_id,
    coalesce(p_today, public.paris_today())) o
  join public.register_entry e on e.id = o.source_id
  where coalesce(public.access_level(p_project_id), 'external') in ('full', 'limited')
    and o.duration = p_duration and o.kind = p_kind
    and (p_all_packages or o.work_package_id is not distinct from p_work_package_id)
    and public.can_read_entry(o.source_id)
  order by o.completed desc, o.end_on desc nulls last, o.start_on desc, o.source_id;
$$;

-- 4. Writes ----------------------------------------------------------------------------------

/** The common refusal of a project-wide calibration write: full access, owner or a manager. */
create function public.require_duration_manager(p_project_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if auth.uid() is null
     or public.access_level(p_project_id) is distinct from 'full'
     or not (public.owns_project(p_project_id) or public.has_role(p_project_id,
       array['administrator', 'change_manager']::public.project_role[])) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
end;
$$;
revoke execute on function public.require_duration_manager from public, anon, authenticated;

create function public.set_calibration_setting(
  p_project_id uuid, p_window_k integer, p_minimum_m integer
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_duration_manager(p_project_id);
  insert into public.calibration_setting (project_id, window_k, minimum_m, decided_by)
  values (p_project_id, p_window_k, p_minimum_m, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- R39's writer gains the citation of the contract (D5); only the two entered durations.
drop function public.set_project_duration(uuid, public.project_duration, integer);
create function public.set_project_duration(
  p_project_id uuid, p_duration public.project_duration, p_days integer,
  p_fragment_id uuid default null, p_passage text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_latest public.project_duration_value;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_duration_manager(p_project_id);
  if p_duration not in ('client_review', 'resubmission_margin') then
    raise exception 'only the review delay and the margin are entered' using errcode = '22023';
  end if;
  if p_fragment_id is not null and (p_days is null or not exists (
       select 1 from public.fragment f
       where f.id = p_fragment_id and f.project_id = p_project_id
         and public.can_read_document(f.document_id)))
  then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  perform public.lock_project_access(p_project_id);
  select d.* into v_latest from public.project_duration_value d
  where d.project_id = p_project_id and d.duration = p_duration order by d.seq desc limit 1;
  if v_latest.id is not null and v_latest.days is not distinct from p_days
     and v_latest.citation_fragment_id is not distinct from p_fragment_id
     and v_latest.citation_passage is not distinct from p_passage then
    return v_latest.id;
  end if;
  insert into public.project_duration_value (project_id, duration, days, source,
    citation_fragment_id, citation_passage, decided_by)
  values (p_project_id, p_duration, p_days,
    case when p_fragment_id is not null then 'contract' else 'entered' end
      ::public.project_duration_source,
    p_fragment_id, case when p_fragment_id is not null then p_passage end, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.set_duration_override(
  p_project_id uuid, p_duration public.project_duration, p_value integer, p_reason text,
  p_work_package_id uuid default null, p_kind public.register_kind default null,
  p_entry_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if p_entry_id is not null then
    -- One entry: whoever may set its needed-by date (R39).
    if public.require_entry_steerer(p_entry_id) is distinct from p_project_id
       or p_work_package_id is not null or p_kind is not null then
      raise exception 'not found' using errcode = 'insufficient_privilege';
    end if;
  else
    perform public.require_duration_manager(p_project_id);
  end if;
  if p_duration not in ('client_review', 'reply_time', 'review_cycles', 'resubmission_margin')
  then
    raise exception 'no calibrated value to override' using errcode = '22023';
  end if;
  insert into public.duration_override (project_id, duration, work_package_id, kind, entry_id,
    value, reason, decided_by)
  values (p_project_id, p_duration, p_work_package_id, p_kind, p_entry_id, p_value,
    btrim(coalesce(p_reason, '')), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- The remark rule may now count the calibrated reply time, its entered delay the fallback.
alter table public.remark_due_rule drop constraint remark_due_rule_check;
alter table public.remark_due_rule add constraint remark_due_rule_check
  check ((basis <> 'delay' or delay_days is not null) and (basis <> 'sheet' or delay_days is null));

create or replace function public.set_remark_due_rule(
  p_project_id uuid, p_basis public.remark_due_basis, p_delay_days integer default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_latest public.remark_due_rule;
  v_delay integer := case when p_basis in ('delay', 'calibrated') then p_delay_days end;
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
  select r.* into v_latest from public.remark_due_rule r
  where r.project_id = p_project_id order by r.seq desc limit 1;
  if v_latest.id is not null and v_latest.basis = p_basis
     and v_latest.delay_days is not distinct from v_delay then
    return v_latest.id;
  end if;
  insert into public.remark_due_rule (project_id, basis, delay_days, decided_by)
  values (p_project_id, p_basis, v_delay, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 5. No silent change: frozen remark due dates and proposals -------------------------------

create type public.remark_due_origin as enum ('entered', 'exported', 'confirmed', 'accepted');
alter table public.remark_due
  add column origin public.remark_due_origin not null default 'entered',
  -- What the frozen date was counted from: the days and the return date.
  add column basis_days integer,
  add column basis_from date;

/**
 * The rule's date of each remark the caller reads (no own row considered): the sheet's, a delay
 * after the return, or the calibrated reply time after the return, with what it was counted from.
 * Internal accounts only; the remarks are those the comment's read policy grants.
 */
create function public.remark_rule_due(p_project_id uuid, p_today date default null)
returns table (comment_id uuid, due_on date, source text, basis_days integer, basis_from date)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  with rule as (
    select r.basis, r.delay_days from public.remark_due_rule r
    where r.project_id = p_project_id order by r.seq desc limit 1
  ),
  reply as (
    select d.work_package_id, d.kind, d.value from public.resolved_durations(p_project_id,
      p_today) d
    where d.duration = 'reply_time' and (select basis from rule) = 'calibrated'
  ),
  remarks as (
    select c.id, c.work_package_id, c.mapped_due_on, rr.returned_on, e.kind
    from public.comment c
    left join public.review_return rr on rr.document_id = c.document_id
    left join public.submission s on s.id = rr.submission_id
    left join public.register_entry e on e.project_id = p_project_id
      and e.code = s.document_code
    where c.project_id = p_project_id
      and coalesce(public.access_level(p_project_id), 'external') in ('full', 'limited')
      -- The comment's read policy (comment_member_select), for the caller.
      and (c.project_id in (select public.full_projects())
        or ((c.work_package_id is null
            or c.work_package_id in (select public.my_listed_work_packages()))
          and c.document_id in (select public.readable_documents())))
  ),
  counted as (
    select c.id, c.mapped_due_on, c.returned_on,
      case (select basis from rule)
        when 'delay' then (select delay_days from rule)
        when 'calibrated' then coalesce((select x.value from reply x
            where x.work_package_id is not distinct from c.work_package_id and x.kind = c.kind),
          (select delay_days from rule))
      end as days
    from remarks c
  )
  -- As R37: under a delay rule, the date counts from the return (none without one, and none
  -- made up); otherwise the sheet's own date.
  select c.id,
    case when (select basis from rule) in ('delay', 'calibrated') then c.returned_on + c.days
      else c.mapped_due_on end,
    case when (select basis from rule) in ('delay', 'calibrated') then (select basis::text from rule)
      when c.mapped_due_on is not null then 'sheet' end,
    case when (select basis from rule) in ('delay', 'calibrated') and c.returned_on is not null
      then c.days end,
    case when (select basis from rule) in ('delay', 'calibrated') then c.returned_on end
  from counted c;
$$;
revoke execute on function public.remark_rule_due from public, anon;
grant execute on function public.remark_rule_due to authenticated;

drop function public.remark_follow_up(uuid);
create function public.remark_follow_up(p_project_id uuid)
returns table (
  comment_id uuid, work_package_id uuid, mapped_work_package text, mapped_due_text text,
  assignee_id uuid, due_on date, due_source text, due_from date, status text,
  status_source text, status_review_code text, status_document_id uuid, status_note text,
  status_by uuid, status_at timestamptz,
  due_origin text, due_days integer, proposed_on date, proposed_days integer
)
language sql stable security invoker set search_path = '' as $$
  with rule_due as (
    select * from public.remark_rule_due(p_project_id)
    where public.access_level(p_project_id) in ('full', 'limited')
  ),
  remarks as (
    select c.id, c.work_package_id, c.mapped_work_package, c.mapped_due_text
    from public.comment c
    where c.project_id = p_project_id
      and public.access_level(p_project_id) in ('full', 'limited')
  )
  select c.id, c.work_package_id, c.mapped_work_package, c.mapped_due_text, a.assignee_id,
    case when own.id is not null and own.due_on is not null then own.due_on else r.due_on end,
    case when own.id is not null and own.due_on is not null then
        case when own.origin = 'entered' then 'manual' else 'frozen' end
      else r.source end,
    case when own.id is not null and own.due_on is not null then own.basis_from
      else r.basis_from end,
    coalesce(s.status::text, 'open'), s.source::text, s.review_code, s.source_document_id,
    s.note, s.decided_by, s.decided_at,
    case when own.id is not null and own.due_on is not null then own.origin::text end,
    case when own.id is not null and own.due_on is not null then own.basis_days
      else r.basis_days end,
    -- A frozen date the rule would now move: the new date, proposed beside it.
    case when own.origin in ('exported', 'confirmed', 'accepted') and own.due_on is not null
        and r.due_on is not null and r.due_on <> own.due_on
        and coalesce(s.status::text, 'open') in ('open', 'reopened')
      then r.due_on end,
    case when own.origin in ('exported', 'confirmed', 'accepted') and own.due_on is not null
        and r.due_on is not null and r.due_on <> own.due_on
        and coalesce(s.status::text, 'open') in ('open', 'reopened')
      then r.basis_days end
  from remarks c
  left join rule_due r on r.comment_id = c.id
  left join lateral (
    select x.* from public.remark_due x where x.comment_id = c.id order by x.seq desc limit 1
  ) own on true
  left join lateral (
    select x.* from public.remark_assignment x where x.comment_id = c.id
    order by x.seq desc limit 1
  ) a on true
  left join lateral (
    select x.* from public.remark_status x where x.comment_id = c.id order by x.seq desc limit 1
  ) s on true;
$$;
revoke execute on function public.remark_follow_up from public, anon;
grant execute on function public.remark_follow_up to authenticated;

/**
 * Freezes the rule-counted due dates of the given remarks as communicated: called by the export
 * for the remarks it writes. A remark the caller does not read, or one that already has its own
 * date, is left as it is. Returns how many were frozen.
 */
create function public.freeze_exported_due(p_project_id uuid, p_comment_ids uuid[])
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  perform public.require_aal2();
  if auth.uid() is null
     or coalesce(public.access_level(p_project_id), 'external') not in ('full', 'limited') then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  perform public.lock_project_access(p_project_id);
  insert into public.remark_due (project_id, comment_id, due_on, origin, basis_days, basis_from,
    decided_by)
  select p_project_id, r.comment_id, r.due_on, 'exported', r.basis_days, r.basis_from, auth.uid()
  from public.remark_rule_due(p_project_id) r
  where r.comment_id = any (p_comment_ids)
    and r.source in ('delay', 'calibrated') and r.due_on is not null
    and not exists (
      select 1 from public.remark_due x where x.comment_id = r.comment_id
        and x.seq = (select max(y.seq) from public.remark_due y where y.comment_id = r.comment_id)
        and x.due_on is not null
    );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

/** A person confirms a rule-counted due date as communicated: it no longer moves silently. */
create function public.confirm_remark_due(p_comment_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_rule record;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project := public.require_remark_follower(p_comment_id);
  select * into v_rule from public.remark_rule_due(v_project) r where r.comment_id = p_comment_id;
  if v_rule.due_on is null or v_rule.source not in ('delay', 'calibrated') or exists (
    select 1 from public.remark_due x where x.comment_id = p_comment_id
      and x.seq = (select max(y.seq) from public.remark_due y where y.comment_id = p_comment_id)
      and x.due_on is not null
  ) then
    raise exception 'no rule date to confirm' using errcode = 'AR111';
  end if;
  insert into public.remark_due (project_id, comment_id, due_on, origin, basis_days, basis_from,
    decided_by)
  values (v_project, p_comment_id, v_rule.due_on, 'confirmed', v_rule.basis_days,
    v_rule.basis_from, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * A person accepts the proposed date of a frozen due date. The proposal is recomputed here: a
 * date that is no longer the one proposed (the history moved meanwhile) is refused.
 */
create function public.accept_due_proposal(p_comment_id uuid, p_expected_on date)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_rule record;
  v_own public.remark_due;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project := public.require_remark_follower(p_comment_id);
  select * into v_rule from public.remark_rule_due(v_project) r where r.comment_id = p_comment_id;
  select x.* into v_own from public.remark_due x where x.comment_id = p_comment_id
  order by x.seq desc limit 1;
  if v_own.id is null or v_own.due_on is null
     or v_own.origin not in ('exported', 'confirmed', 'accepted')
     or v_rule.due_on is null or v_rule.due_on = v_own.due_on
     or v_rule.due_on is distinct from p_expected_on then
    raise exception 'this proposal is no longer the current one' using errcode = 'AR111';
  end if;
  insert into public.remark_due (project_id, comment_id, due_on, origin, basis_days, basis_from,
    decided_by)
  values (v_project, p_comment_id, v_rule.due_on, 'accepted', v_rule.basis_days,
    v_rule.basis_from, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.resolved_durations, public.duration_observations,
  public.set_calibration_setting, public.set_project_duration, public.set_duration_override,
  public.freeze_exported_due, public.confirm_remark_due, public.accept_due_proposal
  from public, anon;
grant execute on function public.resolved_durations, public.duration_observations,
  public.set_calibration_setting, public.set_project_duration, public.set_duration_override,
  public.freeze_exported_due, public.confirm_remark_due, public.accept_due_proposal
  to authenticated;

-- 6. Not validated -----------------------------------------------------------------------------

insert into public.validation_subject (kind, key, version, enabled) values
  ('feature', 'duration_calibration', 1, true);
