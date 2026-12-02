-- Step 25: change impact and "as of" reading. When a requirement gets a new version or an input
-- value is replaced, every check whose latest result used the old one is marked to_revalidate by
-- an inserted row, with its reason; its earlier result stays readable as it was.

create table public.check_revalidation (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  check_id uuid not null,
  -- The result that no longer reflects the inputs.
  result_id uuid not null,
  cause text not null check (cause in ('requirement_version', 'input_value')),
  -- The new requirement version or the new input row.
  cause_id uuid not null,
  reason text not null,
  created_at timestamptz not null default now(),
  foreign key (check_id, project_id) references public.rule_check (id, project_id),
  foreign key (result_id, project_id) references public.check_result (id, project_id)
);
create index check_revalidation_check_idx on public.check_revalidation (check_id, seq desc);

create trigger check_revalidation_refuse_update before update on public.check_revalidation
for each row execute function public.refuse_update();
create trigger check_revalidation_refuse_delete before delete on public.check_revalidation
for each row execute function public.refuse_delete();
create trigger check_revalidation_refuse_truncate before truncate on public.check_revalidation
for each statement execute function public.refuse_truncate();

-- A human decision on a requirement (a new validated version, or a rejection) flags the checks
-- whose latest computed result used another version.
create function public.flag_requirement_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'proposed' then
    return new;
  end if;
  insert into public.check_revalidation (project_id, check_id, result_id, cause, cause_id, reason)
  select c.project_id, c.id, r.id, 'requirement_version', new.id,
    case new.status
      when 'validated' then format('requirement version %s validated', new.version)
      else 'requirement rejected'
    end
  from public.rule_check c
  join lateral (
    select x.* from public.check_result x where x.check_id = c.id
    order by x.seq desc limit 1
  ) r on true
  where c.requirement_id = new.requirement_id
    and r.requirement_version_id is not null
    and r.requirement_version_id is distinct from new.id;
  return new;
end;
$$;
create trigger requirement_version_flags_checks after insert on public.requirement_version
for each row execute function public.flag_requirement_change();

-- A new validated value of an input flags the check when its latest result used another value.
create function public.flag_input_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status <> 'validated' then
    return new;
  end if;
  insert into public.check_revalidation (project_id, check_id, result_id, cause, cause_id, reason)
  select r.project_id, r.check_id, r.id, 'input_value', new.id,
    format('value of %s replaced: %s %s', new.name, new.value, new.unit)
  from (
    select x.* from public.check_result x where x.check_id = new.check_id
    order by x.seq desc limit 1
  ) r
  where r.snapshot is not null and not (new.id = any (r.input_ids))
    and exists (
      select 1 from jsonb_array_elements(r.snapshot -> 'inputs') i where i ->> 'name' = new.name
    );
  return new;
end;
$$;
create trigger check_input_flags_checks after insert on public.check_input
for each row execute function public.flag_input_change();

-- The state of every check of a project as it was at a date: its latest result then, and whether
-- a change recorded by then made it to_revalidate. Insert-only rows make this exact for the
-- rows of this database (transaction time).
create function public.checks_as_of(p_project_id uuid, p_as_of timestamptz default now())
returns table (
  check_id uuid, deliverable_id uuid, object_label text, rule public.check_rule,
  result_id uuid, state text, assurance public.assurance_level, value_num text, value_den text,
  value_decimal text, unit text, requirement_version_id uuid, result_at timestamptz,
  revalidation_reason text
)
language sql stable security invoker set search_path = '' as $$
  select c.id, c.deliverable_id, c.object_label, c.rule, r.id,
    case when v.id is not null then 'to_revalidate' else r.state::text end,
    r.assurance, r.value_num, r.value_den, r.value_decimal, r.unit, r.requirement_version_id,
    r.created_at, v.reason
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
  where c.project_id = p_project_id and c.created_at <= p_as_of and c.deliverable_id is not null
  order by c.created_at, c.id;
$$;

create function public.requirements_as_of(p_project_id uuid, p_as_of timestamptz default now())
returns setof public.requirement_version
language sql stable security invoker set search_path = '' as $$
  select distinct on (v.requirement_id) v.*
  from public.requirement_version v
  where v.project_id = p_project_id and v.created_at <= p_as_of
  order by v.requirement_id, v.seq desc;
$$;

create function public.decisions_as_of(p_project_id uuid, p_as_of timestamptz default now())
returns table (
  revision_id uuid, deliverable_id uuid, label text, stage public.workflow_stage, action text,
  author_id uuid, decided_at timestamptz, content_digest text
)
language sql stable security invoker set search_path = '' as $$
  select distinct on (t.revision_id) t.revision_id, r.deliverable_id, r.label, t.stage, t.action,
    t.author_id, t.created_at, t.content_digest
  from public.revision_transition t join public.revision r on r.id = t.revision_id
  where t.project_id = p_project_id and t.created_at <= p_as_of
  order by t.revision_id, t.seq desc;
$$;

-- What a change of a requirement may touch: the checks bound to it, the documents its versions
-- cite and the documents the values of those checks cite, and the revisions that contain those
-- checks. A set of signals to examine, possibly incomplete (a reference the tool does not model
-- is not found).
create function public.change_impact(p_requirement_id uuid)
returns table (kind text, id uuid, label text, detail text)
language sql stable security invoker set search_path = '' as $$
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
  where exists (
    select 1 from jsonb_array_elements(r.content) e
    join public.rule_check c on c.id = (e ->> 'check_id')::uuid
    where c.requirement_id = p_requirement_id
  );
$$;

revoke all on public.check_revalidation from anon, authenticated;
revoke all on sequence public.check_revalidation_seq_seq from anon, authenticated;
grant select on public.check_revalidation to authenticated;
revoke insert, update, delete, truncate on public.check_revalidation from service_role;
alter table public.check_revalidation enable row level security;
create policy check_revalidation_select on public.check_revalidation for select to authenticated
  using (public.is_member(project_id));

revoke execute on function public.flag_requirement_change, public.flag_input_change,
  public.checks_as_of, public.requirements_as_of, public.decisions_as_of, public.change_impact
  from public, anon;
grant execute on function public.checks_as_of, public.requirements_as_of, public.decisions_as_of,
  public.change_impact to authenticated;
