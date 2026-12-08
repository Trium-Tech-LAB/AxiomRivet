-- Audit of 1.7, first lot: results that could mislead.
--
-- 1. Voltage drop, version 2 (docs/RULES-CFO.md). Version 1 read a free phase factor and one
--    voltage of unstated nature: a factor of 1 with the voltage between phases understated the
--    drop by the square root of three. Version 2 reads exactly one reference voltage, named by
--    its nature (`phase_to_neutral_voltage` or `line_voltage`), in volts mode too, a phase factor
--    of exactly 1 or 2, and applies the root of three itself. The `voltage` input of version 1 is
--    no longer read: a check set up before waits for its reference voltage.
-- 2. A result computed by an earlier version of its rule is to revalidate, derived at read as
--    for a requirement version no longer in force.
-- 3. A number of a calculation note that reads two ways ("1,200", "1.200") is validated only
--    with the value a person chose.
--
-- No value of any trade is written here. Not validated by any practitioner (R5a).

-- 1. The catalog gains the new version. The earlier version stays, as the results recorded under
--    it name it, and stops being the one the application runs: `enabled` is the one column a
--    migration rewrites, by itself. Version 2 of the pipe velocity had stayed enabled beside
--    version 3 (20261210100100): the same correction.
insert into public.validation_subject (kind, key, version, fire_safety, enabled, rule) values
  ('rule', 'voltage_drop', 2, false, true, 'voltage_drop');
alter table public.validation_subject disable trigger validation_subject_refuse_update;
update public.validation_subject set enabled = false
where (rule = 'voltage_drop' and version = 1) or (rule = 'pipe_water_velocity_max' and version = 2);
alter table public.validation_subject enable trigger validation_subject_refuse_update;

-- Optional single inputs: the voltage drop takes one of two reference voltages (the engine
-- refuses none and both).
create or replace function public.rule_optional_inputs(p_rule public.check_rule) returns text[]
language sql immutable set search_path = '' as $$
  select case public.engine_rule(p_rule)
    when 'fan_pressure_vs_network' then array['density']
    when 'sprinkler_pressure_vs_path' then array['density']
    when 'pump_pressure_vs_network' then array['density']
    when 'power_balance' then array['power_factor']
    when 'permissible_current_vs_device' then array['device_factor']
    when 'voltage_drop' then array['phase_to_neutral_voltage', 'line_voltage']
    when 'heat_loss_consistency' then array['air_flow', 'air_heat_capacity']
    else array[]::text[]
  end;
$$;

-- 2. Whether a later version of the rule was the one the application runs at T (`enabled`: a
--    catalog row that is not enabled supersedes nothing). A definer: the catalog is not read by an
--    external account, which must see the same state of its own checks as anyone else; the
--    function tells nothing but that a rule was revised.
create function public.rule_superseded(
  p_rule public.check_rule, p_version integer, p_as_of timestamptz default now()
) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_version is not null and exists (
    select 1 from public.validation_subject s
    where s.kind = 'rule' and s.rule = p_rule and s.version > p_version and s.enabled
      and s.created_at <= p_as_of
  );
$$;
revoke execute on function public.rule_superseded from public, anon;
grant execute on function public.rule_superseded to authenticated;

/**
 * A result is stale when a revalidation was recorded on it by T, when the requirement version it
 * used is no longer the one that applies at T (a change order whose effective date has since
 * arrived, or one withdrawn), or when its rule has since been revised: the result was computed
 * by a version of the rule that is no longer the one the engine runs. Derived at read, so no
 * event is needed when a date passes or a version is added.
 */
create or replace function public.result_stale(p_result_id uuid, p_as_of timestamptz default now())
returns boolean
language sql stable security invoker set search_path = '' as $$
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
      from public.check_result r where r.id = p_result_id), false);
$$;

-- The checks at T, with the reason a result is to revalidate: the recorded one, the revised
-- rule, or the requirement version.
create or replace function public.checks_as_of(
  p_project_id uuid, p_as_of timestamptz default now()
) returns table (
  check_id uuid, deliverable_id uuid, object_label text, rule public.check_rule, result_id uuid,
  state text, assurance public.assurance_level, value_num text, value_den text,
  value_decimal text, unit text, requirement_version_id uuid, result_at timestamptz,
  revalidation_reason text, rule_version integer, indicative boolean
)
language sql stable set search_path = '' as $$
  select c.id, c.deliverable_id, c.object_label, c.rule, r.id,
    case when v.id is not null or t.stale then 'to_revalidate' else d.displayed_state end,
    r.assurance,
    case when d.masked then null else r.value_num end,
    case when d.masked then null else r.value_den end,
    case when d.masked then null else r.value_decimal end,
    case when d.masked then null else r.unit end,
    r.requirement_version_id, r.created_at,
    coalesce(v.reason, case
      when not t.stale then null
      when public.rule_superseded(r.rule, r.rule_version, p_as_of)
        then 'the rule was revised since this result'
      else 'requirement version in force changed' end),
    r.rule_version,
    r.rule_version is not null
      and public.subject_status('rule', r.rule::text, r.rule_version) <> 'validated'
  from public.rule_check c
  left join lateral (
    select x.* from public.check_result x
    where x.check_id = c.id and x.created_at <= p_as_of order by x.seq desc limit 1
  ) r on true
  left join lateral (
    select y.* from public.check_revalidation y
    where y.check_id = c.id and y.result_id = r.id and y.created_at <= p_as_of
    order by y.seq desc limit 1
  ) v on true
  cross join lateral (
    select r.id is not null and public.result_stale(r.id, p_as_of) as stale
  ) t
  cross join lateral (
    select s.state as displayed_state, s.state = 'not_shown_fire_safety' as masked
    from (select public.displayed_check_state(r.state::text, r.rule, r.rule_version) as state) s
  ) d
  where c.project_id = p_project_id and c.created_at <= p_as_of and c.deliverable_id is not null
  order by c.created_at, c.id;
$$;

-- 3. An item whose number reads two ways (`anchor.ambiguous`, set by the reader) is validated
--    only with its value stated: AR112 otherwise. The decided version no longer carries the
--    mark.
create or replace function public.decide_note_item(
  p_revises_id uuid, p_status public.requirement_status, p_quantity text default null,
  p_value text default null, p_unit text default null, p_passage text default null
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
  if p_status = 'validated' and p_value is null
     and coalesce((v_row.anchor ->> 'ambiguous')::boolean, false) then
    raise exception 'the number of item % reads two ways: state its value', v_row.item_id
      using errcode = 'AR112';
  end if;
  insert into public.note_item (project_id, document_id, item_id, revises_id, status, quantity,
    value, unit, inputs, fragment_id, passage, anchor, origin, model, prompt_version, author_id)
  values (v_row.project_id, v_row.document_id, v_row.item_id, v_row.id, p_status,
    coalesce(btrim(p_quantity), v_row.quantity), coalesce(p_value, v_row.value),
    case when p_unit is null then v_row.unit else nullif(btrim(p_unit), '') end, v_row.inputs,
    v_row.fragment_id, coalesce(p_passage, v_row.passage),
    case when p_status = 'validated' then v_row.anchor - 'ambiguous' else v_row.anchor end,
    v_row.origin, v_row.model, v_row.prompt_version, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 4. The revision workflow takes no result of a revised rule (adversarial review of this lot).
--    The digest of a check's snapshot carries no rule version, so a result computed by an
--    earlier version still read as "computed on the current inputs": a deliverable could be
--    submitted, checked and approved on it while the checks screen said "to revalidate".
--    Submission now asks for a new run, and a revision that already holds such a result (it was
--    submitted before the rule changed) is blocked until a derogation is recorded on it.
create or replace function public.submit_revision(p_deliverable_id uuid, p_label text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_content jsonb;
  v_digest text;
  v_check jsonb;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('deliverable', p_deliverable_id);
  select d.project_id into v_project_id from public.deliverable d where d.id = p_deliverable_id;
  perform public.require_role(v_project_id, array['producer']::public.project_role[]);
  perform 1 from public.deliverable d where d.id = p_deliverable_id for update;
  v_content := public.deliverable_content(p_deliverable_id);
  if jsonb_array_length(v_content) = 0 then
    raise exception 'deliverable % has no check to submit', p_deliverable_id using errcode = 'AR005';
  end if;
  -- The automatic controls: every check has a result computed on its current inputs.
  for v_check in select value from jsonb_array_elements(v_content) loop
    if v_check ->> 'result_id' is null or (v_check ->> 'state') not in ('not_applicable')
       and (v_check ->> 'result_snapshot') is distinct from public.snapshot_digest(
         public.check_snapshot((v_check ->> 'check_id')::uuid)) then
      raise exception 'check % has no result on its current inputs: run it before submitting',
        v_check ->> 'check_id' using errcode = 'AR005';
    end if;
    -- And by the version of its rule the application runs now. A check set aside as not
    -- applicable carries no version of its own: the result it rests on does.
    if exists (
      select 1 from public.check_result x
      left join lateral (
        select y.rule, y.rule_version from public.check_result y
        where y.check_id = x.check_id and y.seq < x.seq and y.state <> 'not_applicable'
        order by y.seq desc limit 1
      ) k on true
      where x.id = (v_check ->> 'result_id')::uuid
        and (public.rule_superseded(x.rule, x.rule_version)
          or (x.state = 'not_applicable' and public.rule_superseded(k.rule, k.rule_version)))
    ) then
      raise exception
        'check % was computed by an earlier version of its rule: run it again before submitting',
        v_check ->> 'check_id' using errcode = 'AR005';
    end if;
  end loop;
  v_digest := public.snapshot_digest(v_content);
  insert into public.revision (project_id, deliverable_id, label, content, content_digest,
    submitted_by)
  values (v_project_id, p_deliverable_id, p_label, v_content, v_digest, auth.uid())
  returning id into v_id;
  insert into public.revision_transition (project_id, revision_id, action, stage, author_id,
    content_digest)
  values (v_project_id, v_id, 'submit', 'checking', auth.uid(), v_digest);
  return v_id;
end;
$$;

create or replace function public.blocking_results(p_revision_id uuid) returns setof uuid
language sql stable set search_path = '' as $$
  select (c ->> 'result_id')::uuid
  from public.revision r
  cross join lateral jsonb_array_elements(r.content) c
  left join public.check_result x on x.id = (c ->> 'result_id')::uuid
  left join lateral (
    select y.rule, y.rule_version from public.check_result y
    where y.check_id = x.check_id and y.seq < x.seq and y.state <> 'not_applicable'
    order by y.seq desc limit 1
  ) k on true
  where r.id = p_revision_id
    and (
      c ->> 'result_id' is null
      or public.displayed_check_state(c ->> 'state', x.rule, x.rule_version)
        not in ('satisfied', 'not_applicable')
      or ((c ->> 'state') = 'not_applicable' and (
        (c ->> 'computed_state') <> 'satisfied'
        or public.no_gap_hidden(coalesce(k.rule, x.rule), k.rule_version)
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
