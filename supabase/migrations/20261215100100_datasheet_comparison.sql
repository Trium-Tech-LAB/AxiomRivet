-- R22 (step 63 of docs/PLAN-v3.md, docs/ROADMAP.md): a datasheet compared with the contract.
--
-- Before a datasheet is sent, one bounded model call lists, for the equipment it describes, each
-- characteristic it states next to the requirement of the contract baseline in force that
-- concerns it, the characteristics no requirement concerns and the requirements no
-- characteristic answers. The server keeps only rows whose citations hold and computes each
-- pair's flag (src/lib/datasheet/compare.ts); this migration stores the result, insert-only, and
-- checks every citation again whatever the write path. No verdict: gaps and questions, each
-- decided by a person (a pair may become a check through create_check, step 23).
--
-- Readers: our accounts that read the datasheet (R11); an external party reads nothing of it,
-- not even a comparison of a document it may read. A limited account reads the rows whose
-- requirement it reads.
--
-- Not validated (R5a): feature `datasheet_comparison`, version = the prompt's number.

-- 1. Types and tables -----------------------------------------------------------------------------

create type public.datasheet_outcome as enum ('compared', 'nothing_found', 'model_error');
create type public.datasheet_row_kind as enum ('pair', 'no_requirement', 'no_characteristic');
create type public.datasheet_flag as enum ('gap', 'within', 'to_compare');

create table public.datasheet_comparison (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  entry_id uuid not null,
  -- The entry's work package when compared: the requirements offered were of it or of none.
  work_package_id uuid,
  outcome public.datasheet_outcome not null,
  -- Requirements offered to the model, and rows of the model the server dropped.
  requirement_count integer not null check (requirement_count >= 0),
  removed integer not null check (removed >= 0),
  model text not null check (char_length(model) between 1 and 200),
  prompt_version text not null check (prompt_version ~ '^[a-z]+-[0-9]{1,6}$'),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  unique (id, project_id)
);
create index datasheet_comparison_document_idx on public.datasheet_comparison (document_id, seq desc);

create table public.datasheet_row (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  comparison_id uuid not null,
  ordinal integer not null check (ordinal > 0),
  kind public.datasheet_row_kind not null,
  -- The characteristic: a passage of a fragment of the datasheet, its value and unit as written.
  fragment_id uuid,
  passage text check (btrim(passage) <> '' and char_length(passage) <= 4000),
  value text check (public.is_written_value(value)),
  unit text check (char_length(unit) between 1 and 20),
  -- The requirement: its version in force when compared and a passage of that version.
  requirement_id uuid,
  requirement_version_id uuid,
  requirement_passage text
    check (btrim(requirement_passage) <> '' and char_length(requirement_passage) <= 4000),
  flag public.datasheet_flag,
  foreign key (comparison_id, project_id) references public.datasheet_comparison (id, project_id)
    on delete cascade,
  foreign key (fragment_id, project_id) references public.fragment (id, project_id)
    on delete cascade,
  foreign key (requirement_id, project_id) references public.requirement (id, project_id)
    on delete cascade,
  foreign key (requirement_version_id, project_id)
    references public.requirement_version (id, project_id) on delete cascade,
  unique (comparison_id, ordinal),
  check ((fragment_id is null) = (passage is null)),
  check ((value is null) = (unit is null) and (value is null or fragment_id is not null)),
  check ((requirement_id is null) = (requirement_version_id is null)
    and (requirement_id is null) = (requirement_passage is null)),
  check (case kind
    when 'pair' then fragment_id is not null and requirement_id is not null and flag is not null
    when 'no_requirement' then fragment_id is not null and requirement_id is null
      and value is not null and flag is null
    else fragment_id is null and requirement_id is not null and flag is null end),
  -- A flag that compares needs a value; the comparison itself is the server's (compare.ts).
  check (flag is null or flag = 'to_compare' or value is not null)
);
create index datasheet_row_comparison_idx on public.datasheet_row (comparison_id, ordinal);

do $$
declare
  t text;
begin
  foreach t in array array['datasheet_comparison', 'datasheet_row'] loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy second_factor on public.%I as restrictive for all to authenticated '
      'using ((select public.require_aal2())) with check ((select public.require_aal2()))', t);
  end loop;
end;
$$;

/** Letters and digits of a passage, as src/lib/assessment/verify.ts counts them. */
create function public.passage_letters(p_text text) returns integer
language sql immutable set search_path = '' as $$
  select char_length(regexp_replace(lower(normalize(p_text, NFKC)), '[^[:alnum:]]', '', 'g'));
$$;

/**
 * Every citation of a row, checked again on insert: a passage of a fragment of the compared
 * datasheet, with its value written in it and a unit of the engine's list; the version in force
 * of a validated requirement, of the datasheet's work package or of none, cited from a contract
 * fragment of a document of the baseline in force, by a passage of that version.
 */
create function public.datasheet_row_citations() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_comparison public.datasheet_comparison;
begin
  select c.* into v_comparison from public.datasheet_comparison c where c.id = new.comparison_id;
  if new.fragment_id is not null and not exists (
    select 1 from public.fragment f
    where f.id = new.fragment_id and f.document_id = v_comparison.document_id
      and strpos(f.text, new.passage) > 0 and public.passage_letters(new.passage) >= 20
  ) then
    raise exception 'a characteristic cites a passage of the compared datasheet'
      using errcode = 'check_violation';
  end if;
  if new.value is not null and (
    strpos(new.passage, new.value) = 0
    or regexp_replace(lower(normalize(new.unit, NFKC)), '\s', '', 'g') not in ('m', 'cm', 'mm',
      'm2', 'cm2', 'mm2', 'm3/h', 'm3/s', 'l/s', 'l/h', 'm/s', 'pa', 'kpa', 'bar', 'w', 'kw',
      'db(a)')
  ) then
    raise exception 'a value is written in its passage, with a known unit'
      using errcode = 'check_violation';
  end if;
  if new.requirement_id is not null and not exists (
    select 1
    from public.requirement_version v
    join public.requirement r on r.id = v.requirement_id
    join public.fragment f on f.id = v.fragment_id
    where v.id = new.requirement_version_id and v.requirement_id = new.requirement_id
      and v.id = public.validated_requirement_version(v.requirement_id)
      and strpos(v.passage, new.requirement_passage) > 0
      and public.passage_letters(new.requirement_passage) >= 20
      and (r.work_package_id is null
        or r.work_package_id is not distinct from v_comparison.work_package_id)
      and f.phase = 'contract'
      and f.document_id in (
        select b.document_id from public.baseline_in_force(v_comparison.project_id) b)
  ) then
    raise exception 'a requirement is the validated version in force of the baseline, cited'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger datasheet_row_citations before insert on public.datasheet_row
for each row execute function public.datasheet_row_citations();

-- 2. Reads. Written by record_datasheet_comparison only.

revoke all on public.datasheet_comparison, public.datasheet_row from anon, authenticated;
grant select on public.datasheet_comparison, public.datasheet_row to authenticated;
revoke insert, update, delete, truncate on public.datasheet_comparison, public.datasheet_row
  from service_role;

create policy datasheet_comparison_select on public.datasheet_comparison for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())));

create policy datasheet_row_select on public.datasheet_row for select to authenticated
  using (comparison_id in (select c.id from public.datasheet_comparison c)
    and (requirement_id is null or requirement_id in (select r.id from public.requirement r)));

-- 3. Writes ---------------------------------------------------------------------------------------

/**
 * Records one comparison of a datasheet of the register, as the server checked it. Our accounts
 * that read the datasheet and hold a role that works on documents; never an external party.
 */
create function public.record_datasheet_comparison(
  p_document_id uuid,
  p_outcome public.datasheet_outcome,
  p_requirement_count integer,
  p_removed integer,
  p_model text,
  p_prompt_version text,
  p_rows jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_document public.document;
  v_entry public.register_entry;
  v_id uuid;
  v_rows integer := coalesce(jsonb_array_length(p_rows), 0);
begin
  perform public.require_aal2();
  perform public.require_scope_of('document', p_document_id);
  select d.* into v_document from public.document d where d.id = p_document_id;
  select e.* into v_entry from public.register_entry e where e.id = v_document.register_entry_id;
  if v_entry.id is null or v_entry.kind <> 'datasheet' then
    raise exception 'only a datasheet of the register is compared'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.require_scope_of('register_entry', v_entry.id);
  if public.access_level(v_document.project_id) = 'external' then
    raise exception 'an external party compares no datasheet'
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_role(v_document.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  if p_outcome is null or (p_outcome = 'compared') <> (v_rows > 0) then
    raise exception 'a comparison has rows exactly when its outcome is compared'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.lock_project_access(v_document.project_id);
  insert into public.datasheet_comparison (project_id, document_id, entry_id, work_package_id,
    outcome, requirement_count, removed, model, prompt_version, author_id)
  values (v_document.project_id, p_document_id, v_entry.id, v_entry.work_package_id, p_outcome,
    p_requirement_count, p_removed, p_model, p_prompt_version, auth.uid())
  returning id into v_id;
  insert into public.datasheet_row (project_id, comparison_id, ordinal, kind, fragment_id, passage,
    value, unit, requirement_id, requirement_version_id, requirement_passage, flag)
  select v_document.project_id, v_id, x.ordinal, x.kind, x.fragment_id, x.passage, x.value, x.unit,
    (select v.requirement_id from public.requirement_version v
     where v.id = x.requirement_version_id),
    x.requirement_version_id, x.requirement_passage, x.flag
  from rows from (jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as (
    kind public.datasheet_row_kind, fragment_id uuid, passage text, value text, unit text,
    requirement_version_id uuid, requirement_passage text, flag public.datasheet_flag
  )) with ordinality as x (kind, fragment_id, passage, value, unit, requirement_version_id,
    requirement_passage, flag, ordinal);
  return v_id;
end;
$$;

-- 4. Not validated: feedback and the sampled audit (R5a, R5b) -------------------------------------

insert into public.validation_subject (kind, key, version, enabled) values
  ('feature', 'datasheet_comparison', 1, true);

do $$
declare
  v_def text;
  v_else constant text := E'    else\n      raise exception ';
begin
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if position('''datasheet_row''' in v_def) = 0 then
    if position(v_else || '''no scope rule' in v_def) = 0 then
      raise exception 'require_scope_of: expected its else branch';
    end if;
    execute replace(v_def, v_else || '''no scope rule', E'    when \'datasheet_row\' then\n'
      || E'      select x.project_id, public.can_read_document(c.document_id)\n'
      || E'          and (r.id is null or public.in_scope(r.project_id, r.work_package_id))\n'
      || E'      into v_project, v_ok\n'
      || E'      from public.datasheet_row x\n'
      || E'      join public.datasheet_comparison c on c.id = x.comparison_id\n'
      || E'      left join public.requirement r on r.id = x.requirement_id\n'
      || E'      where x.id = p_id;\n'
      || v_else || '''no scope rule');
  end if;

  v_def := pg_get_functiondef('public.send_feedback(public.result_kind, uuid, '
    'public.feedback_category, text)'::regprocedure);
  if position('''datasheet_row''' in v_def) = 0 then
    if position(v_else || '''result not found' in v_def) = 0 then
      raise exception 'send_feedback: expected its else branch';
    end if;
    execute replace(v_def, v_else || '''result not found', E'    when \'datasheet_row\' then\n'
      || E'      select x.project_id, \'datasheet_comparison\', '
      || E'public.prompt_number(c.prompt_version)\n'
      || E'      into v_project, v_key, v_version\n'
      || E'      from public.datasheet_row x\n'
      || E'      join public.datasheet_comparison c on c.id = x.comparison_id\n'
      || E'      where x.id = p_subject_id;\n'
      || v_else || '''result not found');
  end if;
end;
$$;

-- Same body as 20261205130100, plus the rows of datasheet comparisons: a gap or a missing side
-- is a finding, a value within its bound finds none, a pair a person compares is other.
create or replace function public.audit_population(
  p_project_id uuid, p_period_start timestamptz, p_period_end timestamptz
) returns table (
  result_kind public.result_kind, result_id uuid, subject_kind public.subject_kind,
  subject_key text, subject_version integer, stratum public.audit_stratum
)
language sql stable security definer set search_path = '' as $$
  select 'check_result'::public.result_kind, r.id, s.kind, s.key, s.version,
    case public.displayed_check_state(r.state::text, r.rule, r.rule_version)
      when 'violated' then 'finding' when 'possible_gap' then 'finding'
      when 'satisfied' then 'no_gap' when 'not_shown_fire_safety' then 'no_gap'
      else 'other'
    end::public.audit_stratum
  from public.check_result r
  join public.validation_subject s on s.rule = r.rule and s.version = r.rule_version and s.enabled
  where r.project_id = p_project_id
    and r.created_at >= p_period_start and r.created_at < p_period_end
  union all
  select 'assessment'::public.result_kind, a.id, s.kind, s.key, s.version,
    case a.contract_status
      when 'in_scope' then 'no_gap' when 'undetermined' then 'other' else 'finding'
    end::public.audit_stratum
  from public.assessment a
  join public.validation_subject s on s.kind = 'feature' and s.key = 'assessment'
    and s.version = public.prompt_number(a.prompt_version) and s.enabled
  where a.project_id = p_project_id and a.origin = 'llm'
    and a.created_at >= p_period_start and a.created_at < p_period_end
  union all
  select 'requirement_version'::public.result_kind, v.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.requirement_version v
  join public.validation_subject s on s.kind = 'feature' and s.key = 'requirement_proposal'
    and s.version = public.prompt_number(v.prompt_version) and s.enabled
  where v.project_id = p_project_id and v.origin = 'llm'
    and v.created_at >= p_period_start and v.created_at < p_period_end
  union all
  select 'intake_file'::public.result_kind, i.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.intake_file i
  join public.validation_subject s on s.kind = 'feature' and s.key = 'piece_classification'
    and s.version = public.prompt_number(i.prompt_version) and s.enabled
  where i.project_id = p_project_id and i.origin = 'model'
    and i.created_at >= p_period_start and i.created_at < p_period_end
  union all
  select 'datasheet_row'::public.result_kind, x.id, s.kind, s.key, s.version,
    case when x.flag = 'within' then 'no_gap' when x.flag = 'to_compare' then 'other'
      else 'finding' end::public.audit_stratum
  from public.datasheet_row x
  join public.datasheet_comparison c on c.id = x.comparison_id
  join public.validation_subject s on s.kind = 'feature' and s.key = 'datasheet_comparison'
    and s.version = public.prompt_number(c.prompt_version) and s.enabled
  where x.project_id = p_project_id
    and c.created_at >= p_period_start and c.created_at < p_period_end;
$$;

-- 5. Grants ---------------------------------------------------------------------------------------

revoke execute on function public.passage_letters, public.datasheet_row_citations,
  public.record_datasheet_comparison from public, anon, authenticated;
grant execute on function public.record_datasheet_comparison to authenticated;
