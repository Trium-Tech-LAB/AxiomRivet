-- R17 (step 67 of docs/PLAN-v3.md, without the applicable-edition proposal): regulations and
-- standards imported per deployment.
--
-- No text of a regulation or a standard ships with the tool. Each deployment imports its own as
-- pieces of kind `regulation`, `mandatory_standard` or `voluntary_standard`, phase `reference`, with
-- their reference, title, edition date, date in force and date withdrawn entered or confirmed by a
-- person, and their clause numbers. A reference text is not part of the contract baseline, and its
-- fragments are never offered as a contract source (AR040 stays as it is for citations and the
-- order of precedence); requirements may come from them.
--
-- Deployment settings, recorded by a deployment administrator (the operator) with a name and a
-- date, in the audit trail:
--   reference_only (default)  a standard's file is not stored and the database refuses a fragment
--                             of a standard; its clause numbers are kept and a person types each
--                             requirement citing a clause instead of a passage;
--   licensed_text             standards are stored with their fragments, under a licence the
--                             operator declared (holder, reference, what it covers, name, date);
--   model_passages            off by default: passages of a standard may go to the model provider;
--   external_party_reads      off by default: an external party may read reference texts shared
--                             with it.
-- The tool does not check a licence. It refuses an option the latest declaration does not cover,
-- and a later declaration that covers less turns the option off at once (reference_settings()).
-- A regulation published by the State is imported with its fragments in every mode.
--
-- Error codes: 42501 refusal; AR070 an option or a write the settings refuse.

-- 1. Kinds ----------------------------------------------------------------------------------------

create function public.is_reference_kind(p_kind public.piece_kind) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_kind in ('regulation', 'mandatory_standard', 'voluntary_standard'), false);
$$;

/** A standard, protected by copyright and its publisher's licence (a regulation is not). */
create function public.is_standard_kind(p_kind public.piece_kind) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_kind in ('mandatory_standard', 'voluntary_standard'), false);
$$;

-- 2. Deployment settings --------------------------------------------------------------------------

create type public.reference_mode as enum ('reference_only', 'licensed_text');

/** The licence an operator relies on, in its own words. The tool checks none of it. */
create table public.licence_declaration (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  holder text not null check (char_length(btrim(holder)) between 1 and 200),
  licence_reference text not null check (char_length(btrim(licence_reference)) between 1 and 200),
  scope text not null check (char_length(btrim(scope)) between 1 and 2000),
  covers_shared_storage boolean not null,
  covers_model_provider boolean not null,
  covers_external_party boolean not null,
  declared_by_name text not null check (char_length(btrim(declared_by_name)) between 1 and 200),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

create table public.reference_setting (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  mode public.reference_mode not null,
  model_passages boolean not null,
  external_party_reads boolean not null,
  -- The declaration in force when the option was set; null in reference_only without one.
  declaration_id uuid references public.licence_declaration (id),
  operator_name text not null check (char_length(btrim(operator_name)) between 1 and 200),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  check (not model_passages or mode = 'licensed_text'),
  check (mode = 'reference_only' or declaration_id is not null)
);

/**
 * The settings in force: the latest row, narrowed by the latest declaration (none: reference_only,
 * both switches off). Read by the triggers and policies below and by the server before a prompt.
 */
create function public.reference_settings()
returns table (mode public.reference_mode, model_passages boolean, external_party_reads boolean)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  with s as (
    select r.mode, r.model_passages, r.external_party_reads from public.reference_setting r
    order by r.seq desc limit 1
  ),
  d as (
    select l.covers_shared_storage, l.covers_model_provider, l.covers_external_party
    from public.licence_declaration l order by l.seq desc limit 1
  ),
  eff as (
    select case when s.mode = 'licensed_text' and coalesce(d.covers_shared_storage, false)
        then 'licensed_text'::public.reference_mode else 'reference_only' end as mode,
      coalesce(s.model_passages, false) and coalesce(d.covers_model_provider, false) as model,
      coalesce(s.external_party_reads, false) as external,
      coalesce(d.covers_external_party, false) as external_covered
    from (select 1) one left join s on true left join d on true
  )
  select eff.mode, eff.mode = 'licensed_text' and eff.model,
    eff.external and (eff.mode = 'reference_only' or eff.external_covered)
  from eff;
$$;

/** The operator records the licence it relies on. A deployment administrator only. */
create function public.record_licence_declaration(
  p_holder text,
  p_licence_reference text,
  p_scope text,
  p_covers_shared_storage boolean,
  p_covers_model_provider boolean,
  p_covers_external_party boolean,
  p_declared_by_name text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'a licence is declared by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  perform pg_advisory_xact_lock(726180);
  insert into public.licence_declaration (holder, licence_reference, scope, covers_shared_storage,
    covers_model_provider, covers_external_party, declared_by_name, created_by)
  values (btrim(p_holder), btrim(p_licence_reference), btrim(p_scope),
    coalesce(p_covers_shared_storage, false), coalesce(p_covers_model_provider, false),
    coalesce(p_covers_external_party, false), btrim(p_declared_by_name), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * The operator sets the mode and the two switches. licensed_text, the model switch, and an external
 * party's reading of licensed texts are each refused unless the latest declaration covers them.
 */
create function public.set_reference_settings(
  p_mode public.reference_mode,
  p_model_passages boolean,
  p_external_party_reads boolean,
  p_operator_name text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_declaration public.licence_declaration;
  v_id uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'reference text settings are set by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  if p_mode is null or p_model_passages is null or p_external_party_reads is null then
    raise exception 'a mode and both switches' using errcode = 'invalid_parameter_value';
  end if;
  -- Serialises with the declarations and with the imports that read the mode.
  perform pg_advisory_xact_lock(726180);
  select l.* into v_declaration from public.licence_declaration l order by l.seq desc limit 1;
  if p_mode = 'licensed_text' and not coalesce(v_declaration.covers_shared_storage, false) then
    raise exception 'licensed_text needs a recorded licence declaration that covers storing texts'
      using errcode = 'AR070';
  end if;
  if p_model_passages and (p_mode <> 'licensed_text'
      or not coalesce(v_declaration.covers_model_provider, false)) then
    raise exception 'the model switch needs licensed_text and a declaration that covers the model provider'
      using errcode = 'AR070';
  end if;
  if p_external_party_reads and p_mode = 'licensed_text'
     and not coalesce(v_declaration.covers_external_party, false) then
    raise exception 'an external party reads licensed texts only under a declaration that covers it'
      using errcode = 'AR070';
  end if;
  insert into public.reference_setting (mode, model_passages, external_party_reads,
    declaration_id, operator_name, created_by)
  values (p_mode, p_model_passages, p_external_party_reads, v_declaration.id,
    btrim(p_operator_name), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 3. Reference texts as pieces --------------------------------------------------------------------

alter table public.document
  add column reference_code text check (char_length(btrim(reference_code)) between 1 and 100),
  add column reference_title text check (char_length(btrim(reference_title)) between 1 and 500),
  add column edition_on date,
  add column in_force_on date,
  add column withdrawn_on date,
  add constraint document_reference_text check (
    public.is_reference_kind(piece_kind) = (reference_code is not null)
    and (reference_code is not null or (reference_title is null and edition_on is null
      and in_force_on is null and withdrawn_on is null))
    and (withdrawn_on is null or in_force_on is null or withdrawn_on >= in_force_on)),
  -- In reference_only a standard's file is not stored (trigger below): no path then.
  alter column storage_path drop not null,
  add constraint document_stored check (storage_path is not null
    or public.is_standard_kind(piece_kind));

-- The phase of a piece follows its kind: reference texts are not part of the contract.
alter table public.document drop constraint document_phase_of_type;
alter table public.document drop constraint document_phase_of_source;
alter table public.document add constraint document_phase_of_source check (case type
  when 'specification' then case when public.is_reference_kind(piece_kind)
    then phase = 'reference' else phase in ('contract', 'change_order') end
  when 'execution_document' then phase = 'execution'
  when 'site_minutes' then phase = 'site_meeting'
  else phase = 'review' end);

create trigger document_refuse_update_reference
before update of reference_code, reference_title, edition_on, in_force_on, withdrawn_on,
  storage_path on public.document
for each row execute function public.refuse_update();

create trigger audit_reference_text after insert on public.document
for each row when (new.phase = 'reference') execute function public.audit_row();

-- The clause numbers of a reference text, never its words: what a requirement cites in
-- reference_only mode.
create table public.reference_clause (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  ordinal integer not null check (ordinal >= 0),
  clause text not null check (clause ~ '^[0-9A-Z]{1,4}(\.[0-9A-Z]{1,4}){0,7}$'),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  unique (document_id, clause),
  unique (id, project_id)
);

do $$
declare
  t text;
begin
  foreach t in array array['licence_declaration', 'reference_setting', 'reference_clause'] loop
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

revoke all on public.licence_declaration, public.reference_setting, public.reference_clause
  from anon, authenticated;
revoke all on sequence public.licence_declaration_seq_seq, public.reference_setting_seq_seq
  from anon, authenticated;
grant select on public.licence_declaration, public.reference_setting, public.reference_clause
  to authenticated;
revoke insert, update, delete, truncate on public.licence_declaration, public.reference_setting,
  public.reference_clause from service_role;

create policy licence_declaration_select on public.licence_declaration for select
  to authenticated using ((select public.is_deployment_admin()));
create policy reference_setting_select on public.reference_setting for select
  to authenticated using ((select public.is_deployment_admin()));
-- Read as their document is.
create policy reference_clause_select on public.reference_clause for select to authenticated
  using (project_id in (select public.full_projects())
    or document_id in (select public.readable_documents()));

-- 4. The guards -----------------------------------------------------------------------------------

/** In reference_only, a standard keeps no stored file and no fragment: the database refuses both. */
create function public.reference_text_held() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_standard boolean;
begin
  if tg_table_name = 'document' then
    v_standard := public.is_standard_kind(new.piece_kind) and new.storage_path is not null;
  else
    v_standard := new.phase = 'reference' and exists (
      select 1 from public.document d
      where d.id = new.document_id and public.is_standard_kind(d.piece_kind));
  end if;
  if v_standard then
    -- Waits for a settings change in progress, then reads the committed mode.
    perform pg_advisory_xact_lock_shared(726180);
    if (select s.mode from public.reference_settings() s) <> 'licensed_text' then
      raise exception 'reference_only: the text of a standard is not stored, only its clauses'
        using errcode = 'AR070';
    end if;
  end if;
  return new;
end;
$$;
create trigger reference_text_held before insert on public.document
for each row when (new.phase = 'reference') execute function public.reference_text_held();
create trigger reference_text_held before insert on public.fragment
for each row when (new.phase = 'reference') execute function public.reference_text_held();

/** With the model switch off, no row records that the model read a passage of a standard. */
create function public.standard_passage_to_model() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (tg_table_name = 'requirement_scan' or to_jsonb(new) ->> 'origin' = 'llm')
     and exists (
       select 1 from public.fragment f join public.document d on d.id = f.document_id
       where f.id = new.fragment_id and public.is_standard_kind(d.piece_kind))
     and not coalesce((select s.model_passages from public.reference_settings() s), false) then
    raise exception 'the model switch is off: no passage of a standard goes to the model'
      using errcode = 'AR070';
  end if;
  return new;
end;
$$;
create trigger standard_passage_to_model before insert on public.requirement_version
for each row execute function public.standard_passage_to_model();
create trigger standard_passage_to_model before insert on public.requirement_scan
for each row execute function public.standard_passage_to_model();

-- A standard's fragments are shown only while the deployment holds licensed texts: back in
-- reference_only, or under a declaration that no longer covers storage, they are not read.
create policy fragment_reference_text on public.fragment as restrictive for select
  to authenticated
  using (fragment.phase <> 'reference'
    or (select s.mode from public.reference_settings() s) = 'licensed_text'
    or exists (select 1 from public.document d
      where d.id = fragment.document_id and d.piece_kind = 'regulation'));

-- R11: an external party reads a reference text only when the operator allows it, and only shared
-- with it (no reference kind is read by default). Same body as 20261207200000, plus the switch.
create or replace function public.shareable_kind(p_type public.document_type,
  p_kind public.piece_kind)
returns boolean
language sql stable set search_path = '' as $$
  select p_type = 'specification' and p_kind not in ('ccap', 'dpgf')
    and (not public.is_reference_kind(p_kind)
      or coalesce((select s.external_party_reads from public.reference_settings() s), false));
$$;

-- 5. Requirements from a reference text -----------------------------------------------------------

-- The phases a requirement and the model's examination may take: the contract, and reference texts.
-- Citations of an assessment and the clause of an order of precedence keep contract_source_only.
create function public.requirement_source() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.fragment_id is not null and not exists (
    select 1 from public.fragment f
    where f.id = new.fragment_id and f.phase in ('contract', 'change_order', 'reference')
  ) then
    raise exception 'a requirement comes from the contract, a change order or a reference text'
      using errcode = 'AR040';
  end if;
  return new;
end;
$$;
drop trigger requirement_contract_source on public.requirement;
drop trigger requirement_scan_contract_source on public.requirement_scan;
create trigger requirement_source before insert on public.requirement
for each row execute function public.requirement_source();
create trigger requirement_source before insert on public.requirement_scan
for each row execute function public.requirement_source();

-- A requirement cites a passage of a fragment, or, typed from a licensed copy, a clause.
alter table public.requirement
  alter column fragment_id drop not null,
  add column clause_id uuid,
  add foreign key (clause_id, project_id) references public.reference_clause (id, project_id),
  add constraint requirement_one_source check ((fragment_id is null) <> (clause_id is null));
alter table public.requirement_version
  alter column fragment_id drop not null,
  alter column passage drop not null,
  add column clause_id uuid,
  add foreign key (clause_id, project_id) references public.reference_clause (id, project_id),
  add constraint requirement_version_one_source check (
    (fragment_id is null) = (passage is null) and (fragment_id is null) = (clause_id is not null));

create or replace view public.current_requirement with (security_invoker = true) as
select distinct on (v.requirement_id) v.*
from public.requirement_version v
order by v.requirement_id, v.seq desc;

create or replace view public.requirement_decision with (security_invoker = true) as
select distinct on (v.requirement_id) v.*
from public.requirement_version v
where v.status <> 'proposed'
order by v.requirement_id, v.seq desc;

-- Same body as 20261203101000, plus the clause: a version citing a clause cites its requirement's.
create or replace function public.requirement_passage_in_fragment() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.fragment_id is null then
    if not exists (
      select 1 from public.requirement r
      where r.id = new.requirement_id and r.clause_id = new.clause_id
    ) then
      raise exception 'a requirement typed from a clause keeps its clause'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if not exists (
    select 1 from public.fragment f
    where f.id = new.fragment_id and f.project_id = new.project_id
      and strpos(f.text, new.passage) > 0
  ) then
    raise exception 'requirement passage is not an exact substring of its fragment'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

/**
 * A person types a requirement from their own licensed copy of a standard: the clause it comes
 * from, the requirement in their words, and its quantity. A proposal, validated as any other.
 */
create function public.propose_clause_requirement(
  p_clause_id uuid,
  p_text text,
  p_quantity_kind public.quantity_kind default null,
  p_comparator public.comparator default null,
  p_threshold text default null,
  p_unit text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_requirement_id uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select c.project_id into v_project_id from public.reference_clause c where c.id = p_clause_id;
  if v_project_id is null or not public.has_role(v_project_id,
      array['change_manager', 'approver', 'compliance_officer']::public.project_role[]) then
    raise exception 'clause % not found', p_clause_id using errcode = 'insufficient_privilege';
  end if;
  -- Reference texts are common to the project: a limited account does not add to them.
  perform public.require_full_access(v_project_id);
  insert into public.requirement (project_id, clause_id, created_by)
  values (v_project_id, p_clause_id, auth.uid())
  returning id into v_requirement_id;
  insert into public.requirement_version (project_id, requirement_id, clause_id, status, text,
    quantity_kind, comparator, threshold, unit, origin, author_id)
  values (v_project_id, v_requirement_id, p_clause_id, 'proposed', p_text, p_quantity_kind,
    p_comparator, p_threshold, p_unit, 'human', auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- Same body as 20261204100000, with the second factor first, the clause carried to the new row,
-- and the passage compared as nullable.
create or replace function public.decide_requirement(
  p_revises_id uuid,
  p_status public.requirement_status,
  p_text text,
  p_passage text,
  p_quantity_kind public.quantity_kind default null,
  p_comparator public.comparator default null,
  p_threshold text default null,
  p_unit text default null,
  p_fragment_id uuid default null,
  p_tolerance text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_revised public.requirement_version;
  v_current uuid;
  v_version integer;
  v_tolerance text;
  v_id uuid;
begin
  perform public.require_aal2();
  select * into v_revised from public.requirement_version v where v.id = p_revises_id;
  if v_revised.id is null or not public.has_role(v_revised.project_id, array['change_manager','approver','compliance_officer']::public.project_role[]) then
    raise exception 'requirement version % not found', p_revises_id
      using errcode = 'insufficient_privilege';
  end if;
  if p_status = 'proposed' then
    raise exception 'a decision validates or rejects' using errcode = 'invalid_parameter_value';
  end if;
  if p_tolerance is not null and p_threshold is null then
    raise exception 'a tolerance needs a threshold' using errcode = 'check_violation';
  end if;
  v_tolerance := case when p_threshold is not null then coalesce(p_tolerance, '0') end;
  -- Serialises decisions on one requirement so that version numbers stay unique.
  perform 1 from public.requirement r where r.id = v_revised.requirement_id for update;
  select v.id into v_current from public.requirement_version v
  where v.requirement_id = v_revised.requirement_id order by v.seq desc limit 1;
  if v_current <> p_revises_id then
    raise exception 'requirement version % is no longer the current one', p_revises_id
      using errcode = 'AR003';
  end if;
  if p_status = 'validated' and v_revised.status = 'validated'
     and v_revised.text = p_text and v_revised.passage is not distinct from p_passage
     and v_revised.fragment_id is not distinct from coalesce(p_fragment_id, v_revised.fragment_id)
     and v_revised.quantity_kind is not distinct from p_quantity_kind
     and v_revised.comparator is not distinct from p_comparator
     and v_revised.threshold is not distinct from p_threshold
     and v_revised.unit is not distinct from p_unit
     and (case when v_revised.threshold is not null then coalesce(v_revised.tolerance, '0') end)
       is not distinct from v_tolerance then
    return v_revised.id;
  end if;
  if p_status = 'validated' then
    select coalesce(max(v.version), 0) + 1 into v_version
    from public.requirement_version v where v.requirement_id = v_revised.requirement_id;
  end if;
  insert into public.requirement_version (
    project_id, requirement_id, fragment_id, clause_id, revises_id, status, version, text,
    passage, quantity_kind, comparator, threshold, unit, tolerance, origin, author_id
  ) values (
    v_revised.project_id, v_revised.requirement_id,
    coalesce(p_fragment_id, v_revised.fragment_id), v_revised.clause_id, p_revises_id, p_status,
    v_version, p_text, p_passage, p_quantity_kind, p_comparator, p_threshold, p_unit, v_tolerance,
    'human', auth.uid()
  ) returning id into v_id;
  return v_id;
end;
$$;

-- 6. Import ---------------------------------------------------------------------------------------

/**
 * Imports one reference text: the document with its reference and dates, its fragments (none for a
 * standard in reference_only: refused above) and its clause numbers. No storage path for a standard
 * whose file is not stored. Common to the project: an administrator or change manager who reads
 * every work package.
 */
create function public.import_reference_text(
  p_project_id uuid,
  p_file_name text,
  p_sha256 text,
  p_storage_path text,
  p_fragments jsonb,
  p_clauses text[],
  p_piece_kind public.piece_kind,
  p_reference_code text,
  p_reference_title text default null,
  p_edition_on date default null,
  p_in_force_on date default null,
  p_withdrawn_on date default null,
  p_language public.document_language default 'french'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_document_id uuid;
begin
  perform public.require_aal2();
  perform public.require_role(p_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_full_access(p_project_id);
  if not public.is_reference_kind(p_piece_kind) then
    raise exception 'a reference text is a regulation or a standard'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_storage_path is not null and p_storage_path <> p_project_id::text || '/' || p_sha256 then
    raise exception 'a stored reference text is kept under its digest'
      using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_typeof(coalesce(p_fragments, '[]')) <> 'array' then
    raise exception 'fragments are an array' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.document (project_id, type, file_name, sha256, storage_path, piece_kind, phase,
    language, reference_code, reference_title, edition_on, in_force_on, withdrawn_on)
  values (p_project_id, 'specification', p_file_name, p_sha256, p_storage_path, p_piece_kind,
    'reference', coalesce(p_language, 'french'), btrim(p_reference_code),
    nullif(btrim(p_reference_title), ''), p_edition_on, p_in_force_on, p_withdrawn_on)
  returning id into v_document_id;
  insert into public.fragment (project_id, document_id, ordinal, section_path, article, page, text,
    phase)
  select p_project_id, v_document_id, f.ordinal, coalesce(f.section_path, '{}'), f.article,
    f.page, f.text, 'reference'
  from jsonb_to_recordset(coalesce(p_fragments, '[]')) as f(ordinal integer, section_path text[],
    article text, page integer, text text);
  insert into public.reference_clause (project_id, document_id, ordinal, clause)
  select p_project_id, v_document_id, (min(c.n) - 1)::integer, c.clause
  from unnest(coalesce(p_clauses, '{}')) with ordinality as c(clause, n)
  where c.clause is not null
  group by c.clause;
  return v_document_id;
end;
$$;

-- 7. Grants ---------------------------------------------------------------------------------------

revoke execute on function public.reference_settings, public.record_licence_declaration, public.set_reference_settings,
  public.reference_text_held, public.standard_passage_to_model, public.requirement_source,
  public.propose_clause_requirement, public.import_reference_text
  from public, anon, authenticated;
grant execute on function public.reference_settings, public.record_licence_declaration, public.set_reference_settings,
  public.propose_clause_requirement, public.import_reference_text to authenticated;
