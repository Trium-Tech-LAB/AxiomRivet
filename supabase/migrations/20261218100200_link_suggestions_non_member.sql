-- R22a, fix forward (review): access_level returns null for an account outside the project, and
-- `null not in (...)` let the check pass, leaving the refusal to require_role alone. The function
-- is recreated with the null read as "no access"; nothing else changes.
create or replace function public.reject_link_suggestion(
  p_from_entry_id uuid,
  p_to_entry_id uuid,
  p_evidence text[]
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('register_entry', p_from_entry_id);
  perform public.require_scope_of('register_entry', p_to_entry_id);
  select e.project_id into v_project from public.register_entry e where e.id = p_from_entry_id;
  if auth.uid() is null
    or coalesce(public.access_level(v_project), '') not in ('full', 'limited') then
    raise exception 'only a person of the internal party decides on suggestions'
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_role(v_project,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  if p_from_entry_id = p_to_entry_id or not exists (
    select 1 from public.register_entry e where e.id = p_to_entry_id and e.project_id = v_project
  ) or coalesce(cardinality(p_evidence), 0) not between 1 and 50 or exists (
    select 1 from unnest(p_evidence) k
    where k is null or k !~ '^(reference|value|tag):\S' or char_length(k) > 600
      or k ~ '[[:cntrl:]]'
  ) then
    raise exception 'a rejection joins two entries of one project, with the evidence shown'
      using errcode = 'invalid_parameter_value';
  end if;
  insert into public.link_suggestion_rejection (project_id, from_entry_id, to_entry_id, evidence,
    author_id)
  values (v_project, p_from_entry_id, p_to_entry_id,
    (select array_agg(distinct k order by k) from unnest(p_evidence) k), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.reject_link_suggestion from public, anon, authenticated;
grant execute on function public.reject_link_suggestion to authenticated;
