-- Step 20: requirements register. A requirement is a statement of the specification that a human
-- has validated. The model may propose one from a fragment; a human validates, corrects or
-- rejects it. Versions are inserted rows: a new version never rewrites an old one.

create type public.requirement_status as enum ('proposed', 'validated', 'rejected');
-- Comparator of a quantified requirement: the value must be le / lt / ge / gt the threshold.
create type public.comparator as enum ('le', 'lt', 'ge', 'gt');
-- Dimensions the rule engine knows (engine/src/units.rs).
create type public.quantity_kind as enum (
  'length', 'area', 'volume_flow', 'velocity', 'pressure', 'power'
);

-- The identity of a requirement across its versions, tied to the fragment it comes from.
create table public.requirement (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  fragment_id uuid not null,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id),
  unique (id, project_id)
);
create index requirement_project_idx on public.requirement (project_id);

create table public.requirement_version (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  requirement_id uuid not null,
  -- The row this one validates, corrects or rejects.
  revises_id uuid,
  status public.requirement_status not null,
  -- 1, 2, ... for validated rows only: the version a check uses.
  version integer check (version > 0),
  text text not null check (char_length(btrim(text)) between 1 and 2000),
  -- Exact substring of the requirement's fragment (trigger below), as for citations.
  passage text not null check (btrim(passage) <> '' and char_length(passage) <= 4000),
  quantity_kind public.quantity_kind,
  comparator public.comparator,
  -- Threshold and unit as written in the specification; the engine converts.
  threshold text check (threshold ~ '^[0-9]{1,12}([.,][0-9]{1,12})?$'),
  unit text check (char_length(unit) between 1 and 20),
  origin public.assessment_origin not null,
  model text,
  prompt_version text,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (requirement_id, project_id) references public.requirement (id, project_id),
  foreign key (revises_id, project_id) references public.requirement_version (id, project_id),
  -- A quantified requirement has all four fields, an unquantified one none.
  check (
    (quantity_kind is null) = (comparator is null)
    and (comparator is null) = (threshold is null)
    and (threshold is null) = (unit is null)
  ),
  check ((origin = 'llm') = (model is not null and prompt_version is not null)),
  -- The LLM proposes, the human decides (invariant 3).
  check (origin = 'human' or status = 'proposed'),
  check ((status = 'validated') = (version is not null)),
  unique (id, project_id)
);
create index requirement_version_requirement_idx
  on public.requirement_version (requirement_id, seq desc);

create function public.requirement_passage_in_fragment() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from public.requirement r
    join public.fragment f on f.id = r.fragment_id and f.project_id = r.project_id
    where r.id = new.requirement_id and strpos(f.text, new.passage) > 0
  ) then
    raise exception 'requirement passage is not an exact substring of its fragment'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger requirement_passage_in_fragment before insert on public.requirement_version
for each row execute function public.requirement_passage_in_fragment();

create trigger requirement_refuse_update before update on public.requirement
for each row execute function public.refuse_update();
create trigger requirement_version_refuse_update before update on public.requirement_version
for each row execute function public.refuse_update();
create trigger requirement_refuse_delete before delete on public.requirement
for each row execute function public.refuse_delete();
create trigger requirement_version_refuse_delete before delete on public.requirement_version
for each row execute function public.refuse_delete();

-- Fragments the model has examined, so that a bulk proposal does not ask twice.
create table public.requirement_scan (
  project_id uuid not null references public.project (id) on delete cascade,
  fragment_id uuid not null,
  model text not null,
  prompt_version text not null,
  created_at timestamptz not null default now(),
  primary key (fragment_id, prompt_version),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id)
);

-- Latest row of each requirement, and latest human decision (validated or rejected).
create view public.current_requirement with (security_invoker = true) as
select distinct on (v.requirement_id) v.*
from public.requirement_version v
order by v.requirement_id, v.seq desc;

create view public.requirement_decision with (security_invoker = true) as
select distinct on (v.requirement_id) v.*
from public.requirement_version v
where v.status <> 'proposed'
order by v.requirement_id, v.seq desc;

-- Usable by a check: the latest human decision is a validation.
create function public.validated_requirement_version(p_requirement_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select d.id from (
    select v.id, v.status from public.requirement_version v
    where v.requirement_id = p_requirement_id and v.status <> 'proposed'
    order by v.seq desc limit 1
  ) d where d.status = 'validated';
$$;

-- A check binds one validated requirement (step 23 adds the rule, the object and the values).
create table public.rule_check (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  requirement_id uuid not null,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (requirement_id, project_id) references public.requirement (id, project_id),
  unique (id, project_id)
);

create function public.check_requires_validated_requirement() returns trigger
language plpgsql set search_path = '' as $$
begin
  if public.validated_requirement_version(new.requirement_id) is null then
    raise exception 'requirement % is not validated', new.requirement_id
      using errcode = 'AR001';
  end if;
  return new;
end;
$$;
create trigger rule_check_requires_validated_requirement before insert on public.rule_check
for each row execute function public.check_requires_validated_requirement();

-- Privileges: deny by default; writes go through the functions below.
revoke all on public.requirement, public.requirement_version, public.requirement_scan,
  public.current_requirement, public.requirement_decision, public.rule_check
  from anon, authenticated;
revoke all on sequence public.requirement_version_seq_seq from anon, authenticated;
grant select on public.requirement, public.requirement_version, public.requirement_scan,
  public.current_requirement, public.requirement_decision, public.rule_check to authenticated;
grant insert on public.rule_check to authenticated;

alter table public.requirement enable row level security;
alter table public.requirement_version enable row level security;
alter table public.requirement_scan enable row level security;
alter table public.rule_check enable row level security;

create policy requirement_select on public.requirement for select to authenticated
  using (public.owns_project(project_id));
create policy requirement_version_select on public.requirement_version for select to authenticated
  using (public.owns_project(project_id));
create policy requirement_scan_select on public.requirement_scan for select to authenticated
  using (public.owns_project(project_id));
create policy rule_check_select on public.rule_check for select to authenticated
  using (public.owns_project(project_id));
create policy rule_check_insert on public.rule_check for insert to authenticated
  with check (public.owns_project(project_id) and created_by = (select auth.uid()));

-- A proposal (model or human) on one fragment: a new requirement and its first row.
create function public.propose_requirement(
  p_fragment_id uuid,
  p_text text,
  p_passage text,
  p_origin public.assessment_origin,
  p_quantity_kind public.quantity_kind default null,
  p_comparator public.comparator default null,
  p_threshold text default null,
  p_unit text default null,
  p_model text default null,
  p_prompt_version text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_requirement_id uuid;
  v_id uuid;
begin
  select f.project_id into v_project_id from public.fragment f where f.id = p_fragment_id;
  if v_project_id is null or not public.owns_project(v_project_id) then
    raise exception 'fragment % not found', p_fragment_id using errcode = 'foreign_key_violation';
  end if;
  insert into public.requirement (project_id, fragment_id, created_by)
  values (v_project_id, p_fragment_id, auth.uid())
  returning id into v_requirement_id;
  insert into public.requirement_version (
    project_id, requirement_id, status, text, passage, quantity_kind, comparator, threshold,
    unit, origin, model, prompt_version, author_id
  ) values (
    v_project_id, v_requirement_id, 'proposed', p_text, p_passage, p_quantity_kind,
    p_comparator, p_threshold, p_unit, p_origin, p_model, p_prompt_version, auth.uid()
  ) returning id into v_id;
  return v_id;
end;
$$;

-- A human decision on a requirement: validate (possibly corrected) or reject. The validated
-- version number is set here, never by the client.
create function public.decide_requirement(
  p_revises_id uuid,
  p_status public.requirement_status,
  p_text text,
  p_passage text,
  p_quantity_kind public.quantity_kind default null,
  p_comparator public.comparator default null,
  p_threshold text default null,
  p_unit text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_revised public.requirement_version;
  v_version integer;
  v_id uuid;
begin
  select * into v_revised from public.requirement_version v where v.id = p_revises_id;
  if v_revised.id is null or not public.owns_project(v_revised.project_id) then
    raise exception 'requirement version % not found', p_revises_id
      using errcode = 'foreign_key_violation';
  end if;
  if p_status = 'proposed' then
    raise exception 'a decision validates or rejects' using errcode = 'invalid_parameter_value';
  end if;
  -- Serialises decisions on one requirement so that version numbers stay unique.
  perform 1 from public.requirement r where r.id = v_revised.requirement_id for update;
  if p_status = 'validated' then
    select coalesce(max(v.version), 0) + 1 into v_version
    from public.requirement_version v where v.requirement_id = v_revised.requirement_id;
  end if;
  insert into public.requirement_version (
    project_id, requirement_id, revises_id, status, version, text, passage, quantity_kind,
    comparator, threshold, unit, origin, author_id
  ) values (
    v_revised.project_id, v_revised.requirement_id, p_revises_id, p_status, v_version, p_text,
    p_passage, p_quantity_kind, p_comparator, p_threshold, p_unit, 'human', auth.uid()
  ) returning id into v_id;
  return v_id;
end;
$$;

create function public.mark_fragment_examined(
  p_fragment_id uuid, p_model text, p_prompt_version text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
begin
  select f.project_id into v_project_id from public.fragment f where f.id = p_fragment_id;
  if v_project_id is null or not public.owns_project(v_project_id) then
    raise exception 'fragment % not found', p_fragment_id using errcode = 'foreign_key_violation';
  end if;
  insert into public.requirement_scan (project_id, fragment_id, model, prompt_version)
  values (v_project_id, p_fragment_id, p_model, p_prompt_version)
  on conflict do nothing;
end;
$$;

revoke execute on function public.propose_requirement, public.decide_requirement,
  public.mark_fragment_examined, public.validated_requirement_version,
  public.requirement_passage_in_fragment, public.check_requires_validated_requirement
  from public, anon;
grant execute on function public.propose_requirement, public.decide_requirement,
  public.mark_fragment_examined, public.validated_requirement_version to authenticated;
