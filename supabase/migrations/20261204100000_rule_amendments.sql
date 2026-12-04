-- Step 31 (R3): rule amendments from the practitioner's answers. A quantified requirement version
-- carries a tolerance, a sound level dimension exists, the duct rule takes a minimum velocity, and
-- values as written may group their integer digits by three.

-- Sound level in dB(A): one unit, never converted, usable by the threshold rule only (the duct
-- and pipe rules bind a velocity, see rule_applies below). The new value is not used in this
-- migration: Postgres refuses a new enum value in the transaction that adds it.
alter type public.quantity_kind add value 'sound_level';

-- A value as written (engine/src/lib.rs, src/lib/requirements/values.ts): at most 12 integer
-- digits, ungrouped or grouped by three with a space, a no-break space (U+00A0) or a narrow
-- no-break space (U+202F), then an optional decimal comma or point and at most 12 digits.
create function public.is_written_value(p_text text) returns boolean
language sql immutable set search_path = '' as $$
  select p_text ~ '^([0-9]{1,12}|[0-9]{1,3}(( | | )[0-9]{3}){1,3})([.,][0-9]{1,12})?$';
$$;

alter table public.requirement_version drop constraint requirement_version_threshold_check;
alter table public.requirement_version
  add constraint requirement_version_threshold_check check (public.is_written_value(threshold));
alter table public.check_input drop constraint check_input_value_check;
alter table public.check_input
  add constraint check_input_value_check check (public.is_written_value(value));

-- The tolerance, as written, in the threshold's unit: entered by the person who validates the
-- requirement, never proposed by the model. Part of the version: a change of tolerance is a new
-- validated version, which flags the checks that used the old one (step 25). Null on a quantified
-- version means zero: the versions validated before this step have none, and rows are never
-- updated, so they are not backfilled.
alter table public.requirement_version
  add column tolerance text check (public.is_written_value(tolerance)),
  add constraint requirement_version_tolerance_quantified
    check (tolerance is null or threshold is not null),
  add constraint requirement_version_tolerance_human check (tolerance is null or origin = 'human');

-- The views select v.*: recreate them so that they expose the new column.
create or replace view public.current_requirement with (security_invoker = true) as
select distinct on (v.requirement_id) v.*
from public.requirement_version v
order by v.requirement_id, v.seq desc;

create or replace view public.requirement_decision with (security_invoker = true) as
select distinct on (v.requirement_id) v.*
from public.requirement_version v
where v.status <> 'proposed'
order by v.requirement_id, v.seq desc;

-- The decision gains the tolerance: zero by default on a quantified version, none otherwise.
drop function public.decide_requirement(
  uuid, public.requirement_status, text, text, public.quantity_kind, public.comparator, text, text,
  uuid
);
create function public.decide_requirement(
  p_revises_id uuid,
  p_status public.requirement_status,
  p_text text,
  p_passage text,
  p_quantity_kind public.quantity_kind default null,
  p_comparator public.comparator default null,
  p_threshold text default null,
  p_unit text default null,
  p_fragment_id uuid default null,
  p_tolerance text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_revised public.requirement_version;
  v_current uuid;
  v_version integer;
  v_tolerance text;
  v_id uuid;
begin
  select * into v_revised from public.requirement_version v where v.id = p_revises_id;
  if v_revised.id is null or not public.has_role(v_revised.project_id, array['change_manager','approver','compliance_officer']::public.project_role[]) then
    raise exception 'requirement version % not found', p_revises_id
      using errcode = 'insufficient_privilege';
  end if;
  if p_status = 'proposed' then
    raise exception 'a decision validates or rejects' using errcode = 'invalid_parameter_value';
  end if;
  if p_tolerance is not null and p_threshold is null then
    raise exception 'a tolerance needs a threshold' using errcode = 'check_violation';
  end if;
  v_tolerance := case when p_threshold is not null then coalesce(p_tolerance, '0') end;
  -- Serialises decisions on one requirement so that version numbers stay unique.
  perform 1 from public.requirement r where r.id = v_revised.requirement_id for update;
  select v.id into v_current from public.requirement_version v
  where v.requirement_id = v_revised.requirement_id order by v.seq desc limit 1;
  if v_current <> p_revises_id then
    raise exception 'requirement version % is no longer the current one', p_revises_id
      using errcode = 'AR003';
  end if;
  if p_status = 'validated' and v_revised.status = 'validated'
     and v_revised.text = p_text and v_revised.passage = p_passage
     and v_revised.fragment_id = coalesce(p_fragment_id, v_revised.fragment_id)
     and v_revised.quantity_kind is not distinct from p_quantity_kind
     and v_revised.comparator is not distinct from p_comparator
     and v_revised.threshold is not distinct from p_threshold
     and v_revised.unit is not distinct from p_unit
     and (case when v_revised.threshold is not null then coalesce(v_revised.tolerance, '0') end)
       is not distinct from v_tolerance then
    return v_revised.id;
  end if;
  if p_status = 'validated' then
    select coalesce(max(v.version), 0) + 1 into v_version
    from public.requirement_version v where v.requirement_id = v_revised.requirement_id;
  end if;
  insert into public.requirement_version (
    project_id, requirement_id, fragment_id, revises_id, status, version, text, passage,
    quantity_kind, comparator, threshold, unit, tolerance, origin, author_id
  ) values (
    v_revised.project_id, v_revised.requirement_id,
    coalesce(p_fragment_id, v_revised.fragment_id), p_revises_id, p_status, v_version, p_text,
    p_passage, p_quantity_kind, p_comparator, p_threshold, p_unit, v_tolerance, 'human',
    auth.uid()
  ) returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.decide_requirement from public, anon;
grant execute on function public.decide_requirement to authenticated;

-- The duct rule binds a maximum or a minimum velocity; the pipe rule a maximum only; the
-- threshold rule any quantified requirement.
create or replace function public.rule_applies(p_rule public.check_rule, p_version uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.requirement_version v
    where v.id = p_version and v.quantity_kind is not null and (
      p_rule = 'threshold'
      or (p_rule = 'duct_air_velocity_max' and v.quantity_kind = 'velocity')
      or (v.quantity_kind = 'velocity' and v.comparator in ('le', 'lt'))
    )
  );
$$;

-- The frozen inputs of a run now carry the tolerance. It is added only when the version has one,
-- so the snapshot of a version validated before this step, and the digest of the results computed
-- on it, stay as they were.
create or replace function public.check_snapshot(p_check_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_check public.rule_check;
  v_version public.requirement_version;
  v_inputs jsonb := '[]';
  v_name text;
  v_input public.check_input;
begin
  select * into v_check from public.rule_check c where c.id = p_check_id;
  if v_check.id is null then
    raise exception 'check % not found', p_check_id using errcode = 'foreign_key_violation';
  end if;
  select * into v_version from public.requirement_version v
  where v.id = public.validated_requirement_version(v_check.requirement_id);
  if v_version.id is null then
    raise exception 'requirement of check % is not validated', p_check_id using errcode = 'AR001';
  end if;
  foreach v_name in array public.rule_inputs(v_check.rule) loop
    select * into v_input from public.check_input i
    where i.check_id = p_check_id and i.name = v_name order by i.seq desc limit 1;
    if v_input.id is null or v_input.status <> 'validated' then
      raise exception 'input % of check % is not validated', v_name, p_check_id
        using errcode = 'AR001';
    end if;
    v_inputs := v_inputs || jsonb_build_object(
      'id', v_input.id, 'name', v_input.name, 'value', v_input.value, 'unit', v_input.unit,
      'source', v_input.source
    );
  end loop;
  return jsonb_build_object(
    'check_id', v_check.id,
    'rule', v_check.rule,
    'object', v_check.object_label,
    'requirement', jsonb_build_object(
      'requirement_id', v_version.requirement_id, 'version_id', v_version.id,
      'version', v_version.version, 'comparator', v_version.comparator,
      'threshold', v_version.threshold, 'unit', v_version.unit,
      'quantity_kind', v_version.quantity_kind
    ) || case when v_version.tolerance is not null
      then jsonb_build_object('tolerance', v_version.tolerance) else '{}'::jsonb end,
    'inputs', v_inputs
  );
end;
$$;
