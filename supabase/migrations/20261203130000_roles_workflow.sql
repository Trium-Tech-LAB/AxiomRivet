-- Step 24: roles and the three-stage workflow. Project membership with the seven profiles of the
-- reference report; permissions follow its indicative matrix and are enforced here, deny by
-- default. The interface only hides what the database refuses.
--
-- Error codes: 42501 role missing (the matrix), AR001 not validated, AR002 one person holding two
-- stages of one revision, AR003 stale snapshot or superseded row, AR004 blocking result without
-- derogation, AR005 wrong workflow stage.

create type public.project_role as enum (
  'change_manager', 'producer', 'checker', 'approver', 'compliance_officer', 'management',
  'administrator'
);

create table public.project_member (
  project_id uuid not null references public.project (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.project_role not null,
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (project_id, user_id, role)
);
create index project_member_user_idx on public.project_member (user_id);

/** The caller holds one of the roles on the project. */
create function public.has_role(p_project_id uuid, p_roles public.project_role[])
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.project_member m
    where m.project_id = p_project_id and m.user_id = (select auth.uid()) and m.role = any (p_roles)
  );
$$;

/** The given account holds one of the roles (for the server's own writes on behalf of a user). */
create function public.account_has_role(
  p_project_id uuid, p_user_id uuid, p_roles public.project_role[]
) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.project_member m
    where m.project_id = p_project_id and m.user_id = p_user_id and m.role = any (p_roles)
  );
$$;

create function public.is_member(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.owns_project(p_project_id) or exists (
    select 1 from public.project_member m
    where m.project_id = p_project_id and m.user_id = (select auth.uid())
  );
$$;

create function public.require_role(p_project_id uuid, p_roles public.project_role[])
returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_project_id is null or not public.has_role(p_project_id, p_roles) then
    raise exception 'this action needs one of the roles % on the project', p_roles
      using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- The creator of a project administers it and, to keep the v1 journey, manages changes and
-- produces. It is never granted checking or approving roles implicitly.
insert into public.project_member (project_id, user_id, role)
select p.id, p.owner_id, r.role
from public.project p
cross join (values ('administrator'::public.project_role), ('change_manager'), ('producer')) r (role)
on conflict do nothing;

create function public.project_bootstrap_members() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.project_member (project_id, user_id, role)
  values (new.id, new.owner_id, 'administrator'), (new.id, new.owner_id, 'change_manager'),
    (new.id, new.owner_id, 'producer');
  return new;
end;
$$;
create trigger project_bootstrap_members after insert on public.project
for each row execute function public.project_bootstrap_members();

-- Roles that take part in deciding a revision: an administrator holds none of them, and nobody
-- grants a role to themself.
create function public.grant_role(p_project_id uuid, p_email text, p_role public.project_role)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid;
begin
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
  select u.id into v_user_id from auth.users u where lower(u.email) = lower(btrim(p_email));
  if v_user_id is null then
    raise exception 'no account with this e-mail' using errcode = 'no_data_found';
  end if;
  if v_user_id = auth.uid() then
    raise exception 'nobody grants a role to themself' using errcode = 'insufficient_privilege';
  end if;
  if (p_role in ('checker', 'approver', 'compliance_officer')
      and public.account_has_role(p_project_id, v_user_id, array['administrator']::public.project_role[]))
     or (p_role = 'administrator'
      and public.account_has_role(p_project_id, v_user_id,
        array['checker', 'approver', 'compliance_officer']::public.project_role[])) then
    raise exception 'an administrator does not check or approve' using errcode = 'AR002';
  end if;
  insert into public.project_member (project_id, user_id, role, granted_by)
  values (p_project_id, v_user_id, p_role, auth.uid())
  on conflict do nothing;
  return v_user_id;
end;
$$;

create function public.revoke_role(p_project_id uuid, p_user_id uuid, p_role public.project_role)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
  if p_user_id = auth.uid() and p_role = 'administrator' then
    raise exception 'an administrator does not remove their own role'
      using errcode = 'insufficient_privilege';
  end if;
  delete from public.project_member m
  where m.project_id = p_project_id and m.user_id = p_user_id and m.role = p_role;
end;
$$;

-- The members of a project, with their e-mail, for its administrators and members.
create function public.project_members(p_project_id uuid)
returns table (user_id uuid, email text, role public.project_role, granted_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.user_id, u.email::text, m.role, m.granted_at
  from public.project_member m join auth.users u on u.id = m.user_id
  where m.project_id = p_project_id and public.is_member(p_project_id)
  order by u.email, m.role;
$$;

-- A submitted state of a deliverable.
create type public.workflow_stage as enum ('checking', 'approval', 'approved', 'returned');

create table public.revision (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  deliverable_id uuid not null,
  label text not null check (char_length(btrim(label)) between 1 and 40),
  -- What was submitted: each check with its requirement version, values and latest result.
  content jsonb not null,
  content_digest text not null check (content_digest ~ '^[0-9a-f]{64}$'),
  submitted_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (deliverable_id, project_id) references public.deliverable (id, project_id),
  unique (deliverable_id, label),
  unique (id, project_id)
);

create table public.revision_transition (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  revision_id uuid not null,
  action text not null check (action in ('submit', 'validate', 'return', 'approve')),
  stage public.workflow_stage not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  reason text check (char_length(reason) <= 2000),
  content_digest text not null check (content_digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  foreign key (revision_id, project_id) references public.revision (id, project_id),
  check (action not in ('return') or (reason is not null and btrim(reason) <> ''))
);
create index revision_transition_revision_idx on public.revision_transition (revision_id, seq desc);

-- A derogation: a separate, reasoned, signed row; the result it concerns is unchanged.
create table public.derogation (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  revision_id uuid not null,
  check_id uuid not null,
  result_id uuid not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  author_id uuid not null references auth.users (id) on delete cascade,
  content_digest text not null,
  -- sha256 of author, revision, result, reason and content digest.
  signature text not null check (signature ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  foreign key (revision_id, project_id) references public.revision (id, project_id),
  foreign key (check_id, project_id) references public.rule_check (id, project_id),
  foreign key (result_id, project_id) references public.check_result (id, project_id),
  unique (revision_id, result_id)
);

create trigger revision_refuse_update before update on public.revision
for each row execute function public.refuse_update();
create trigger revision_refuse_delete before delete on public.revision
for each row execute function public.refuse_delete();
create trigger revision_transition_refuse_update before update on public.revision_transition
for each row execute function public.refuse_update();
create trigger revision_transition_refuse_delete before delete on public.revision_transition
for each row execute function public.refuse_delete();
create trigger derogation_refuse_update before update on public.derogation
for each row execute function public.refuse_update();
create trigger derogation_refuse_delete before delete on public.derogation
for each row execute function public.refuse_delete();
create trigger revision_refuse_truncate before truncate on public.revision
for each statement execute function public.refuse_truncate();
create trigger revision_transition_refuse_truncate before truncate on public.revision_transition
for each statement execute function public.refuse_truncate();
create trigger derogation_refuse_truncate before truncate on public.derogation
for each statement execute function public.refuse_truncate();

-- The content of a deliverable now: every check, the requirement version it binds, its current
-- values and its latest result. Its digest says whether a revision is still what was submitted.
create function public.deliverable_content(p_deliverable_id uuid) returns jsonb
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
    'result_snapshot', r.snapshot_digest
  ) order by c.created_at, c.id), '[]')
  from public.rule_check c
  left join lateral (
    select * from public.check_result x where x.check_id = c.id order by x.seq desc limit 1
  ) r on true
  where c.deliverable_id = p_deliverable_id;
$$;

create view public.revision_stage with (security_invoker = true) as
select distinct on (t.revision_id) t.revision_id, t.project_id, t.stage, t.action, t.author_id,
  t.created_at
from public.revision_transition t
order by t.revision_id, t.seq desc;

/** Raises AR003 unless the digest the caller saw is the revision's and still the content's. */
create function public.require_fresh(p_revision public.revision, p_seen_digest text)
returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_seen_digest is distinct from p_revision.content_digest
     or public.snapshot_digest(public.deliverable_content(p_revision.deliverable_id))
        <> p_revision.content_digest then
    raise exception 'revision % is stale: its content changed since it was submitted', p_revision.id
      using errcode = 'AR003';
  end if;
end;
$$;

create function public.submit_revision(p_deliverable_id uuid, p_label text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_content jsonb;
  v_digest text;
  v_check jsonb;
  v_id uuid;
begin
  select d.project_id into v_project_id from public.deliverable d where d.id = p_deliverable_id;
  perform public.require_role(v_project_id, array['producer']::public.project_role[]);
  perform 1 from public.deliverable d where d.id = p_deliverable_id for update;
  v_content := public.deliverable_content(p_deliverable_id);
  if jsonb_array_length(v_content) = 0 then
    raise exception 'deliverable % has no check to submit', p_deliverable_id using errcode = 'AR005';
  end if;
  -- The automatic controls: every check has a result computed on its current inputs.
  for v_check in select value from jsonb_array_elements(v_content) loop
    if v_check ->> 'result_id' is null or (v_check ->> 'state') not in ('not_applicable')
       and (v_check ->> 'result_snapshot') is distinct from public.snapshot_digest(
         public.check_snapshot((v_check ->> 'check_id')::uuid)) then
      raise exception 'check % has no result on its current inputs: run it before submitting',
        v_check ->> 'check_id' using errcode = 'AR005';
    end if;
  end loop;
  v_digest := public.snapshot_digest(v_content);
  insert into public.revision (project_id, deliverable_id, label, content, content_digest,
    submitted_by)
  values (v_project_id, p_deliverable_id, p_label, v_content, v_digest, auth.uid())
  returning id into v_id;
  insert into public.revision_transition (project_id, revision_id, action, stage, author_id,
    content_digest)
  values (v_project_id, v_id, 'submit', 'checking', auth.uid(), v_digest);
  return v_id;
end;
$$;

-- The human checker: validates or returns, never the producer of the revision.
create function public.check_revision(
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
  if auth.uid() = v_revision.submitted_by then
    raise exception 'the producer of a revision does not check it' using errcode = 'AR002';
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

-- Blocking results of a revision without a derogation: violated, or a check not shown satisfied
-- or not applicable (not verifiable, not checked).
create function public.blocking_results(p_revision_id uuid) returns setof uuid
language sql stable security invoker set search_path = '' as $$
  select (c ->> 'result_id')::uuid
  from public.revision r, jsonb_array_elements(r.content) c
  where r.id = p_revision_id
    and (c ->> 'state') not in ('satisfied', 'not_applicable')
    and not exists (
      select 1 from public.derogation d
      where d.revision_id = r.id and d.result_id = (c ->> 'result_id')::uuid
    );
$$;

create function public.approve_revision(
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
  if auth.uid() in (v_revision.submitted_by, v_checker) then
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

create function public.grant_derogation(p_revision_id uuid, p_check_id uuid, p_reason text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_revision public.revision;
  v_result uuid;
  v_id uuid;
begin
  select * into v_revision from public.revision r where r.id = p_revision_id;
  perform public.require_role(v_revision.project_id,
    array['approver', 'compliance_officer']::public.project_role[]);
  if auth.uid() = v_revision.submitted_by then
    raise exception 'the producer of a revision does not grant it a derogation'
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

-- From here on, the v2 actions follow the matrix: the ownership test of steps 20 and 23 becomes
-- a role test (a missing role is 42501 or, where the row was looked up first, 23503).
create or replace function public.propose_requirement(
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
  if v_project_id is null or not public.has_role(v_project_id, array['change_manager','approver','compliance_officer']::public.project_role[]) then
    raise exception 'fragment % not found', p_fragment_id using errcode = 'insufficient_privilege';
  end if;
  insert into public.requirement (project_id, fragment_id, created_by)
  values (v_project_id, p_fragment_id, auth.uid())
  returning id into v_requirement_id;
  insert into public.requirement_version (
    project_id, requirement_id, fragment_id, status, text, passage, quantity_kind, comparator,
    threshold, unit, origin, model, prompt_version, author_id
  ) values (
    v_project_id, v_requirement_id, p_fragment_id, 'proposed', p_text, p_passage,
    p_quantity_kind, p_comparator, p_threshold, p_unit, p_origin, p_model, p_prompt_version,
    auth.uid()
  ) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.decide_requirement(
  p_revises_id uuid,
  p_status public.requirement_status,
  p_text text,
  p_passage text,
  p_quantity_kind public.quantity_kind default null,
  p_comparator public.comparator default null,
  p_threshold text default null,
  p_unit text default null,
  p_fragment_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_revised public.requirement_version;
  v_current uuid;
  v_version integer;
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
     and v_revised.unit is not distinct from p_unit then
    return v_revised.id;
  end if;
  if p_status = 'validated' then
    select coalesce(max(v.version), 0) + 1 into v_version
    from public.requirement_version v where v.requirement_id = v_revised.requirement_id;
  end if;
  insert into public.requirement_version (
    project_id, requirement_id, fragment_id, revises_id, status, version, text, passage,
    quantity_kind, comparator, threshold, unit, origin, author_id
  ) values (
    v_revised.project_id, v_revised.requirement_id,
    coalesce(p_fragment_id, v_revised.fragment_id), p_revises_id, p_status, v_version, p_text,
    p_passage, p_quantity_kind, p_comparator, p_threshold, p_unit, 'human', auth.uid()
  ) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.mark_fragment_examined(
  p_fragment_id uuid, p_model text, p_prompt_version text, p_outcome text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
begin
  select f.project_id into v_project_id from public.fragment f where f.id = p_fragment_id;
  if v_project_id is null or not public.has_role(v_project_id, array['change_manager','approver','compliance_officer']::public.project_role[]) then
    raise exception 'fragment % not found', p_fragment_id using errcode = 'insufficient_privilege';
  end if;
  insert into public.requirement_scan (project_id, fragment_id, model, prompt_version, outcome)
  values (v_project_id, p_fragment_id, p_model, p_prompt_version, p_outcome)
  on conflict do nothing;
end;
$$;

create or replace function public.create_deliverable(p_project_id uuid, p_title text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not public.has_role(p_project_id, array['producer']::public.project_role[]) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  insert into public.deliverable (project_id, title, created_by)
  values (p_project_id, p_title, auth.uid()) returning id into v_id;
  return v_id;
end;
$$;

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
  if v_project_id is null or not public.has_role(v_project_id, array['producer']::public.project_role[]) then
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

create or replace function public.enter_check_input(
  p_check_id uuid,
  p_name text,
  p_value text,
  p_unit text,
  p_source public.value_source,
  p_fragment_id uuid default null,
  p_passage text default null,
  p_document_id uuid default null,
  p_page integer default null,
  p_rect jsonb default null,
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_id uuid;
begin
  select c.project_id into v_project_id from public.rule_check c where c.id = p_check_id;
  if v_project_id is null or not public.has_role(v_project_id, array['producer']::public.project_role[]) then
    raise exception 'check % not found', p_check_id using errcode = 'insufficient_privilege';
  end if;
  insert into public.check_input (project_id, check_id, name, status, value, unit, source,
    fragment_id, passage, document_id, page, rect, note, author_id)
  values (v_project_id, p_check_id, p_name, 'proposed', p_value, p_unit, p_source, p_fragment_id,
    p_passage, p_document_id, p_page, p_rect, p_note, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.decide_check_input(p_revises_id uuid, p_status public.requirement_status)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.check_input;
  v_current uuid;
  v_id uuid;
begin
  select * into v_row from public.check_input i where i.id = p_revises_id;
  if v_row.id is null or not public.has_role(v_row.project_id, array['producer','checker']::public.project_role[]) then
    raise exception 'input % not found', p_revises_id using errcode = 'insufficient_privilege';
  end if;
  if p_status = 'proposed' then
    raise exception 'a decision validates or rejects' using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.rule_check c where c.id = v_row.check_id for update;
  select i.id into v_current from public.check_input i
  where i.check_id = v_row.check_id and i.name = v_row.name order by i.seq desc limit 1;
  if v_current <> p_revises_id then
    raise exception 'input % is no longer the current one', p_revises_id using errcode = 'AR003';
  end if;
  if v_row.status = p_status then
    return v_row.id;
  end if;
  insert into public.check_input (project_id, check_id, name, revises_id, status, value, unit,
    source, fragment_id, passage, document_id, page, rect, note, author_id)
  values (v_row.project_id, v_row.check_id, v_row.name, v_row.id, p_status, v_row.value,
    v_row.unit, v_row.source, v_row.fragment_id, v_row.passage, v_row.document_id, v_row.page,
    v_row.rect, v_row.note, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.prepare_check_run(p_check_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_snapshot jsonb;
begin
  select c.project_id into v_project_id from public.rule_check c where c.id = p_check_id;
  if v_project_id is null or not public.has_role(v_project_id, array['producer','checker']::public.project_role[]) then
    raise exception 'check % not found', p_check_id using errcode = 'insufficient_privilege';
  end if;
  v_snapshot := public.check_snapshot(p_check_id);
  return jsonb_build_object('snapshot', v_snapshot, 'digest', public.snapshot_digest(v_snapshot));
end;
$$;

create or replace function public.decide_not_applicable(p_check_id uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_check public.rule_check;
  v_id uuid;
begin
  select * into v_check from public.rule_check c where c.id = p_check_id;
  if v_check.id is null or not public.has_role(v_check.project_id, array['checker','approver','compliance_officer']::public.project_role[]) then
    raise exception 'check % not found', p_check_id using errcode = 'insufficient_privilege';
  end if;
  insert into public.check_result (project_id, check_id, state, reason, rule, actor_id)
  values (v_check.project_id, p_check_id, 'not_applicable', p_reason, v_check.rule, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.record_check_result(
  p_actor_id uuid,
  p_check_id uuid,
  p_snapshot_digest text,
  p_state public.check_state,
  p_reason text,
  p_assurance public.assurance_level,
  p_rule_version integer,
  p_value_num text,
  p_value_den text,
  p_value_decimal text,
  p_unit text,
  p_certificate jsonb,
  p_engine_output jsonb,
  p_proof jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_check public.rule_check;
  v_snapshot jsonb;
  v_id uuid;
begin
  select * into v_check from public.rule_check c where c.id = p_check_id;
  if v_check.id is null or not public.account_has_role(v_check.project_id, p_actor_id,
    array['producer', 'checker']::public.project_role[]) then
    raise exception 'check % not found for this actor', p_check_id
      using errcode = 'insufficient_privilege';
  end if;
  if p_state not in ('satisfied', 'violated', 'not_verifiable', 'not_checked') then
    raise exception 'a computed result is satisfied, violated, not_verifiable or not_checked'
      using errcode = 'invalid_parameter_value';
  end if;
  v_snapshot := public.check_snapshot(p_check_id);
  if public.snapshot_digest(v_snapshot) <> p_snapshot_digest then
    raise exception 'the inputs of check % changed during the run', p_check_id
      using errcode = 'AR003';
  end if;
  insert into public.check_result (project_id, check_id, state, reason, assurance,
    requirement_version_id, input_ids, snapshot, snapshot_digest, rule, rule_version, value_num,
    value_den, value_decimal, unit, certificate, engine_output, proof, actor_id)
  values (v_check.project_id, p_check_id, p_state, p_reason, p_assurance,
    (v_snapshot -> 'requirement' ->> 'version_id')::uuid,
    array(select (e ->> 'id')::uuid from jsonb_array_elements(v_snapshot -> 'inputs') e),
    v_snapshot, p_snapshot_digest, v_check.rule, p_rule_version, p_value_num, p_value_den,
    p_value_decimal, p_unit, p_certificate, p_engine_output, p_proof, p_actor_id)
  returning id into v_id;
  return v_id;
end;
$$;

-- Reads: every member of a project reads its rows; writes stay with the functions.
create policy project_member_select on public.project for select to authenticated
  using (public.is_member(id));
create policy document_member_select on public.document for select to authenticated
  using (public.is_member(project_id));
create policy fragment_member_select on public.fragment for select to authenticated
  using (public.is_member(project_id));
create policy comment_member_select on public.comment for select to authenticated
  using (public.is_member(project_id));
create policy assessment_member_select on public.assessment for select to authenticated
  using (public.is_member(project_id));
create policy citation_member_select on public.citation for select to authenticated
  using (public.is_member(project_id));
create policy requirement_member_select on public.requirement for select to authenticated
  using (public.is_member(project_id));
create policy requirement_version_member_select on public.requirement_version for select
  to authenticated using (public.is_member(project_id));
create policy requirement_scan_member_select on public.requirement_scan for select
  to authenticated using (public.is_member(project_id));
create policy rule_check_member_select on public.rule_check for select to authenticated
  using (public.is_member(project_id));
create policy deliverable_member_select on public.deliverable for select to authenticated
  using (public.is_member(project_id));
create policy check_input_member_select on public.check_input for select to authenticated
  using (public.is_member(project_id));
create policy check_result_member_select on public.check_result for select to authenticated
  using (public.is_member(project_id));

alter table public.project_member enable row level security;
alter table public.revision enable row level security;
alter table public.revision_transition enable row level security;
alter table public.derogation enable row level security;
create policy project_member_select_own on public.project_member for select to authenticated
  using (public.is_member(project_id));
create policy revision_select on public.revision for select to authenticated
  using (public.is_member(project_id));
create policy revision_transition_select on public.revision_transition for select
  to authenticated using (public.is_member(project_id));
create policy derogation_select on public.derogation for select to authenticated
  using (public.is_member(project_id));

-- Privileges: reads for members; no write grant at all, not even to the service role, on the
-- rows that record decisions: they are written by the functions above, which check the caller.
revoke all on public.project_member, public.revision, public.revision_transition,
  public.derogation, public.revision_stage from anon, authenticated;
revoke all on sequence public.revision_seq_seq, public.revision_transition_seq_seq
  from anon, authenticated;
grant select on public.project_member, public.revision, public.revision_transition,
  public.derogation, public.revision_stage to authenticated;
revoke insert, update, delete, truncate on public.project_member, public.revision,
  public.revision_transition, public.derogation, public.check_result, public.check_input,
  public.requirement_version, public.requirement, public.rule_check from service_role;

revoke execute on function public.has_role, public.account_has_role, public.is_member,
  public.require_role, public.project_bootstrap_members, public.grant_role, public.revoke_role,
  public.project_members, public.deliverable_content, public.require_fresh,
  public.submit_revision, public.check_revision, public.blocking_results,
  public.approve_revision, public.grant_derogation from public, anon, authenticated;
grant execute on function public.has_role, public.is_member, public.grant_role,
  public.revoke_role, public.project_members, public.submit_revision, public.check_revision,
  public.approve_revision, public.grant_derogation, public.blocking_results to authenticated;

-- The digest of a deliverable's content now, for members: what an approver compares with the
-- submitted revision before deciding.
create function public.deliverable_digest(p_deliverable_id uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_project_id uuid;
begin
  select d.project_id into v_project_id from public.deliverable d where d.id = p_deliverable_id;
  if v_project_id is null or not public.is_member(v_project_id) then
    raise exception 'deliverable % not found', p_deliverable_id
      using errcode = 'insufficient_privilege';
  end if;
  return public.snapshot_digest(public.deliverable_content(p_deliverable_id));
end;
$$;
revoke execute on function public.deliverable_digest from public, anon;
grant execute on function public.deliverable_digest to authenticated;

-- The roles of the caller on a project, for the interface to hide what the database refuses.
create function public.my_roles(p_project_id uuid) returns public.project_role[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(m.role order by m.role), '{}')
  from public.project_member m
  where m.project_id = p_project_id and m.user_id = (select auth.uid());
$$;
revoke execute on function public.my_roles from public, anon;
grant execute on function public.my_roles to authenticated;
