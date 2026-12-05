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

-- The cited passage may come from a piece a limited account does not read: the two citation
-- columns are read only through resolved_durations, which checks the cited piece for its reader.
-- R39's view keeps its columns.
revoke select on public.project_duration_value from authenticated;
grant select (id, seq, project_id, duration, days, source, decided_by, decided_at)
  on public.project_duration_value to authenticated;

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
  -- The project's states once (the view is costly per row).
  states as materialized (
    select st.entry_id,
      coalesce(st.recorded_status, st.derived_status)::text = 'validated' as validated
    from public.register_entry_state st where st.project_id = p_project_id
  ),
  d0 as (
    select dp.entry_id, dp.occurred_on, dp.seq, e.work_package_id, e.kind,
      rr.id as return_id, rr.returned_on,
      public.review_code_meaning_of(p_project_id, rr.review_code)::text as meaning,
      coalesce(st.validated, false) as validated
    from deposits dp
    join public.register_entry e on e.id = dp.entry_id and e.project_id = p_project_id
    left join public.submission s on s.project_id = p_project_id and s.document_code = e.code
      and s.revision = dp.index_label
    left join public.review_return rr on rr.submission_id = s.id
    left join states st on st.entry_id = dp.entry_id
  ),
  d as (
    select d0.*,
      lead(d0.seq) over w as next_seq,
      lead(d0.occurred_on) over w as next_on,
      -- The first accepted return, by deposit order.
      min(d0.seq) filter (where d0.meaning = 'accepted')
        over (partition by d0.entry_id) as accepted_seq,
      last_value(d0.meaning) over (w rows between unbounded preceding and unbounded following)
        as last_meaning
    from d0
    window w as (partition by d0.entry_id order by d0.seq)
  ),
  entries as (
    select d.entry_id, d.work_package_id, d.kind, bool_or(d.validated) as validated,
      min(d.occurred_on) as first_on,
      count(*)::integer as deposits,
      count(*) filter (where d.seq <= coalesce(d.accepted_seq, d.seq))::integer
        as up_to_accepted,
      max(coalesce(d.returned_on, d.occurred_on))
        filter (where d.seq <= coalesce(d.accepted_seq, d.seq)) as up_to_accepted_on,
      min(d.last_meaning) as last_meaning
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
  select 'reply_time', d.work_package_id, d.kind, d.returned_on, d.next_on,
    d.next_on - d.returned_on, true, d.next_on < d.returned_on, d.entry_id
  from d where d.returned_on is not null and d.next_seq is not null
  union all
  select 'reply_time', d.work_package_id, d.kind, d.returned_on, null,
    p_today - d.returned_on, false, false, d.entry_id
  from d where d.returned_on is not null and d.next_seq is null and not d.validated
    and d.meaning is distinct from 'accepted' and d.returned_on <= p_today
  union all
  -- 3. Review cycles: indices deposited up to the first accepted return (all of them when the
  -- entry was validated without one, by a person's recorded status).
  select 'review_cycles', en.work_package_id, en.kind, en.first_on, en.up_to_accepted_on,
    en.up_to_accepted, true, false, en.entry_id
  from entries en where en.validated
  union all
  -- Open: the indices so far, plus the one a refused or resubmit return calls for.
  select 'review_cycles', en.work_package_id, en.kind, en.first_on, null,
    en.deposits + case when en.last_meaning in ('resubmit', 'refused') then 1 else 0 end,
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
 * The statistic of every scope at once: per duration and kind, each work package (wide = false,
 * null: the entries common to the contract) and the whole project (wide = true). The value is null
 * below M completed observations; n is the window size, total the completed count, open_counted
 * the open cycles added, excluded the observations left out.
 */
create function public.calibrate_scopes(
  p_obs public.duration_observation[], p_k integer, p_m integer
) returns table (
  duration public.project_duration, work_package_id uuid, kind public.register_kind,
  wide boolean, value integer, n integer, total integer, open_counted integer, excluded integer
)
language sql immutable set search_path = '' as $$
  with o as (select * from unnest(p_obs)),
  g as (
    select o.*, false as wide, o.work_package_id as scope_wp from o
    union all
    select o.*, true, null::uuid from o
  ),
  ranked as (
    select g.*,
      case when g.completed and not g.excluded then row_number() over (
        partition by g.duration, g.wide, g.scope_wp, g.kind, (g.completed and not g.excluded)
        order by g.end_on desc, g.start_on desc, g.source_id asc) end as rn
    from g
  ),
  stats as (
    select r.duration, r.wide, r.scope_wp, r.kind,
      count(*) filter (where r.completed and not r.excluded) as total,
      count(*) filter (where r.rn <= p_k) as n,
      count(*) filter (where r.excluded) as excluded,
      array_agg(r.value order by r.value) filter (where r.rn <= p_k) as win,
      min(r.start_on) filter (where r.rn <= p_k) as first
    from ranked r group by r.duration, r.wide, r.scope_wp, r.kind
  ),
  med as (select s.*, s.win[cardinality(s.win) / 2 + 1] as m0 from stats s),
  added as (
    select m.duration, m.wide, m.scope_wp, m.kind, array_agg(r.value) as vals
    from med m
    join ranked r on r.duration = m.duration and r.wide = m.wide
      and r.scope_wp is not distinct from m.scope_wp and r.kind = m.kind
    where not r.completed and r.value > m.m0 and r.start_on >= m.first
    group by m.duration, m.wide, m.scope_wp, m.kind
  )
  select m.duration, m.scope_wp, m.kind, m.wide,
    case when m.total >= p_m then public.upper_median(m.win || coalesce(a.vals, '{}')) end,
    m.n::integer, m.total::integer,
    case when m.total >= p_m then coalesce(cardinality(a.vals), 0) else 0 end,
    m.excluded::integer
  from med m
  left join added a on a.duration = m.duration and a.wide = m.wide
    and a.scope_wp is not distinct from m.scope_wp and a.kind = m.kind;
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
 * scope, kind, computed, entered, none) and everything its basis shows. Internal accounts only;
 * the values are computed over every row, the same for every reader, but a limited account gets
 * only the scopes of its own packages (and the common one), and a cited passage only when it
 * reads the cited piece.
 */
create function public.duration_resolution(
  p_project_id uuid, p_today date, p_every_package boolean
)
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
  v_access text := coalesce(public.access_level(p_project_id), 'external');
  v_today date := coalesce(p_today, public.paris_today());
  v_k integer;
  v_m integer;
  v_stats jsonb;
  v_entered jsonb;
  v_overrides jsonb;
  v_packages uuid[];
  v_kind public.register_kind;
  v_wp uuid;
  v_d public.project_duration;
  v_scope jsonb;
  v_wide jsonb;
  v_e jsonb;
  v_o jsonb;
  v_found jsonb;
  v_cycles integer;
  v_review integer;
  v_reply integer;
begin
  perform public.require_aal2();
  if v_access not in ('full', 'limited') then
    return;
  end if;
  select s.window_k, s.minimum_m into v_k, v_m from public.calibration_setting s
  where s.project_id = p_project_id order by s.seq desc limit 1;
  v_k := coalesce(v_k, 10);
  v_m := coalesce(v_m, 5);
  -- Every scope's statistic in one pass, keyed duration|wide|package|kind.
  select coalesce(jsonb_object_agg(
      c.duration || '|' || c.wide || '|' || coalesce(c.work_package_id::text, '') || '|'
        || c.kind, to_jsonb(c)), '{}')
  into v_stats
  from public.calibrate_scopes(
    array(select o from public.duration_observation_rows(p_project_id, v_today) o), v_k, v_m) c;
  -- The values entered, read once: the review delay and the margin (with a citation only for a
  -- reader of the cited piece), the reply delay of the remark rule.
  select coalesce(jsonb_object_agg(x.duration, to_jsonb(x)), '{}') into v_entered
  from (
    select distinct on (d.duration) d.duration, d.days, d.source::text as source, d.decided_by,
      d.decided_at,
      case when public.can_read_document(f.document_id) then d.citation_fragment_id end
        as fragment_id,
      case when public.can_read_document(f.document_id) then d.citation_passage end as passage
    from public.project_duration_value d
    left join public.fragment f on f.id = d.citation_fragment_id
    where d.project_id = p_project_id
    order by d.duration, d.seq desc
  ) x
  where x.days is not null;
  select v_entered || coalesce((
    select jsonb_build_object('reply_time', jsonb_build_object('days', r.delay_days,
      'source', 'entered', 'decided_by', r.decided_by, 'decided_at', r.decided_at))
    from public.remark_due_rule r
    where r.project_id = p_project_id order by r.seq desc limit 1
  ), '{}') into v_entered;
  if (v_entered -> 'reply_time' ->> 'days') is null then
    v_entered := v_entered - 'reply_time';
  end if;
  -- The overrides in force of every scope (a withdrawn one is no override), read once.
  select coalesce(jsonb_agg(to_jsonb(o)), '[]') into v_overrides
  from (
    select distinct on (x.duration, x.work_package_id, x.kind) x.id, x.duration,
      x.work_package_id, x.kind, x.value, x.reason, x.decided_by, x.decided_at
    from public.duration_override x
    where x.project_id = p_project_id and x.entry_id is null
    order by x.duration, x.work_package_id, x.kind, x.seq desc
  ) o
  where o.value is not null;
  v_packages := array(
    select w.id from public.work_package w
    where w.project_id = p_project_id
      and (v_access = 'full' or p_every_package
        or w.id = any (public.my_work_packages(p_project_id)))
    order by w.code, w.id) || array[null::uuid];
  foreach v_wp in array v_packages loop
    foreach v_kind in array enum_range(null::public.register_kind) loop
      v_found := '{}';
      foreach v_d in array array['client_review', 'reply_time', 'review_cycles',
        'resubmission_margin']::public.project_duration[] loop
        -- The override of the narrowest scope that applies: package and kind, package, kind,
        -- then the whole project.
        v_o := null;
        select t.x into v_o from jsonb_array_elements(v_overrides) as t(x)
        where t.x ->> 'duration' = v_d::text
          and (t.x ->> 'work_package_id' is null or (t.x ->> 'work_package_id')::uuid = v_wp)
          and (t.x ->> 'kind' is null or t.x ->> 'kind' = v_kind::text)
        order by (t.x ->> 'work_package_id' is not null) desc, (t.x ->> 'kind' is not null) desc
        limit 1;
        v_e := v_entered -> v_d::text;
        duration := v_d;
        work_package_id := v_wp;
        kind := v_kind;
        window_k := v_k;
        minimum_m := v_m;
        entered_days := (v_e ->> 'days')::integer;
        entered_source := v_e ->> 'source';
        entered_by := (v_e ->> 'decided_by')::uuid;
        entered_at := (v_e ->> 'decided_at')::timestamptz;
        entered_fragment_id := (v_e ->> 'fragment_id')::uuid;
        entered_passage := v_e ->> 'passage';
        override_id := (v_o ->> 'id')::uuid;
        override_reason := v_o ->> 'reason';
        override_by := (v_o ->> 'decided_by')::uuid;
        override_at := (v_o ->> 'decided_at')::timestamptz;
        if v_d <> 'resubmission_margin' then
          v_scope := v_stats -> (v_d || '|false|' || coalesce(v_wp::text, '') || '|' || v_kind);
          v_wide := v_stats -> (v_d || '|true||' || v_kind);
          n := coalesce((v_scope ->> 'n')::integer, 0);
          total := coalesce((v_scope ->> 'total')::integer, 0);
          kind_n := coalesce((v_wide ->> 'n')::integer, 0);
          kind_total := coalesce((v_wide ->> 'total')::integer, 0);
          calibrated_value := coalesce((v_scope ->> 'value')::integer,
            (v_wide ->> 'value')::integer);
          calibrated_level := case when v_scope ->> 'value' is not null then 'scope'
            when v_wide ->> 'value' is not null then 'kind' end;
          -- The counts of the level that gave the value.
          open_counted := coalesce(case when calibrated_level = 'kind'
            then (v_wide ->> 'open_counted')::integer
            else (v_scope ->> 'open_counted')::integer end, 0);
          excluded := coalesce(case when calibrated_level = 'kind'
            then (v_wide ->> 'excluded')::integer
            else (v_scope ->> 'excluded')::integer end, 0);
          components := null;
        else
          -- The resubmission margin of the ranking: (cycles - 1) x (review + reply) of this
          -- scope when the three resolve.
          v_cycles := (v_found ->> 'review_cycles')::integer;
          v_review := (v_found ->> 'client_review')::integer;
          v_reply := (v_found ->> 'reply_time')::integer;
          n := null; total := null; open_counted := null; excluded := null;
          kind_n := null; kind_total := null;
          calibrated_value := case when v_cycles is not null and v_review is not null
            and v_reply is not null then greatest(v_cycles - 1, 0) * (v_review + v_reply) end;
          calibrated_level := case when calibrated_value is not null then 'computed' end;
          components := case when calibrated_value is not null then jsonb_build_object(
            'cycles', v_cycles, 'review', v_review, 'reply', v_reply) end;
        end if;
        value := coalesce((v_o ->> 'value')::integer, calibrated_value, entered_days);
        level := case when override_id is not null then 'override'
          when calibrated_level is not null then calibrated_level
          when entered_days is not null then 'entered' else 'none' end;
        v_found := v_found || jsonb_build_object(v_d::text, value);
        return next;
      end loop;
    end loop;
  end loop;
end;
$$;
revoke execute on function public.duration_resolution from public, anon, authenticated;

/**
 * The durations as a reader sees them: every scope for a full account, its own packages' and the
 * common one for a limited account, nothing for an external one. (Remark due dates count with
 * every package, through duration_resolution, so that a date is the same for every reader.)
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
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select * from public.duration_resolution(p_project_id, p_today, false);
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
    select d.work_package_id, d.kind, d.value
    from public.duration_resolution(p_project_id, p_today, true) d
    where d.duration = 'reply_time' and (select basis from rule) = 'calibrated'
  ),
  remarks as (
    -- The scope of the reviewed entry (its observations are counted there), else the remark's.
    select c.id, case when e.id is not null then e.work_package_id else c.work_package_id end
        as work_package_id,
      c.mapped_due_on, rr.returned_on, e.kind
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
  due_origin text, due_days integer, proposed_on date, proposed_days integer, proposed_from date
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
    -- A frozen date a counting rule would now move, while the remark waits on us: the new date,
    -- proposed beside it, with what it counts from.
    case when p.proposed then r.due_on end,
    case when p.proposed then r.basis_days end,
    case when p.proposed then r.basis_from end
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
  ) s on true
  cross join lateral (
    select own.origin in ('exported', 'confirmed', 'accepted') and own.due_on is not null
      and r.source in ('delay', 'calibrated') and r.due_on is not null
      and r.due_on <> own.due_on
      and coalesce(s.status::text, 'open') in ('open', 'reopened') as proposed
  ) p;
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
  -- The conditions of the proposal shown by remark_follow_up.
  if v_own.id is null or v_own.due_on is null
     or v_own.origin not in ('exported', 'confirmed', 'accepted')
     or v_rule.source not in ('delay', 'calibrated')
     or coalesce((select x.status::text from public.remark_status x
         where x.comment_id = p_comment_id order by x.seq desc limit 1), 'open')
       not in ('open', 'reopened')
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
