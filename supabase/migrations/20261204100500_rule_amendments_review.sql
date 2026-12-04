-- Expert review of step 31 (R3).

-- 1. The separators of a grouped value are written as escapes, so that no editor can turn the
-- no-break spaces of the pattern into plain spaces.
create or replace function public.is_written_value(p_text text) returns boolean
language sql immutable set search_path = '' as $$
  select p_text ~ '^([0-9]{1,12}|[0-9]{1,3}(( | | )[0-9]{3}){1,3})([.,][0-9]{1,12})?$';
$$;

-- A value as written, as a number (separators dropped, decimal comma read as a point).
create function public.written_value_number(p_text text) returns numeric
language sql immutable set search_path = '' as $$
  select replace(regexp_replace(p_text, '[   ]', '', 'g'), ',', '.')::numeric;
$$;

-- 2. On a minimum, a tolerance at or above the threshold would bring the bound to zero, so that
-- any value meets it: a result with no content. Such a version is refused.
alter table public.requirement_version
  add constraint requirement_version_minimum_tolerance_check check (
    comparator is null or comparator not in ('ge', 'gt') or tolerance is null
    or public.written_value_number(tolerance) = 0
    or public.written_value_number(tolerance) < public.written_value_number(threshold)
  );

-- 3. Each rule names its own condition, so that a rule added later inherits none.
create or replace function public.rule_applies(p_rule public.check_rule, p_version uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.requirement_version v
    where v.id = p_version and v.quantity_kind is not null and (
      p_rule = 'threshold'
      or (p_rule = 'duct_air_velocity_max' and v.quantity_kind = 'velocity')
      or (p_rule = 'pipe_water_velocity_max' and v.quantity_kind = 'velocity'
          and v.comparator in ('le', 'lt'))
    )
  );
$$;
