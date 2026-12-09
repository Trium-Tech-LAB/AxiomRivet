-- Audit lot 3 (C3). The fire safety mask hid the state and the values of a result that finds no
-- gap, but it left its assurance level beside "not shown", and what it hid stayed readable in
-- the stored rows: the result table itself, the view of the latest results, and the content a
-- revision froze at submission. An account of ours now reads of a result only what is displayed:
--
--   * the assurance level is masked with the state;
--   * the columns of `check_result` that hold a state or a value are no longer granted: they are
--     served by `shown_result`, masked, within the caller's work packages;
--   * the frozen content of a revision is served the same way by `revision_checks`.
--
-- The functions the server runs under its own role, the audit trail and the exports of the audit
-- chain are unchanged.

-- 1. Whose results ---------------------------------------------------------------------------------
-- Whether the caller reads a check, as the policies of `rule_check`, of its requirement and of
-- its deliverable say together: every check for a full account of ours, those of its work
-- packages for a limited one, none for an external party.
create function public.reads_check(p_check_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select public.owns_project(k.project_id) or case public.access_level(k.project_id)
        when 'full' then true
        when 'limited' then public.in_scope(r.project_id, r.work_package_id)
          and (d.id is null or public.in_scope(d.project_id, d.work_package_id))
        else false
      end
    from public.rule_check k
    join public.requirement r on r.id = k.requirement_id
    left join public.deliverable d on d.id = k.deliverable_id
    where k.id = p_check_id), false);
$$;

-- 2. A result as displayed --------------------------------------------------------------------------
-- Everything of a result that depends on its state, as displayed: nothing for a caller who does
-- not read its check, and, for a fire safety result that finds no gap under a rule nobody
-- validated, the state "not shown" alone. The last three columns are those of the computed
-- result a check set aside as not applicable rests on.
create function public.shown_result(p_result_id uuid)
returns table (displayed_state text, assurance public.assurance_level, reason text,
  snapshot jsonb, value_num text, value_den text, value_decimal text, unit text,
  certificate jsonb, engine_output jsonb, proof jsonb, displayed_computed_state text,
  computed_indicative boolean, computed_assurance public.assurance_level)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select d.displayed_state,
    case when m.masked then null else r.assurance end,
    case when m.masked then null else r.reason end,
    case when m.masked then null else r.snapshot end,
    case when m.masked then null else r.value_num end,
    case when m.masked then null else r.value_den end,
    case when m.masked then null else r.value_decimal end,
    case when m.masked then null else r.unit end,
    case when m.masked then null else r.certificate end,
    case when m.masked then null else r.engine_output end,
    case when m.masked then null else r.proof end,
    k.displayed_state, k.indicative,
    case when k.displayed_state = 'not_shown_fire_safety' then null else k.assurance end
  from public.check_result r
  -- `offset 0`: computed once for the row, not once for each column that reads it.
  cross join lateral (
    select public.displayed_result_state(r.check_id, r.state::text, r.rule, r.rule_version,
      r.requirement_version_id) as displayed_state
    offset 0
  ) d
  cross join lateral (select d.displayed_state = 'not_shown_fire_safety' as masked) m
  left join lateral (
    select public.displayed_result_state(x.check_id, x.state::text, x.rule, x.rule_version,
        x.requirement_version_id) as displayed_state,
      x.rule_version is not null and public.subject_status('rule', x.rule::text, x.rule_version)
        <> 'validated' as indicative,
      x.assurance
    from public.check_result x
    where r.state = 'not_applicable' and x.check_id = r.check_id and x.seq < r.seq
      and x.state <> 'not_applicable'
    order by x.seq desc limit 1
  ) k on true
  where r.id = p_result_id and public.reads_check(r.check_id);
$$;

-- The same columns as before, in the same order; the rows are still those the policies of
-- `check_result` give the caller.
create or replace view public.displayed_check_result with (security_invoker = true) as
select r.id, r.seq, r.project_id, r.check_id, s.assurance, r.requirement_version_id, r.input_ids,
  r.snapshot_digest, r.rule, r.rule_version, r.actor_id, r.created_at,
  s.reason, s.snapshot, s.value_num, s.value_den, s.value_decimal, s.unit, s.certificate,
  s.engine_output, s.proof,
  case when r.rule_version is not null
    then public.subject_status('rule', r.rule::text, r.rule_version) end as validation_status,
  r.rule_version is not null
    and public.subject_status('rule', r.rule::text, r.rule_version) <> 'validated' as indicative,
  s.displayed_state,
  s.displayed_computed_state,
  s.computed_indicative,
  not exists (
    select 1 from public.check_result y where y.check_id = r.check_id and y.seq > r.seq
  ) as is_current
from public.check_result r
left join lateral public.shown_result(r.id) s on true;

-- The view of the latest stored rows served them whole, and nothing of the application read it.
drop view public.current_check_result;

-- 3. The functions that ran with the caller's rights ------------------------------------------------
-- They read the stored state through the caller's grant on the table. They now read the columns
-- that stay granted, and the rest as displayed.
create or replace function public.result_stale(p_result_id uuid, p_as_of timestamptz default now())
returns boolean
language sql stable set search_path = '' as $$
  select exists (
      select 1 from public.check_revalidation x
      where x.result_id = p_result_id and x.created_at <= p_as_of)
    or coalesce((
      select r.requirement_version_id is distinct from public.requirement_version_applicable(
          c.requirement_id, (p_as_of at time zone 'utc')::date, p_as_of)
      from public.check_result r
      join public.rule_check c on c.id = r.check_id
      where r.id = p_result_id and r.requirement_version_id is not null), false)
    or coalesce((
      select public.rule_superseded(r.rule, r.rule_version, p_as_of)
        -- As it stands now, whatever the date asked: a mark carries no retroactive reading. A
        -- computed result carries the version of its rule; a decision of a person does not.
        or (r.rule_version is not null
          and public.result_outside_fire_safety(r.check_id, r.rule, r.requirement_version_id))
      from public.check_result r where r.id = p_result_id), false);
$$;

create or replace function public.checks_as_of(p_project_id uuid, p_as_of timestamptz default now())
returns table (check_id uuid, deliverable_id uuid, object_label text, rule public.check_rule,
  result_id uuid, state text, assurance public.assurance_level, value_num text, value_den text,
  value_decimal text, unit text, requirement_version_id uuid, result_at timestamptz,
  revalidation_reason text, rule_version integer, indicative boolean)
language sql stable set search_path = '' as $$
  select c.id, c.deliverable_id, c.object_label, c.rule, r.id,
    case when v.id is not null or t.stale then 'to_revalidate' else s.displayed_state end,
    s.assurance, s.value_num, s.value_den, s.value_decimal, s.unit,
    r.requirement_version_id, r.created_at,
    coalesce(v.reason, case
      when not t.stale then null
      when public.rule_superseded(r.rule, r.rule_version, p_as_of)
        then 'the rule was revised since this result'
      when public.result_outside_fire_safety(c.id, r.rule, r.requirement_version_id)
        then 'the requirement is a fire safety one since this result'
      else 'requirement version in force changed' end),
    r.rule_version,
    r.rule_version is not null
      and public.subject_status('rule', r.rule::text, r.rule_version) <> 'validated'
  from public.rule_check c
  left join lateral (
    select x.id, x.rule, x.rule_version, x.requirement_version_id, x.created_at
    from public.check_result x
    where x.check_id = c.id and x.created_at <= p_as_of order by x.seq desc limit 1
  ) r on true
  left join lateral (
    select y.* from public.check_revalidation y
    where y.check_id = c.id and y.result_id = r.id and y.created_at <= p_as_of
    order by y.seq desc limit 1
  ) v on true
  cross join lateral (
    -- `offset 0`: once for the row, not once for each column that reads it.
    select r.id is not null and public.result_stale(r.id, p_as_of) as stale offset 0
  ) t
  left join lateral public.shown_result(r.id) s on true
  where c.project_id = p_project_id and c.created_at <= p_as_of and c.deliverable_id is not null
  order by c.created_at, c.id;
$$;

-- 4. The content of a revision ----------------------------------------------------------------------
-- Whether the caller reads a revision, as its policy says: a full account of ours, or a limited
-- one within the work package of its deliverable.
create function public.reads_revision(p_revision_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select public.owns_project(r.project_id) or case public.access_level(r.project_id)
        when 'full' then true
        when 'limited' then public.in_scope(d.project_id, d.work_package_id)
        else false
      end
    from public.revision r join public.deliverable d on d.id = r.deliverable_id
    where r.id = p_revision_id), false);
$$;

/**
 * The checks a revision froze at submission, each with its result as displayed today: the
 * revisions of a project the caller reads. The stored content keeps the state it froze; nothing
 * of it is served outside this function.
 */
create function public.revision_checks(p_project_id uuid)
returns table (revision_id uuid, ordinal integer, check_id uuid, object text, result_id uuid,
  state text, assurance public.assurance_level, computed_state text,
  computed_assurance public.assurance_level, indicative boolean, computed_indicative boolean)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select r.id, c.ordinal::integer, (c.item ->> 'check_id')::uuid, c.item ->> 'object', x.id,
    s.displayed_state, s.assurance, s.displayed_computed_state, s.computed_assurance,
    coalesce(x.rule_version is not null
      and public.subject_status('rule', x.rule::text, x.rule_version) <> 'validated', false),
    coalesce(s.computed_indicative, false)
  from public.revision r
  cross join lateral jsonb_array_elements(r.content) with ordinality c (item, ordinal)
  left join public.check_result x on x.id = (c.item ->> 'result_id')::uuid
  left join lateral public.shown_result(x.id) s on true
  where r.project_id = p_project_id and public.reads_revision(r.id)
  order by r.seq, c.ordinal;
$$;

-- The revisions that froze a check of a requirement, for its change impact.
create function public.revisions_of_requirement(p_requirement_id uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select r.id from public.revision r
  where public.reads_revision(r.id) and exists (
    select 1 from jsonb_array_elements(r.content) e
    join public.rule_check c on c.id = (e ->> 'check_id')::uuid
    where c.requirement_id = p_requirement_id);
$$;

create or replace function public.change_impact(p_requirement_id uuid)
returns table (kind text, id uuid, label text, detail text)
language sql stable set search_path = '' as $$
  select 'check', c.id, c.object_label, c.rule::text
  from public.rule_check c where c.requirement_id = p_requirement_id
  union all
  select distinct 'document', d.id, d.file_name, d.type::text
  from public.document d
  where d.id in (
    select f.document_id from public.requirement_version v
    join public.fragment f on f.id = v.fragment_id where v.requirement_id = p_requirement_id
    union
    select coalesce(i.document_id, f.document_id) from public.check_input i
    join public.rule_check c on c.id = i.check_id
    left join public.fragment f on f.id = i.fragment_id
    where c.requirement_id = p_requirement_id
  )
  union all
  select distinct 'decision', r.id, r.label, s.stage::text
  from public.revision r
  join public.revision_stage s on s.revision_id = r.id
  where r.id in (select public.revisions_of_requirement(p_requirement_id));
$$;

-- What blocks the approval of a revision reads its frozen content: it runs with the rights of
-- its owner and answers only for a revision the caller reads.
create or replace function public.blocking_results(p_revision_id uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select (c ->> 'result_id')::uuid
  from public.revision r
  cross join lateral jsonb_array_elements(r.content) c
  left join public.check_result x on x.id = (c ->> 'result_id')::uuid
  left join lateral (
    select y.rule, y.rule_version, y.requirement_version_id from public.check_result y
    where y.check_id = x.check_id and y.seq < x.seq and y.state <> 'not_applicable'
    order by y.seq desc limit 1
  ) k on true
  where r.id = p_revision_id and public.reads_revision(r.id)
    and (
      c ->> 'result_id' is null
      or public.displayed_result_state(x.check_id, c ->> 'state', x.rule, x.rule_version,
          x.requirement_version_id)
        not in ('satisfied', 'not_applicable')
      or ((c ->> 'state') = 'not_applicable' and (
        (c ->> 'computed_state') <> 'satisfied'
        or public.no_gap_hidden(coalesce(k.rule, x.rule), k.rule_version)
        or public.result_outside_fire_safety(x.check_id, coalesce(k.rule, x.rule),
          k.requirement_version_id)
      ))
      -- Computed by a version of the rule that has since been revised, or set aside as not
      -- applicable on top of such a result.
      or public.rule_superseded(x.rule, x.rule_version)
      or ((c ->> 'state') = 'not_applicable' and public.rule_superseded(k.rule, k.rule_version))
    )
    and not exists (
      select 1 from public.derogation d
      where d.revision_id = r.id and d.result_id = (c ->> 'result_id')::uuid
    );
$$;

-- 5. The assurance level beside a masked state -------------------------------------------------------
-- The inventory of a note and the dashboard showed it too: one expression changes in each.
do $$
declare
  v_state constant text := 'public.displayed_result_state(r.check_id, r.state::text, r.rule, '
    || 'r.rule_version, r.requirement_version_id)';
  v_masked constant text := 'case when ' || v_state
    || ' = ''not_shown_fire_safety'' then null else r.assurance end';
  v_definition text;
  v_old text;
begin
  v_definition := pg_get_functiondef('public.note_items(uuid)'::regprocedure);
  v_old := v_state || ', r.assurance,';
  if position(v_old in v_definition) = 0 then
    raise exception 'note_items no longer holds the expression this migration replaces';
  end if;
  execute replace(v_definition, v_old, v_state || ', ' || v_masked || ',');

  v_definition := pg_get_functiondef('public.dashboard_counts(uuid)'::regprocedure);
  v_old := v_state || ' end as state,' || E'\n' || '      r.assurance';
  if position(v_old in v_definition) = 0 then
    raise exception 'dashboard_counts no longer holds the expression this migration replaces';
  end if;
  execute replace(v_definition, v_old,
    v_state || ' end as state,' || E'\n' || '      ' || v_masked || ' as assurance');
end;
$$;

-- 6. The grants ------------------------------------------------------------------------------------
-- Of a result, an account reads the columns that say which check, which rule and when; of a
-- revision, everything but the content it froze.
revoke select on public.check_result from authenticated;
grant select (id, seq, project_id, check_id, requirement_version_id, input_ids, snapshot_digest,
  rule, rule_version, actor_id, created_at) on public.check_result to authenticated;
revoke select on public.revision from authenticated;
grant select (id, seq, project_id, deliverable_id, label, content_digest, submitted_by,
  created_at) on public.revision to authenticated;

revoke execute on function public.reads_check, public.shown_result, public.reads_revision,
  public.revision_checks, public.revisions_of_requirement from public, anon, authenticated;
grant execute on function public.reads_check, public.shown_result, public.reads_revision,
  public.revision_checks, public.revisions_of_requirement to authenticated;
revoke execute on function public.blocking_results from public, anon;
-- The view and the functions above no longer call it with the caller's rights.
revoke execute on function public.displayed_result_state from authenticated;
