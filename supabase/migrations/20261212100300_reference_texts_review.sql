-- R17, fixes from the expert review of the reference texts boundary.
--
-- M1  decide_requirement gets back R11's scope check, lost when 20261212100100 rebuilt its body.
-- M3  A standard's stored file is read only while the deployment holds licensed texts, and an
--     external party reads reference texts only under a declaration that covers it, in every mode.
-- S1  Definer functions read fragments past fragment_reference_text: a requirement version and a
--     check input may cite a passage only of a fragment the deployment holds (fragment_held).
-- S2  A requirement version cites a fragment of a requirement phase, in its requirement's own
--     document: a decision no longer re-points a requirement to any fragment of the project.
-- And the declaration and settings rows carry a content digest into the audit chain.

-- M1 ----------------------------------------------------------------------------------------------

do $$
declare
  v_def text := pg_get_functiondef('public.decide_requirement(uuid, public.requirement_status, '
    'text, text, public.quantity_kind, public.comparator, text, text, uuid, text)'::regprocedure);
  v_stmt constant text := 'perform public.require_scope_of(''requirement_version'', p_revises_id), '
    'public.require_scope_of(''fragment'', p_fragment_id);';
begin
  if position(v_stmt in v_def) > 0 then
    return;
  end if;
  if (length(v_def) - length(replace(v_def, 'perform public.require_aal2();', '')))
       / length('perform public.require_aal2();') <> 1 then
    raise exception 'decide_requirement: expected one second-factor check';
  end if;
  execute replace(v_def, 'perform public.require_aal2();',
    'perform public.require_aal2();' || E'\n  ' || v_stmt);
end;
$$;

-- M3 ----------------------------------------------------------------------------------------------

/** External reading now needs a covering declaration in reference_only too. */
create or replace function public.reference_settings()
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
      coalesce(s.external_party_reads, false) and coalesce(d.covers_external_party, false)
        as external
    from (select 1) one left join s on true left join d on true
  )
  select eff.mode, eff.mode = 'licensed_text' and eff.model, eff.external from eff;
$$;

create or replace function public.set_reference_settings(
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
  if p_external_party_reads and not coalesce(v_declaration.covers_external_party, false) then
    raise exception 'an external party reads reference texts only under a declaration that covers it'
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

-- A standard's stored file follows its fragments: read only while the deployment holds licensed
-- texts, whoever asks (the permissive documents_select still decides who reads at all).
create index document_standard_path_idx on public.document (storage_path)
  where public.is_standard_kind(piece_kind);
create policy documents_standard_held on storage.objects as restrictive for select
  to authenticated
  using (bucket_id <> 'documents'
    or (select s.mode from public.reference_settings() s) = 'licensed_text'
    or not exists (select 1 from public.document d
      where d.storage_path = objects.name and public.is_standard_kind(d.piece_kind)));

-- S1 and S2 ---------------------------------------------------------------------------------------

/** A fragment the deployment holds: any but a standard's, which only in licensed_text. */
create function public.fragment_held(p_fragment_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.fragment f join public.document d on d.id = f.document_id
    where f.id = p_fragment_id and (f.phase <> 'reference' or d.piece_kind = 'regulation'
      or (select s.mode from public.reference_settings() s) = 'licensed_text'));
$$;
revoke execute on function public.fragment_held from public, anon, authenticated;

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
      and f.phase in ('contract', 'change_order', 'reference')
      and strpos(f.text, new.passage) > 0
      and f.document_id = (
        select o.document_id from public.requirement r
        join public.fragment o on o.id = r.fragment_id
        where r.id = new.requirement_id)
  ) then
    raise exception 'requirement passage is not an exact substring of a fragment of its document'
      using errcode = 'check_violation';
  end if;
  if not public.fragment_held(new.fragment_id) then
    raise exception 'reference_only: a passage of a standard is not held'
      using errcode = 'AR070';
  end if;
  return new;
end;
$$;

create or replace function public.check_input_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_rule public.check_rule := (select c.rule from public.rule_check c where c.id = new.check_id);
begin
  if not public.rule_input_allowed(v_rule, new.name) then
    raise exception 'input % is not read by the rule of check %', new.name, new.check_id
      using errcode = 'check_violation';
  end if;
  if public.is_label_input(new.name) <> (new.label is not null) then
    raise exception 'input % takes a %', new.name,
      case when public.is_label_input(new.name) then 'label' else 'value and unit' end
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
  if new.source = 'passage' and not public.fragment_held(new.fragment_id) then
    raise exception 'reference_only: a passage of a standard is not held'
      using errcode = 'AR070';
  end if;
  return new;
end;
$$;

-- Audit: the chain carries a digest of what was declared and set ---------------------------------

-- convert_to is stable only because the encoding could change; the database's is fixed (UTF8).
create function public.utf8_sha256(p_text text) returns text
language sql immutable strict set search_path = '' as $$
  select encode(sha256(convert_to(p_text, 'UTF8')), 'hex');
$$;
alter table public.licence_declaration add column content_digest text generated always as (
  public.utf8_sha256(holder || E'\n' || licence_reference || E'\n' || scope || E'\n'
    || covers_shared_storage::text || E'\n' || covers_model_provider::text || E'\n'
    || covers_external_party::text || E'\n' || declared_by_name)) stored;
alter table public.reference_setting add column content_digest text generated always as (
  public.utf8_sha256((case when mode = 'licensed_text' then 'licensed_text' else 'reference_only'
    end) || E'\n' || model_passages::text || E'\n' || external_party_reads::text || E'\n'
    || coalesce(declaration_id::text, '') || E'\n' || operator_name)) stored;
