-- Follow-ups of the re-review of steps 20 to 26, and the maintainer's decision on the audit
-- trail: no role, not even the service role, updates an audit row. A rewrite now needs the
-- database owner to disable the trigger, and the hash chain detects it.

create trigger audit_event_refuse_update before update on public.audit_event
for each row execute function public.refuse_update();
revoke update on public.audit_event from service_role;

-- Re-review 24.6: the state computed under a not_applicable decision carries its assurance.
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
    'computed_state', k.state,
    'computed_assurance', k.assurance
  ) order by c.created_at, c.id), '[]')
  from public.rule_check c
  left join lateral (
    select * from public.check_result x where x.check_id = c.id order by x.seq desc limit 1
  ) r on true
  left join lateral (
    select x.state, x.assurance from public.check_result x
    where x.check_id = c.id and x.state <> 'not_applicable' order by x.seq desc limit 1
  ) k on true
  where c.deliverable_id = p_deliverable_id;
$$;

-- Re-review 24.1 and N2: the authors of a value follow its whole chain of rows (entry, every
-- decision); the person who validated the requirement is not an author of the revision, so an
-- approver who validated it can still approve.
create or replace function public.revision_authors(p_revision_id uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  with recursive content as (
    select r.submitted_by, c
    from public.revision r, jsonb_array_elements(r.content) c where r.id = p_revision_id
  ),
  value_rows as (
    select i.id, i.revises_id, i.author_id
    from content, jsonb_array_elements_text(c -> 'input_ids') v (id)
    join public.check_input i on i.id = v.id::uuid
    union
    select p.id, p.revises_id, p.author_id
    from value_rows w join public.check_input p on p.id = w.revises_id
  )
  select submitted_by from content
  union select k.created_by from content join public.rule_check k on k.id = (c ->> 'check_id')::uuid
  union select author_id from value_rows
  union select x.actor_id from content join public.check_result x on x.id = (c ->> 'result_id')::uuid;
$$;
