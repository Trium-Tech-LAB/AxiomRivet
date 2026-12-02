-- Step 24, expert review: hardening of the workflow.

-- Finding 2: the content of a deliverable carries, under a not_applicable decision, the state of
-- the latest computed result, so that setting a check aside cannot hide a violated result.
create or replace function public.deliverable_content(p_deliverable_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'check_id', c.id,
    'rule', c.rule,
    'object', c.object_label,
    'requirement_version_id', public.validated_requirement_version(c.requirement_id),
    'input_ids', (
      select coalesce(jsonb_agg(i.id order by i.name), '[]') from public.current_check_input i
      where i.check_id = c.id
    ),
    'result_id', r.id,
    'state', r.state,
    'assurance', r.assurance,
    'result_snapshot', r.snapshot_digest,
    'computed_state', (
      select x.state from public.check_result x
      where x.check_id = c.id and x.state <> 'not_applicable' order by x.seq desc limit 1
    )
  ) order by c.created_at, c.id), '[]')
  from public.rule_check c
  left join lateral (
    select * from public.check_result x where x.check_id = c.id order by x.seq desc limit 1
  ) r on true
  where c.deliverable_id = p_deliverable_id;
$$;

create or replace function public.blocking_results(p_revision_id uuid) returns setof uuid
language sql stable security invoker set search_path = '' as $$
  select (c ->> 'result_id')::uuid
  from public.revision r, jsonb_array_elements(r.content) c
  where r.id = p_revision_id
    and (
      (c ->> 'state') not in ('satisfied', 'not_applicable')
      or ((c ->> 'state') = 'not_applicable' and (c ->> 'computed_state') <> 'satisfied')
      or c ->> 'result_id' is null
    )
    and not exists (
      select 1 from public.derogation d
      where d.revision_id = r.id and d.result_id = (c ->> 'result_id')::uuid
    );
$$;

-- Finding 1: the persons who produced a revision are everyone who wrote its content: the
-- submitter, the creators of its checks, the authors of its values (entry and validation), of
-- its results (including a not_applicable decision) and of its requirement versions.
create function public.revision_authors(p_revision_id uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  with content as (
    select r.submitted_by, c
    from public.revision r, jsonb_array_elements(r.content) c where r.id = p_revision_id
  )
  select submitted_by from content
  union select k.created_by from content join public.rule_check k on k.id = (c ->> 'check_id')::uuid
  union select i.author_id from content, jsonb_array_elements_text(c -> 'input_ids') v (id)
    join public.check_input i on i.id = v.id::uuid
  union select p.author_id from content, jsonb_array_elements_text(c -> 'input_ids') v (id)
    join public.check_input i on i.id = v.id::uuid
    join public.check_input p on p.id = i.revises_id
  union select x.actor_id from content join public.check_result x on x.id = (c ->> 'result_id')::uuid
  union select q.author_id from content
    join public.requirement_version q on q.id = (c ->> 'requirement_version_id')::uuid;
$$;
revoke execute on function public.revision_authors from public, anon, authenticated;

create or replace function public.check_revision(
  p_revision_id uuid, p_action text, p_reason text, p_content_digest text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_revision public.revision;
  v_stage public.workflow_stage;
begin
  select * into v_revision from public.revision r where r.id = p_revision_id;
  perform public.require_role(v_revision.project_id,
    array['checker', 'compliance_officer']::public.project_role[]);
  perform 1 from public.revision r where r.id = p_revision_id for update;
  select s.stage into v_stage from public.revision_stage s where s.revision_id = p_revision_id;
  if v_stage is distinct from 'checking' then
    raise exception 'revision % is not awaiting a check', p_revision_id using errcode = 'AR005';
  end if;
  if auth.uid() in (select public.revision_authors(p_revision_id)) then
    raise exception 'a person who produced this revision does not check it' using errcode = 'AR002';
  end if;
  perform public.require_fresh(v_revision, p_content_digest);
  if p_action not in ('validate', 'return') then
    raise exception 'a checker validates or returns' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.revision_transition (project_id, revision_id, action, stage, author_id,
    reason, content_digest)
  values (v_revision.project_id, p_revision_id, p_action,
    case p_action when 'validate' then 'approval'::public.workflow_stage else 'returned' end,
    auth.uid(), nullif(btrim(p_reason), ''), p_content_digest);
end;
$$;

create or replace function public.approve_revision(
  p_revision_id uuid, p_action text, p_reason text, p_content_digest text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_revision public.revision;
  v_stage public.workflow_stage;
  v_checker uuid;
begin
  select * into v_revision from public.revision r where r.id = p_revision_id;
  perform public.require_role(v_revision.project_id,
    array['approver', 'compliance_officer']::public.project_role[]);
  perform 1 from public.revision r where r.id = p_revision_id for update;
  select s.stage into v_stage from public.revision_stage s where s.revision_id = p_revision_id;
  if v_stage is distinct from 'approval' then
    raise exception 'revision % is not awaiting approval', p_revision_id using errcode = 'AR005';
  end if;
  select t.author_id into v_checker from public.revision_transition t
  where t.revision_id = p_revision_id and t.action = 'validate' order by t.seq desc limit 1;
  if auth.uid() = v_checker or auth.uid() in (select public.revision_authors(p_revision_id)) then
    raise exception 'producer, checker and approver of a revision are three persons'
      using errcode = 'AR002';
  end if;
  perform public.require_fresh(v_revision, p_content_digest);
  if p_action not in ('approve', 'return') then
    raise exception 'an approver approves or returns' using errcode = 'invalid_parameter_value';
  end if;
  if p_action = 'approve' and exists (select 1 from public.blocking_results(p_revision_id)) then
    raise exception 'revision % has a blocking result without derogation', p_revision_id
      using errcode = 'AR004';
  end if;
  insert into public.revision_transition (project_id, revision_id, action, stage, author_id,
    reason, content_digest)
  values (v_revision.project_id, p_revision_id, p_action,
    case p_action when 'approve' then 'approved'::public.workflow_stage else 'returned' end,
    auth.uid(), nullif(btrim(p_reason), ''), p_content_digest);
end;
$$;

-- Finding 8: a derogation is granted at the approval stage, under the revision lock, by someone
-- who neither produced nor checked the revision.
create or replace function public.grant_derogation(p_revision_id uuid, p_check_id uuid, p_reason text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_revision public.revision;
  v_stage public.workflow_stage;
  v_checker uuid;
  v_result uuid;
  v_id uuid;
begin
  select * into v_revision from public.revision r where r.id = p_revision_id;
  perform public.require_role(v_revision.project_id,
    array['approver', 'compliance_officer']::public.project_role[]);
  perform 1 from public.revision r where r.id = p_revision_id for update;
  select s.stage into v_stage from public.revision_stage s where s.revision_id = p_revision_id;
  if v_stage is distinct from 'approval' then
    raise exception 'revision % is not awaiting approval', p_revision_id using errcode = 'AR005';
  end if;
  select t.author_id into v_checker from public.revision_transition t
  where t.revision_id = p_revision_id and t.action = 'validate' order by t.seq desc limit 1;
  if auth.uid() = v_checker or auth.uid() in (select public.revision_authors(p_revision_id)) then
    raise exception 'a person who produced or checked this revision grants it no derogation'
      using errcode = 'AR002';
  end if;
  select (c ->> 'result_id')::uuid into v_result
  from jsonb_array_elements(v_revision.content) c where (c ->> 'check_id')::uuid = p_check_id;
  if v_result is null then
    raise exception 'check % has no result in revision %', p_check_id, p_revision_id
      using errcode = 'foreign_key_violation';
  end if;
  insert into public.derogation (project_id, revision_id, check_id, result_id, reason, author_id,
    content_digest, signature)
  values (v_revision.project_id, p_revision_id, p_check_id, v_result, p_reason, auth.uid(),
    v_revision.content_digest,
    encode(sha256(convert_to(concat_ws('|', auth.uid(), p_revision_id, v_result, p_reason,
      v_revision.content_digest), 'UTF8')), 'hex'))
  returning id into v_id;
  return v_id;
end;
$$;

-- Finding 3: nobody removes the administrator role of the project's creator, so that an
-- administrator cannot hand the creator approval rights by taking theirs away first.
create or replace function public.revoke_role(p_project_id uuid, p_user_id uuid, p_role public.project_role)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
  if p_role = 'administrator' and (p_user_id = auth.uid() or exists (
    select 1 from public.project p where p.id = p_project_id and p.owner_id = p_user_id
  )) then
    raise exception 'this administrator role cannot be removed' using errcode = 'insufficient_privilege';
  end if;
  delete from public.project_member m
  where m.project_id = p_project_id and m.user_id = p_user_id and m.role = p_role;
end;
$$;
