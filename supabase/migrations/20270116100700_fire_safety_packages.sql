-- Review of 1.5 (2026-12-08). A sprinkler or low-current work package is fire safety as a whole:
-- a sprinkler rule and a fire detection rule are fire safety rules (CLAUDE.md), and the values of
-- such a package that no rule of its own reads (a design density, a design area, a duration, a
-- hazard class, a loop length) were checked with the generic rules, whose results showed
-- `satisfied` unmasked. There, as in a smoke control package, every check runs a fire safety rule:
-- the generic rules run under fire safety subjects of their own (same engine rule, same inputs,
-- same Lean template), and any other rule is refused (AR041). Until a fire safety validator
-- validates them, their results show only possible gaps.

-- Each alias carries the version of the engine rule it runs (threshold 2, pipe velocity 3, the
-- kinds of R20 1): the engine returns that version with the result.
insert into public.validation_subject (kind, key, version, fire_safety, enabled, rule) values
  ('rule', 'fire_safety_threshold', 2, true, true, 'fire_safety_threshold'),
  ('rule', 'fire_safety_ratio_min', 1, true, true, 'fire_safety_ratio_min'),
  ('rule', 'fire_safety_ratio_max', 1, true, true, 'fire_safety_ratio_max'),
  ('rule', 'fire_safety_sum_balance', 1, true, true, 'fire_safety_sum_balance'),
  ('rule', 'fire_safety_class_match', 1, true, true, 'fire_safety_class_match'),
  ('rule', 'fire_safety_pipe_velocity', 3, true, true, 'fire_safety_pipe_velocity');
-- Every version of them stays a fire safety subject.
alter table public.validation_subject add constraint validation_subject_fire_safety_alias
  check (rule is null or rule::text not like 'fire\_safety\_%' or fire_safety);

create or replace function public.engine_rule(p_rule public.check_rule) returns text
language sql immutable set search_path = '' as $$
  select case p_rule
    when 'smoke_threshold' then 'threshold'
    when 'smoke_ratio_min' then 'ratio_min'
    when 'smoke_ratio_max' then 'ratio_max'
    when 'smoke_opening_velocity' then 'duct_air_velocity_max'
    when 'smoke_class_match' then 'classification_match'
    when 'emergency_illuminance' then 'threshold'
    when 'fire_safety_threshold' then 'threshold'
    when 'fire_safety_ratio_min' then 'ratio_min'
    when 'fire_safety_ratio_max' then 'ratio_max'
    when 'fire_safety_sum_balance' then 'sum_balance'
    when 'fire_safety_class_match' then 'classification_match'
    when 'fire_safety_pipe_velocity' then 'pipe_water_velocity_max'
    else p_rule::text
  end;
$$;

create or replace function public.is_fire_safety_rule(p_rule public.check_rule) returns boolean
language sql immutable set search_path = '' as $$
  select p_rule in ('emergency_illuminance', 'power_budget', 'battery_autonomy', 'loop_capacity',
      'sprinkler_design_flow', 'head_discharge', 'sprinkler_pressure_vs_path',
      'hazen_williams_consistency', 'water_supply_vs_demand', 'tank_volume',
      'fire_safety_threshold', 'fire_safety_ratio_min', 'fire_safety_ratio_max',
      'fire_safety_sum_balance', 'fire_safety_class_match', 'fire_safety_pipe_velocity')
    or public.is_smoke_rule(p_rule);
$$;

-- A work package whose every check is fire safety beside smoke control: sprinkler and low current.
create function public.is_fire_safety_package(p_work_package_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.work_package w
    where w.id = p_work_package_id and w.trade in ('sprinkler', 'low_current')
  );
$$;

-- The fire safety alias of a generic rule, or null.
create function public.fire_safety_alias(p_rule public.check_rule) returns public.check_rule
language sql immutable set search_path = '' as $$
  select case p_rule
    when 'threshold' then 'fire_safety_threshold'
    when 'ratio_min' then 'fire_safety_ratio_min'
    when 'ratio_max' then 'fire_safety_ratio_max'
    when 'sum_balance' then 'fire_safety_sum_balance'
    when 'classification_match' then 'fire_safety_class_match'
    when 'pipe_water_velocity_max' then 'fire_safety_pipe_velocity'
  end::public.check_rule;
$$;

-- Whether a check (its deliverable or its requirement) belongs to such a package.
create function public.check_in_fire_safety_package(p_deliverable_id uuid, p_requirement_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_fire_safety_package((select d.work_package_id from public.deliverable d
                                        where d.id = p_deliverable_id))
    or public.is_fire_safety_package((select r.work_package_id from public.requirement r
                                      where r.id = p_requirement_id));
$$;

-- At set-up: a generic rule becomes its fire safety alias, any other rule that is not a fire
-- safety one is refused. The rows that decide are locked against a concurrent move, as the
-- smoke control guard does.
create function public.rule_check_fire_safety_package_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_alias public.check_rule;
begin
  if public.is_fire_safety_rule(new.rule) then
    return new;
  end if;
  perform 1 from public.deliverable d where d.id = new.deliverable_id for share;
  perform 1 from public.requirement r where r.id = new.requirement_id for share;
  if not public.check_in_fire_safety_package(new.deliverable_id, new.requirement_id) then
    return new;
  end if;
  v_alias := public.fire_safety_alias(new.rule);
  if v_alias is null then
    raise exception 'a check of a sprinkler or low-current work package uses a fire safety rule'
      using errcode = 'AR041';
  end if;
  new.rule := v_alias;
  return new;
end;
$$;
create trigger rule_check_fire_safety_package_guard before insert on public.rule_check
for each row execute function public.rule_check_fire_safety_package_guard();

-- At each result: a check set up before its deliverable or requirement moved into such a package
-- records its result under the alias (same engine rule and version), or is refused.
create function public.check_result_fire_safety_package_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_check public.rule_check;
  v_alias public.check_rule;
begin
  if new.state not in ('satisfied', 'violated', 'not_verifiable')
     or public.is_fire_safety_rule(new.rule) then
    return new;
  end if;
  select c.* into v_check from public.rule_check c where c.id = new.check_id;
  if not public.check_in_fire_safety_package(v_check.deliverable_id, v_check.requirement_id) then
    return new;
  end if;
  v_alias := public.fire_safety_alias(new.rule);
  if v_alias is null then
    raise exception 'a check of a sprinkler or low-current work package uses a fire safety rule'
      using errcode = 'AR041';
  end if;
  new.rule := v_alias;
  return new;
end;
$$;
create trigger check_result_fire_safety_package_guard before insert on public.check_result
for each row execute function public.check_result_fire_safety_package_guard();

revoke execute on function public.is_fire_safety_package, public.fire_safety_alias,
  public.check_in_fire_safety_package, public.rule_check_fire_safety_package_guard,
  public.check_result_fire_safety_package_guard from public, anon, authenticated;
