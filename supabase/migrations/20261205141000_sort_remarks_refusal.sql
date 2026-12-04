-- R10 review, note on sort_remarks: an unknown remark and a remark of a project the caller holds no
-- role on were refused with two different messages, which told whether an identifier exists. Both
-- now get the refusal of require_role, the same for every caller without the role.
/** A person sorts one remark or a selection of remarks of one project. */
create or replace function public.sort_remarks(p_comment_ids uuid[], p_action public.remark_action)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_projects uuid[];
  v_count integer;
begin
  select array_agg(distinct c.project_id) into v_projects
  from public.comment c where c.id = any (p_comment_ids);
  if coalesce(cardinality(v_projects), 0) <> 1
     or (select count(*) from public.comment c where c.id = any (p_comment_ids))
        <> cardinality(array(select distinct unnest(p_comment_ids))) then
    v_projects := null;
  end if;
  -- Remarks of one project, on which the caller holds a role: one refusal otherwise.
  perform public.require_role(v_projects[1],
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  insert into public.remark_sort (project_id, comment_id, action, origin, author_id)
  select v_projects[1], c.id, p_action, 'human', auth.uid()
  from public.comment c where c.id = any (p_comment_ids);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
