-- Step 23: checks. A check binds one validated requirement, one rule and its input values on one
-- object. Each value has a source and is validated by a human; running a check freezes a
-- snapshot, and its result is an inserted row written by the server, never by the client.

create type public.check_rule as enum ('duct_air_velocity_max', 'pipe_water_velocity_max', 'threshold');
create type public.value_source as enum ('passage', 'drawing_zone', 'manual');
create type public.check_state as enum (
  'satisfied', 'violated', 'not_verifiable', 'not_checked', 'not_applicable'
);
create type public.assurance_level as enum ('calculation', 'formal_proof');

-- The unit a set of checks is submitted in (a design note, a drawing set): step 24 revises it.
create table public.deliverable (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (id, project_id)
);

-- Checks of step 20 had neither rule nor object: they keep the rule `threshold` and no object.
alter table public.rule_check
  add column rule public.check_rule not null default 'threshold',
  add column object_label text check (char_length(btrim(object_label)) between 1 and 200),
  add column deliverable_id uuid,
  add foreign key (deliverable_id, project_id) references public.deliverable (id, project_id);
alter table public.rule_check alter column rule drop default;

create function public.rule_inputs(p_rule public.check_rule) returns text[]
language sql immutable set search_path = '' as $$
  select case p_rule
    when 'duct_air_velocity_max' then array['flow', 'area']
    when 'pipe_water_velocity_max' then array['flow', 'diameter']
    when 'threshold' then array['value']
  end;
$$;

create table public.check_input (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  check_id uuid not null,
  name text not null,
  revises_id uuid,
  status public.requirement_status not null,
  value text not null check (value ~ '^[0-9]{1,12}([.,][0-9]{1,12})?$'),
  unit text not null check (char_length(unit) between 1 and 20),
  source public.value_source not null,
  -- passage: a fragment and an exact substring of it.
  fragment_id uuid,
  passage text,
  -- drawing_zone: a page of an imported document and a rectangle on it, in PDF points.
  document_id uuid,
  page integer check (page > 0),
  rect jsonb check (rect is null or (jsonb_typeof(rect) = 'array' and jsonb_array_length(rect) = 4)),
  -- manual: the author is the source; a note says where the figure comes from.
  note text check (char_length(note) <= 1000),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (check_id, project_id) references public.rule_check (id, project_id),
  foreign key (revises_id, project_id) references public.check_input (id, project_id),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id),
  foreign key (document_id, project_id) references public.document (id, project_id),
  check (
    case source
      when 'passage' then fragment_id is not null and passage is not null and document_id is null
      when 'drawing_zone' then document_id is not null and page is not null and rect is not null
        and fragment_id is null
      when 'manual' then fragment_id is null and document_id is null
    end
  ),
  check (passage is null or char_length(regexp_replace(passage, '[^[:alnum:]]', '', 'g')) >= 3),
  unique (id, project_id)
);
create index check_input_check_idx on public.check_input (check_id, name, seq desc);

create function public.check_input_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not (new.name = any (public.rule_inputs(
    (select c.rule from public.rule_check c where c.id = new.check_id)
  ))) then
    raise exception 'input % is not read by the rule of check %', new.name, new.check_id
      using errcode = 'check_violation';
  end if;
  if new.source = 'passage' and not exists (
    select 1 from public.fragment f
    where f.id = new.fragment_id and f.project_id = new.project_id
      and strpos(f.text, new.passage) > 0
  ) then
    raise exception 'value passage is not an exact substring of its fragment'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger check_input_guard before insert on public.check_input
for each row execute function public.check_input_guard();

create table public.check_result (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  check_id uuid not null,
  state public.check_state not null,
  reason text check (char_length(reason) <= 2000),
  assurance public.assurance_level,
  -- The frozen inputs: requirement version, values and their digest.
  requirement_version_id uuid,
  input_ids uuid[] not null default '{}',
  snapshot jsonb,
  snapshot_digest text check (snapshot_digest ~ '^[0-9a-f]{64}$'),
  rule public.check_rule not null,
  rule_version integer check (rule_version > 0),
  value_num text check (value_num ~ '^[0-9]+$'),
  value_den text check (value_den ~ '^[1-9][0-9]*$'),
  value_decimal text,
  unit text,
  certificate jsonb,
  engine_output jsonb,
  -- The Lean check: status, reason, toolchain, statement, output and digests.
  proof jsonb,
  actor_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (check_id, project_id) references public.rule_check (id, project_id),
  foreign key (requirement_version_id, project_id)
    references public.requirement_version (id, project_id),
  -- A computed state carries its assurance, its snapshot and its value.
  check (
    state not in ('satisfied', 'violated')
    or (assurance is not null and snapshot_digest is not null and value_num is not null)
  ),
  -- A formal proof is claimed only with a proof record that says proved or refuted.
  check (
    assurance is distinct from 'formal_proof'
    or (proof ->> 'status') = case state when 'satisfied' then 'proved' when 'violated' then 'refuted' end
  ),
  -- Not applicable is a reasoned human decision.
  check (state <> 'not_applicable' or (reason is not null and char_length(btrim(reason)) > 0)),
  unique (id, project_id)
);
create index check_result_check_idx on public.check_result (check_id, seq desc);

create trigger check_input_refuse_update before update on public.check_input
for each row execute function public.refuse_update();
create trigger check_input_refuse_delete before delete on public.check_input
for each row execute function public.refuse_delete();
create trigger check_result_refuse_update before update on public.check_result
for each row execute function public.refuse_update();
create trigger check_result_refuse_delete before delete on public.check_result
for each row execute function public.refuse_delete();
create trigger deliverable_refuse_update before update on public.deliverable
for each row execute function public.refuse_update();

-- Rows leave only with their project: TRUNCATE is refused to every role.
create function public.refuse_truncate() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception '% cannot be truncated', tg_table_name using errcode = 'insufficient_privilege';
end;
$$;
create trigger check_result_refuse_truncate before truncate on public.check_result
for each statement execute function public.refuse_truncate();
create trigger check_input_refuse_truncate before truncate on public.check_input
for each statement execute function public.refuse_truncate();

create view public.current_check_input with (security_invoker = true) as
select distinct on (i.check_id, i.name) i.*
from public.check_input i
order by i.check_id, i.name, i.seq desc;

create view public.current_check_result with (security_invoker = true) as
select distinct on (r.check_id) r.*
from public.check_result r
order by r.check_id, r.seq desc;

-- The requirement a rule can bind: the duct and pipe rules need a maximum velocity, the threshold
-- rule any quantified requirement.
create function public.rule_applies(p_rule public.check_rule, p_version uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.requirement_version v
    where v.id = p_version and v.quantity_kind is not null and (
      p_rule = 'threshold'
      or (v.quantity_kind = 'velocity' and v.comparator in ('le', 'lt'))
    )
  );
$$;

-- The frozen inputs of a run: the validated requirement version and the current validated value
-- of each input the rule reads. AR001 when one of them is not validated.
create function public.check_snapshot(p_check_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_check public.rule_check;
  v_version public.requirement_version;
  v_inputs jsonb := '[]';
  v_name text;
  v_input public.check_input;
begin
  select * into v_check from public.rule_check c where c.id = p_check_id;
  if v_check.id is null then
    raise exception 'check % not found', p_check_id using errcode = 'foreign_key_violation';
  end if;
  select * into v_version from public.requirement_version v
  where v.id = public.validated_requirement_version(v_check.requirement_id);
  if v_version.id is null then
    raise exception 'requirement of check % is not validated', p_check_id using errcode = 'AR001';
  end if;
  foreach v_name in array public.rule_inputs(v_check.rule) loop
    select * into v_input from public.check_input i
    where i.check_id = p_check_id and i.name = v_name order by i.seq desc limit 1;
    if v_input.id is null or v_input.status <> 'validated' then
      raise exception 'input % of check % is not validated', v_name, p_check_id
        using errcode = 'AR001';
    end if;
    v_inputs := v_inputs || jsonb_build_object(
      'id', v_input.id, 'name', v_input.name, 'value', v_input.value, 'unit', v_input.unit,
      'source', v_input.source
    );
  end loop;
  return jsonb_build_object(
    'check_id', v_check.id,
    'rule', v_check.rule,
    'object', v_check.object_label,
    'requirement', jsonb_build_object(
      'requirement_id', v_version.requirement_id, 'version_id', v_version.id,
      'version', v_version.version, 'comparator', v_version.comparator,
      'threshold', v_version.threshold, 'unit', v_version.unit,
      'quantity_kind', v_version.quantity_kind
    ),
    'inputs', v_inputs
  );
end;
$$;

create function public.snapshot_digest(p_snapshot jsonb) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_snapshot::text, 'UTF8')), 'hex');
$$;

-- A deliverable and its checks.
create function public.create_deliverable(p_project_id uuid, p_title text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not public.owns_project(p_project_id) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  insert into public.deliverable (project_id, title, created_by)
  values (p_project_id, p_title, auth.uid()) returning id into v_id;
  return v_id;
end;
$$;

create function public.create_check(
  p_deliverable_id uuid, p_requirement_id uuid, p_rule public.check_rule, p_object_label text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_id uuid;
begin
  select d.project_id into v_project_id from public.deliverable d where d.id = p_deliverable_id;
  if v_project_id is null or not public.owns_project(v_project_id) then
    raise exception 'deliverable % not found', p_deliverable_id
      using errcode = 'insufficient_privilege';
  end if;
  if not public.rule_applies(p_rule, public.validated_requirement_version(p_requirement_id)) then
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

-- A value entered by a person, with its source: proposed until a person validates it.
create function public.enter_check_input(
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
  if v_project_id is null or not public.owns_project(v_project_id) then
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

-- Validates or rejects the current row of an input, as written (a correction is a new entry).
create function public.decide_check_input(p_revises_id uuid, p_status public.requirement_status)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.check_input;
  v_current uuid;
  v_id uuid;
begin
  select * into v_row from public.check_input i where i.id = p_revises_id;
  if v_row.id is null or not public.owns_project(v_row.project_id) then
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

-- What the server needs to run a check, read with the caller's rights: refused (AR001) when the
-- requirement or a value is not validated.
create function public.prepare_check_run(p_check_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_snapshot jsonb;
begin
  select c.project_id into v_project_id from public.rule_check c where c.id = p_check_id;
  if v_project_id is null or not public.owns_project(v_project_id) then
    raise exception 'check % not found', p_check_id using errcode = 'insufficient_privilege';
  end if;
  v_snapshot := public.check_snapshot(p_check_id);
  return jsonb_build_object('snapshot', v_snapshot, 'digest', public.snapshot_digest(v_snapshot));
end;
$$;

-- The only write path of a computed result, granted to the server's service role alone: the
-- snapshot is recomputed here and must be the one the engine ran on (AR003 otherwise).
create function public.record_check_result(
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
  if v_check.id is null or not exists (
    select 1 from public.project p where p.id = v_check.project_id and p.owner_id = p_actor_id
  ) then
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

-- Not applicable: a reasoned human decision, written with the caller's identity.
create function public.decide_not_applicable(p_check_id uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_check public.rule_check;
  v_id uuid;
begin
  select * into v_check from public.rule_check c where c.id = p_check_id;
  if v_check.id is null or not public.owns_project(v_check.project_id) then
    raise exception 'check % not found', p_check_id using errcode = 'insufficient_privilege';
  end if;
  insert into public.check_result (project_id, check_id, state, reason, rule, actor_id)
  values (v_check.project_id, p_check_id, 'not_applicable', p_reason, v_check.rule, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- Privileges: deny by default; reads under row-level security, writes through the functions.
revoke all on public.deliverable, public.check_input, public.check_result,
  public.current_check_input, public.current_check_result from anon, authenticated;
revoke all on sequence public.check_input_seq_seq, public.check_result_seq_seq
  from anon, authenticated;
grant select on public.deliverable, public.check_input, public.check_result,
  public.current_check_input, public.current_check_result to authenticated;
-- From now on a check is created through create_check only.
revoke insert on public.rule_check from authenticated;

alter table public.deliverable enable row level security;
alter table public.check_input enable row level security;
alter table public.check_result enable row level security;
create policy deliverable_select on public.deliverable for select to authenticated
  using (public.owns_project(project_id));
create policy check_input_select on public.check_input for select to authenticated
  using (public.owns_project(project_id));
create policy check_result_select on public.check_result for select to authenticated
  using (public.owns_project(project_id));

revoke execute on function public.rule_inputs, public.rule_applies, public.check_snapshot,
  public.snapshot_digest, public.create_deliverable, public.create_check,
  public.enter_check_input, public.decide_check_input, public.prepare_check_run,
  public.record_check_result, public.decide_not_applicable, public.check_input_guard,
  public.refuse_truncate from public, anon, authenticated;
grant execute on function public.create_deliverable, public.create_check,
  public.enter_check_input, public.decide_check_input, public.prepare_check_run,
  public.decide_not_applicable to authenticated;
grant execute on function public.record_check_result to service_role;
