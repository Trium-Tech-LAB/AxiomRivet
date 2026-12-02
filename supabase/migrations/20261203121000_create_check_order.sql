-- An unvalidated requirement is refused with AR001 before the rule is matched against it.
create or replace function public.create_check(
  p_deliverable_id uuid, p_requirement_id uuid, p_rule public.check_rule, p_object_label text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_version uuid;
  v_id uuid;
begin
  select d.project_id into v_project_id from public.deliverable d where d.id = p_deliverable_id;
  if v_project_id is null or not public.owns_project(v_project_id) then
    raise exception 'deliverable % not found', p_deliverable_id
      using errcode = 'insufficient_privilege';
  end if;
  v_version := public.validated_requirement_version(p_requirement_id);
  if v_version is null then
    raise exception 'requirement % is not validated', p_requirement_id using errcode = 'AR001';
  end if;
  if not public.rule_applies(p_rule, v_version) then
    raise exception 'rule % does not apply to the validated version of requirement %',
      p_rule, p_requirement_id using errcode = 'check_violation';
  end if;
  insert into public.rule_check (project_id, requirement_id, rule, object_label, deliverable_id,
    created_by)
  values (v_project_id, p_requirement_id, p_rule, p_object_label, p_deliverable_id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
