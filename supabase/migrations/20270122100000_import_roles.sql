-- Audit of 1.7, second lot (P1-1): imports and decisions on a remark follow the role and the
-- scope of the account, no longer the account that created the project.
--
-- No table policy and no storage policy is widened: a member still inserts no document, fragment,
-- remark, submission or object by hand. The import functions become SECURITY DEFINER and start
-- with one guard, `require_importer`, which names who imports which source:
--
--   contract piece, staged drop,    an account that reads every work package, owner,
--   change order, site minutes      administrator or change manager
--   client's return, reply sheet    the same, or producer
--   execution document              owner, change manager or producer; an account limited to its
--                                   work packages only for an entry of one of them
--   reference text                  unchanged (import_reference_text checks it itself)
--
-- An external account imports nothing; management and the compliance officer write nothing.
-- The bytes are stored by the server once `may_import` answered for the caller's own session.

-- 1. The guard -----------------------------------------------------------------------------------
create function public.may_import(p_project_id uuid, p_source text, p_entry_id uuid default null)
returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select case
      when (select auth.uid()) is null or l.level is null or l.level = 'external' then false
      when p_source in ('contract_piece', 'change_order', 'reference', 'site_minutes') then
        l.level = 'full' and (public.owns_project(p_project_id) or public.has_role(p_project_id,
          array['administrator', 'change_manager']::public.project_role[]))
      when p_source in ('client_return', 'reply_sheet') then
        l.level = 'full' and (public.owns_project(p_project_id) or public.has_role(p_project_id,
          array['administrator', 'change_manager', 'producer']::public.project_role[]))
      when p_source = 'execution_document' then
        (public.owns_project(p_project_id) or public.has_role(p_project_id,
          array['change_manager', 'producer']::public.project_role[]))
        and exists (
          select 1 from public.register_entry e
          where e.id = p_entry_id and e.project_id = p_project_id
            -- A limited account never writes a piece of no work package (decision D1).
            and (l.level = 'full' or (e.work_package_id is not null
              and e.work_package_id = any (public.my_work_packages(p_project_id)))))
      else false
    end
    from (select public.access_level(p_project_id) as level) l
  ), false);
$$;

create function public.require_importer(p_project_id uuid, p_source text,
  p_entry_id uuid default null) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if p_project_id is null or not public.may_import(p_project_id, p_source, p_entry_id) then
    -- One message whatever the cause: it tells nothing of a project, an entry or a role.
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
end;
$$;

revoke execute on function public.may_import, public.require_importer from public, anon;
revoke execute on function public.require_importer from authenticated;
grant execute on function public.may_import to authenticated;

-- 2. Contract pieces -------------------------------------------------------------------------------
create or replace function public.import_specification(p_project_id uuid, p_file_name text,
  p_sha256 text, p_storage_path text, p_fragments jsonb,
  p_piece_kind public.piece_kind default 'cctp', p_piece_kind_label text default null,
  p_effective_on date default null, p_work_package_ids uuid[] default '{}',
  p_source_entry_count integer default null, p_skipped_entries jsonb default '[]',
  p_superseded_by uuid default null, p_language public.document_language default 'french')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_document_id uuid;
  v_work_package_id uuid;
begin
  perform public.require_aal2();
  perform public.require_importer(p_project_id, 'contract_piece');
  if p_piece_kind = 'change_order' then
    raise exception 'change orders are imported from R35' using errcode = 'invalid_parameter_value';
  end if;
  -- Row-level security no longer reads for the caller: the piece that takes this one's place is
  -- one of the same project.
  if p_superseded_by is not null and not exists (
    select 1 from public.document d where d.id = p_superseded_by and d.project_id = p_project_id
  ) then
    raise exception 'superseding document % not found', p_superseded_by
      using errcode = 'foreign_key_violation';
  end if;
  perform set_config('axiomrivet.effective_on', coalesce(p_effective_on::text, ''), true);
  perform set_config('axiomrivet.superseded_by', coalesce(p_superseded_by::text, ''), true);
  insert into public.document (project_id, type, file_name, sha256, storage_path, piece_kind,
    piece_kind_label, phase, source_entry_count, skipped_entries, language)
  values (p_project_id, 'specification', p_file_name, p_sha256, p_storage_path, p_piece_kind,
    p_piece_kind_label, 'contract', p_source_entry_count, coalesce(p_skipped_entries, '[]'),
    coalesce(p_language, 'french'))
  returning id into v_document_id;
  perform set_config('axiomrivet.effective_on', '', true);
  perform set_config('axiomrivet.superseded_by', '', true);
  insert into public.fragment (project_id, document_id, ordinal, section_path, article, page, text,
    phase, sheet, row_number, cell)
  select p_project_id, v_document_id, f.ordinal, coalesce(f.section_path, '{}'), f.article,
    f.page, f.text, 'contract', f.sheet, f.row_number, f.cell
  from jsonb_to_recordset(p_fragments) as f(ordinal integer, section_path text[], article text,
    page integer, text text, sheet text, row_number integer, cell text);
  -- The link function checks the role and, by its composite keys, the project of each package.
  foreach v_work_package_id in array coalesce(p_work_package_ids, '{}') loop
    perform public.link_document_work_package(v_document_id, v_work_package_id);
  end loop;
  return v_document_id;
end;
$$;

create or replace function public.import_change_order(p_project_id uuid, p_file_name text,
  p_sha256 text, p_storage_path text, p_fragments jsonb, p_number text,
  p_work_package_ids uuid[] default '{}', p_language public.document_language default 'french')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_document_id uuid;
  v_work_package_id uuid;
begin
  perform public.require_aal2();
  perform public.require_importer(p_project_id, 'change_order');
  -- register_change_order checks the role again; a refusal there rolls the whole import back.
  -- The number is also the piece's label, so every citation of the change order shows it.
  insert into public.document (project_id, type, file_name, sha256, storage_path, piece_kind,
    piece_kind_label, phase, language)
  values (p_project_id, 'specification', p_file_name, p_sha256, p_storage_path, 'change_order',
    btrim(p_number), 'change_order', coalesce(p_language, 'french'))
  returning id into v_document_id;
  insert into public.fragment (project_id, document_id, ordinal, section_path, article, page, text,
    phase, sheet, row_number, cell)
  select p_project_id, v_document_id, f.ordinal, coalesce(f.section_path, '{}'), f.article,
    f.page, f.text, 'change_order', f.sheet, f.row_number, f.cell
  from jsonb_to_recordset(p_fragments) as f(ordinal integer, section_path text[], article text,
    page integer, text text, sheet text, row_number integer, cell text);
  perform public.register_change_order(v_document_id, p_number);
  foreach v_work_package_id in array coalesce(p_work_package_ids, '{}') loop
    perform public.link_document_work_package(v_document_id, v_work_package_id);
  end loop;
  return v_document_id;
end;
$$;

create or replace function public.import_site_minutes(p_project_id uuid, p_file_name text,
  p_sha256 text, p_storage_path text, p_fragments jsonb, p_meeting_number text,
  p_meeting_on date default null, p_work_package_ids uuid[] default '{}',
  p_language public.document_language default 'french')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_document_id uuid;
  v_work_package_id uuid;
begin
  perform public.require_aal2();
  perform public.require_importer(p_project_id, 'site_minutes');
  insert into public.document (project_id, type, file_name, sha256, storage_path, phase,
    language, meeting_number, meeting_on)
  values (p_project_id, 'site_minutes', p_file_name, p_sha256, p_storage_path, 'site_meeting',
    coalesce(p_language, 'french'), p_meeting_number, p_meeting_on)
  returning id into v_document_id;
  insert into public.fragment (project_id, document_id, ordinal, section_path, article, page, text,
    phase)
  select p_project_id, v_document_id, f.ordinal, coalesce(f.section_path, '{}'), f.article,
    f.page, f.text, 'site_meeting'
  from jsonb_to_recordset(p_fragments) as f(ordinal integer, section_path text[], article text,
    page integer, text text);
  foreach v_work_package_id in array coalesce(p_work_package_ids, '{}') loop
    perform public.link_document_work_package(v_document_id, v_work_package_id);
  end loop;
  return v_document_id;
end;
$$;

-- A drop is staged by who imports a contract piece; the owner alone no longer is the test.
create or replace function public.stage_intake(p_project_id uuid, p_batch_id uuid, p_files jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  perform public.require_importer(p_project_id, 'contract_piece');
  if jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files) = 0
    or jsonb_array_length(p_files) > 300 then
    raise exception 'a drop stages 1 to 300 files' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.intake_file i where i.batch_id = p_batch_id) then
    raise exception 'this drop is already staged' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.intake_file (project_id, batch_id, ordinal, path, file_name, sha256,
    byte_size, read_error, kind, kind_label, work_package_ids, piece_index, dated_on, origin,
    model, prompt_version, sheets)
  select p_project_id, p_batch_id, f.ordinal, f.path, f.file_name, f.sha256, f.byte_size,
    f.read_error, f.kind, f.kind_label, coalesce(f.work_package_ids, '{}'), f.piece_index,
    f.dated_on, f.origin, f.model, f.prompt_version, f.sheets
  from jsonb_to_recordset(p_files) as f(ordinal integer, path text, file_name text, sha256 text,
    byte_size bigint, read_error text, kind public.piece_kind, kind_label text,
    work_package_ids uuid[], piece_index text, dated_on date, origin public.intake_origin,
    model text, prompt_version text, sheets jsonb);
  if exists (
    select 1 from public.intake_file i cross join unnest(i.work_package_ids) w (id)
    where i.batch_id = p_batch_id and not exists (
      select 1 from public.work_package p where p.id = w.id and p.project_id = p_project_id
    )
  ) then
    raise exception 'a proposed work package is not of this project'
      using errcode = 'foreign_key_violation';
  end if;
end;
$$;

-- 3. The client's returns and the reply sheets -----------------------------------------------------
create or replace function public.import_comments(p_project_id uuid, p_type public.document_type,
  p_file_name text, p_sha256 text, p_storage_path text, p_source_entry_count integer,
  p_skipped_entries jsonb, p_comments jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_document_id uuid;
  v_created integer;
begin
  perform public.require_aal2();
  perform public.require_importer(p_project_id, 'client_return');
  if p_type is null or p_type not in ('review_sheet', 'annotated_pdf', 'bcf') then
    raise exception 'a comment source is a review sheet, an annotated PDF or BCF topics'
      using errcode = 'invalid_parameter_value';
  end if;
  -- A topic's snapshot is an object the import stored beside its own file, never another one.
  if exists (
    select 1 from jsonb_to_recordset(p_comments) as c(snapshot_path text)
    where c.snapshot_path is not null and c.snapshot_path !~ ('^' || p_project_id::text || '/'
      || p_sha256 || '-snapshot-[0-9]{1,9}\.(png|jpg)$')
  ) then
    raise exception 'a snapshot is kept under the digest of its file'
      using errcode = 'invalid_parameter_value';
  end if;
  insert into public.document (
    project_id, type, file_name, sha256, storage_path, source_entry_count, skipped_entries
  ) values (
    p_project_id, p_type, p_file_name, p_sha256, p_storage_path, p_source_entry_count,
    p_skipped_entries
  ) returning id into v_document_id;
  insert into public.comment (
    project_id, document_id, ordinal, anchor, original_text, reviewed_document, item_mark,
    author, bcf_status, bcf_type, snapshot_path, model_file, element_ids, mapped_work_package,
    mapped_due_on, mapped_due_text, work_package_id
  )
  select p_project_id, v_document_id, c.ordinal, c.anchor, c.original_text, c.reviewed_document,
    c.item_mark, c.author, c.bcf_status, c.bcf_type, c.snapshot_path, c.model_file, c.element_ids,
    nullif(btrim(c.mapped_work_package), ''), c.mapped_due_on,
    nullif(btrim(c.mapped_due_text), ''),
    public.work_package_named(p_project_id, c.mapped_work_package)
  from jsonb_to_recordset(p_comments) as c(
    ordinal integer, anchor jsonb, original_text text, reviewed_document text, item_mark text,
    author text, bcf_status text, bcf_type text, snapshot_path text, model_file text,
    element_ids text[], mapped_work_package text, mapped_due_on date, mapped_due_text text
  );
  get diagnostics v_created = row_count;
  -- Every entry of the source is accounted for: a comment or a skipped entry.
  if v_created + jsonb_array_length(p_skipped_entries) <> p_source_entry_count then
    raise exception 'reconciliation mismatch: % comments + % skipped <> % entries',
      v_created, jsonb_array_length(p_skipped_entries), p_source_entry_count
      using errcode = 'check_violation';
  end if;
  return v_document_id;
end;
$$;

-- An unknown document and one of a project the caller does not import into: the same refusal.
create or replace function public.attach_review_return(p_document_id uuid, p_document_code text,
  p_revision text, p_review_code text default null, p_returned_on date default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_submission_id uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select d.project_id into v_project_id from public.document d where d.id = p_document_id;
  if v_project_id is null or not public.may_import(v_project_id, 'client_return') then
    raise exception 'document % not found', p_document_id using errcode = 'insufficient_privilege';
  end if;
  insert into public.submission (project_id, document_code, revision)
  values (v_project_id, btrim(p_document_code), btrim(p_revision))
  on conflict (project_id, document_code, revision) do nothing;
  select s.id into v_submission_id from public.submission s
  where s.project_id = v_project_id
    and s.document_code = btrim(p_document_code)
    and s.revision = btrim(p_revision);
  insert into public.review_return (project_id, submission_id, document_id, review_code, returned_on)
  values (v_project_id, v_submission_id, p_document_id, nullif(btrim(p_review_code), ''),
    p_returned_on)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.import_reply_sheet(p_review_return_id uuid, p_file_name text,
  p_sha256 text, p_storage_path text, p_source_entry_count integer, p_skipped_entries jsonb,
  p_replies jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_document_id uuid;
  v_created integer;
begin
  perform public.require_aal2();
  select rr.project_id into v_project_id from public.review_return rr
  where rr.id = p_review_return_id;
  if v_project_id is null or not public.may_import(v_project_id, 'reply_sheet') then
    raise exception 'review return % not found', p_review_return_id
      using errcode = 'insufficient_privilege';
  end if;
  insert into public.document (
    project_id, type, file_name, sha256, storage_path, source_entry_count, skipped_entries
  ) values (
    v_project_id, 'reply_sheet', p_file_name, p_sha256, p_storage_path, p_source_entry_count,
    p_skipped_entries
  ) returning id into v_document_id;
  insert into public.reply (
    project_id, document_id, review_return_id, ordinal, anchor, reference, remark_text, reply_text
  )
  select v_project_id, v_document_id, p_review_return_id, r.ordinal, r.anchor, r.reference,
    r.remark_text, r.reply_text
  from jsonb_to_recordset(p_replies) as r(
    ordinal integer, anchor jsonb, reference text, remark_text text, reply_text text
  );
  get diagnostics v_created = row_count;
  if v_created + jsonb_array_length(p_skipped_entries) <> p_source_entry_count then
    raise exception 'reconciliation mismatch: % replies + % skipped <> % entries',
      v_created, jsonb_array_length(p_skipped_entries), p_source_entry_count
      using errcode = 'check_violation';
  end if;
  return v_document_id;
end;
$$;

-- 4. Execution documents (journey J6: an in-house design office works like an external one) -------
create or replace function public.import_execution_document(p_project_id uuid, p_file_name text,
  p_sha256 text, p_storage_path text, p_fragments jsonb, p_entry_id uuid, p_index text,
  p_source_entry_count integer default null, p_skipped_entries jsonb default '[]',
  p_language public.document_language default 'french')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_document_id uuid;
  v_work_package_id uuid;
  v_manager boolean;
  v_deposit text;
  v_state record;
begin
  perform public.require_aal2();
  perform public.require_importer(p_project_id, 'execution_document', p_entry_id);
  -- The object is the one of the declared digest: no document aliases another object. The table
  -- refuses any other path for every import (document_stored_under_digest); said here first, in
  -- this function's own words, for the one import a limited account can call.
  if p_storage_path is distinct from p_project_id::text || '/' || p_sha256 then
    raise exception 'a stored file is kept under its digest'
      using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.register_entry e where e.id = p_entry_id for no key update;
  select e.work_package_id into v_work_package_id from public.register_entry e
  where e.id = p_entry_id and e.project_id = p_project_id;
  v_manager := public.owns_project(p_project_id) or public.has_role(p_project_id,
    array['change_manager']::public.project_role[]);
  -- A design office deposited this index: only the bytes of its last deposit are read as that
  -- index, never those of a deposit that was returned.
  select f.sha256 into v_deposit
  from public.index_file f join public.register_index_event v on v.id = f.event_id
  where f.entry_id = p_entry_id and f.index_label = p_index
  order by v.seq desc limit 1;
  if found and v_deposit is distinct from p_sha256 then
    raise exception 'not the file deposited last for index %', p_index using errcode = 'AR005';
  end if;
  if not v_manager then
    -- A producer attaches or reads the file while its index awaits verification, not after.
    select s.index_label, s.step into v_state from public.register_entry_state s
    where s.entry_id = p_entry_id;
    if v_state.index_label is distinct from p_index or v_state.step is distinct from 'verification'
    then
      raise exception 'index % of entry % is not awaiting verification', p_index, p_entry_id
        using errcode = 'AR005';
    end if;
  end if;
  -- The same bytes as a piece the caller does not read: refused as an entry it does not read,
  -- so the unique key on the digest tells nothing of that piece. Checked last: an index that
  -- takes no file answers the same for any bytes.
  if public.access_level(p_project_id) is distinct from 'full' and exists (
    select 1 from public.document d
    where d.project_id = p_project_id and d.sha256 = p_sha256
      and not public.can_read_document(d.id)
  ) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  insert into public.document (project_id, type, file_name, sha256, storage_path, phase,
    source_entry_count, skipped_entries, language, register_entry_id, index_label)
  values (p_project_id, 'execution_document', p_file_name, p_sha256, p_storage_path, 'execution',
    p_source_entry_count, coalesce(p_skipped_entries, '[]'), coalesce(p_language, 'french'),
    p_entry_id, p_index)
  returning id into v_document_id;
  insert into public.fragment (project_id, document_id, ordinal, section_path, article, page, text,
    phase, sheet, row_number, cell)
  select p_project_id, v_document_id, f.ordinal, coalesce(f.section_path, '{}'), f.article,
    f.page, f.text, 'execution', f.sheet, f.row_number, f.cell
  from jsonb_to_recordset(p_fragments) as f(ordinal integer, section_path text[], article text,
    page integer, text text, sheet text, row_number integer, cell text);
  -- Read within the entry's own work package, not one the caller chose (R11). An execution
  -- document is never a kind an external party reads, so no confirmation of what a party will
  -- read applies; the imports of contract pieces keep link_document_work_package and its checks.
  if v_work_package_id is not null then
    insert into public.document_work_package (project_id, document_id, work_package_id)
    values (p_project_id, v_document_id, v_work_package_id) on conflict do nothing;
  end if;
  return v_document_id;
end;
$$;

-- 5. A decision on a remark: its followers, and only fragments the caller reads ------------------
create or replace function public.record_assessment(p_comment_id uuid,
  p_technical_merit public.technical_merit, p_contract_status public.contract_status,
  p_proposed_reply text, p_origin public.assessment_origin, p_status public.assessment_status,
  p_citations jsonb default '[]', p_missing_information text default null,
  p_undetermined_reason text default null, p_model text default null,
  p_prompt_version text default null, p_revises_id uuid default null,
  p_input_tokens integer default null, p_output_tokens integer default null,
  p_run_id uuid default null, p_duration_ms integer default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_full boolean;
  v_id uuid;
  v_citation jsonb;
  v_ordinal integer := 0;
begin
  perform public.require_aal2();
  -- Role, scope and the lock that serializes the writers of one remark. An unknown remark and
  -- one the caller does not follow get the answer an unknown remark always got.
  begin
    v_project_id := public.require_remark_follower(p_comment_id);
  exception when insufficient_privilege then
    raise exception 'comment % not found', p_comment_id using errcode = 'foreign_key_violation';
  end;
  v_full := public.access_level(v_project_id) is not distinct from 'full';
  -- The model reads every piece of the project to propose: its proposals are recorded only for
  -- an account that reads them all.
  if p_origin = 'llm' and not v_full then
    raise exception 'comment % not found', p_comment_id using errcode = 'foreign_key_violation';
  end if;
  if jsonb_typeof(p_citations) <> 'array' then
    raise exception 'citations must be an array' using errcode = 'invalid_parameter_value';
  end if;
  -- Invariant 2: a proposal without a citation is undetermined on both axes.
  if p_origin = 'llm' and jsonb_array_length(p_citations) = 0
     and not (p_technical_merit = 'undetermined' and p_contract_status = 'undetermined') then
    raise exception 'an LLM proposal without citation must be undetermined'
      using errcode = 'check_violation';
  end if;
  -- The LLM proposes, the human decides (invariant 3): refused here as well as by the table check.
  if p_origin = 'llm' and p_status <> 'proposed' then
    raise exception 'an LLM row can only be proposed' using errcode = 'check_violation';
  end if;
  if p_origin = 'llm' and (
    select a.origin from public.assessment a
    where a.comment_id = p_comment_id and a.run_id is null order by a.seq desc limit 1
  ) = 'human' then
    raise exception 'human decision exists for comment %', p_comment_id using errcode = 'P0001';
  end if;
  if p_revises_id is not null and not exists (
    select 1 from public.assessment a
    where a.id = p_revises_id and a.comment_id = p_comment_id and a.run_id is null
  ) then
    raise exception 'revised assessment % is not one of this comment', p_revises_id
      using errcode = 'foreign_key_violation';
  end if;
  insert into public.assessment (
    project_id, comment_id, revises_id, technical_merit, contract_status, proposed_reply,
    missing_information, undetermined_reason, origin, model, prompt_version, status, author_id,
    input_tokens, output_tokens, run_id, duration_ms
  ) values (
    v_project_id, p_comment_id, p_revises_id, p_technical_merit, p_contract_status,
    p_proposed_reply, p_missing_information, p_undetermined_reason, p_origin, p_model,
    p_prompt_version, p_status, auth.uid(), p_input_tokens, p_output_tokens, p_run_id,
    p_duration_ms
  ) returning id into v_id;
  for v_citation in select value from jsonb_array_elements(p_citations) loop
    if p_origin = 'llm' and length(regexp_replace(
         normalize(v_citation ->> 'passage', nfkc), '[^[:alnum:]]', '', 'g')) < 20 then
      raise exception 'citation passage has fewer than 20 letters or digits'
        using errcode = 'check_violation';
    end if;
    -- The trigger that compares the passage with the fragment runs with this function's rights:
    -- for a fragment the caller does not read it would answer "is this text in that piece".
    -- Refused first, in the trigger's own words, whatever the passage.
    if not v_full and not exists (
      select 1 from public.fragment f
      where f.id = (v_citation ->> 'fragment_id')::uuid and f.project_id = v_project_id
        and public.can_read_document(f.document_id)
    ) then
      raise exception 'citation passage is not an exact substring of fragment %',
        v_citation ->> 'fragment_id' using errcode = 'check_violation';
    end if;
    insert into public.citation (assessment_id, ordinal, project_id, fragment_id, passage)
    values (v_id, v_ordinal, v_project_id, (v_citation ->> 'fragment_id')::uuid,
      v_citation ->> 'passage');
    v_ordinal := v_ordinal + 1;
  end loop;
  return v_id;
end;
$$;

-- 6. Two predicates for the policies below, called with the caller's own rights ------------------
create or replace function public.follows_remark(p_comment_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select exists (
    select 1 from public.comment c
    where c.id = p_comment_id
      and public.access_level(c.project_id) in ('full', 'limited')
      and public.in_scope(c.project_id, c.work_package_id)
      and public.can_read_document(c.document_id)
      and (public.owns_project(c.project_id) or public.has_role(c.project_id,
        array['administrator', 'change_manager', 'checker', 'approver', 'producer']
          ::public.project_role[])));
$$;

-- A row of a reply sheet repeats the remark it answers. An account that reads every work package
-- reads every reply; a limited one reads remark by remark, so it reads a reply only while it is
-- attached to a remark the account reads (the latest decision on the pair, not a rejected one).
-- Never an external account. Functions, not subqueries: the policies of reply and reply_link
-- would otherwise name each other.
create function public.readable_replies() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select distinct l.reply_id
  from public.reply_link l join public.comment c on c.id = l.comment_id
  where l.project_id in (select public.limited_projects())
    and l.decision <> 'rejected'
    and public.in_scope(c.project_id, c.work_package_id)
    and public.can_read_document(c.document_id)
    and not exists (
      select 1 from public.reply_link n
      where n.reply_id = l.reply_id and n.comment_id = l.comment_id and n.seq > l.seq);
$$;

create function public.reads_reply(p_reply_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select case public.access_level(r.project_id)
      when 'full' then true
      when 'limited' then r.id in (select public.readable_replies())
      else false
    end
    from public.reply r where r.id = p_reply_id
  ), false);
$$;
revoke execute on function public.follows_remark, public.readable_replies, public.reads_reply
  from public, anon;
grant execute on function public.follows_remark, public.readable_replies, public.reads_reply
  to authenticated;

-- 7. Links between remarks and replies, and the cache of read drawings ----------------------------
-- Written by the followers of the remark (role and scope, follows_remark), on remarks they read.
drop policy reply_link_insert on public.reply_link;
create policy reply_link_insert on public.reply_link for insert to authenticated
  with check (author_id = (select auth.uid()) and public.follows_remark(comment_id)
    and comment_id in (select c.id from public.comment c)
    -- A reply the account reads: a link would otherwise open a reply to who wrote the link. So
    -- a limited account decides on the pairs it reads and makes no first attachment; once it
    -- rejected the only pair it read, the reply is closed to it again and an account that reads
    -- every work package attaches it anew.
    and public.reads_reply(reply_id));
drop policy thread_link_insert on public.thread_link;
create policy thread_link_insert on public.thread_link for insert to authenticated
  with check (author_id = (select auth.uid())
    and public.follows_remark(from_comment_id) and public.follows_remark(to_comment_id)
    and from_comment_id in (select c.id from public.comment c)
    and to_comment_id in (select c.id from public.comment c));
drop policy comment_ocr_insert on public.comment_ocr;
-- The cache has one row per remark and engine, never corrected, and its words go to the model:
-- written only by an account that reads every work package, as the model runs only for one.
create policy comment_ocr_insert on public.comment_ocr for insert to authenticated
  with check (project_id in (select public.full_projects()) and public.follows_remark(comment_id)
    and comment_id in (select c.id from public.comment c));

-- Replies, their links and the cache were read by the owner only: a follower would write a link
-- it cannot read. Read by the contractor's accounts, never by an external one.
create policy reply_member_select on public.reply for select to authenticated
  using (project_id in (select public.full_projects())
    or id in (select public.readable_replies()));
create policy reply_link_member_select on public.reply_link for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and comment_id in (select c.id from public.comment c)));
create policy comment_ocr_member_select on public.comment_ocr for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and comment_id in (select c.id from public.comment c)));

-- 8. One object per document, and the file of a return read like its remarks ----------------------
-- A document row is the right to read its object (can_read_object): a path that names another
-- object would open that object to who reads the row. Every document written from now on is
-- stored under its own digest. NOT VALID: rows written before are not checked again (the server
-- always stored a file under its digest; only hand-written rows differ).
alter table public.document add constraint document_stored_under_digest
  check (storage_path is null or storage_path = project_id::text || '/' || sha256) not valid;

-- An account limited to its work packages reads a return remark by remark, and a reply once it is
-- attached to a remark it reads. The file itself holds every row: it is read by that account only
-- when none of its rows is hidden from it, as for a design office (external_returns).
create function public.holds_hidden_row(p_document_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select exists (
      select 1 from public.comment c
      where c.document_id = p_document_id
        and not public.in_scope(c.project_id, c.work_package_id))
    or exists (
      select 1 from public.reply r
      where r.document_id = p_document_id
        and r.id not in (select public.readable_replies()));
$$;
revoke execute on function public.holds_hidden_row from public, anon, authenticated;

create or replace function public.can_read_object(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select case
      when l.level is null then false
      when l.level = 'full' then true
      else exists (
          select 1 from public.document d
          where d.project_id = p.id and d.storage_path = p_name and public.can_read_document(d.id)
            and (l.level <> 'limited' or not public.holds_hidden_row(d.id))
        )
        or (l.level = 'limited' and exists (
          select 1 from public.comment c
          where c.project_id = p.id and c.snapshot_path = p_name
            and public.in_scope(p.id, c.work_package_id)
            and public.can_read_document(c.document_id)
        ))
        or (l.level = 'external' and exists (
          select 1 from public.comment c
          where c.project_id = p.id and c.snapshot_path = p_name
            and c.id in (select public.external_remarks())
        ))
        or exists (
          select 1 from public.intake_file i
          where i.project_id = p.id and p.id::text || '/' || i.sha256 = p_name
            and public.can_read_intake(p.id, i.work_package_ids)
        )
        or exists (
          select 1 from public.index_file f
          where f.project_id = p.id and f.storage_path = p_name
            and f.entry_id in (select public.readable_entries())
        )
    end
    from public.project p
    cross join lateral (select public.access_level(p.id) as level) l
    where p.id::text = (storage.foldername(p_name))[1]
  ), false);
$$;

-- A staged file nobody confirmed is purged with its bytes. The same bytes may be a design
-- office's deposit that no document reads yet: they stay.
create or replace function public.intake_expired_objects(p_older_than interval default '48 hours')
returns setof text
language sql stable set search_path = '' as $$
  select distinct o.name
  from public.intake_file i
  join storage.objects o
    on o.bucket_id = 'documents' and o.name = i.project_id::text || '/' || i.sha256
  where i.created_at < now() - p_older_than
    and not exists (
      select 1 from public.document d
      where d.project_id = i.project_id and (d.sha256 = i.sha256 or d.storage_path = o.name)
    )
    and not exists (select 1 from public.index_file f where f.storage_path = o.name)
    and not exists (
      select 1 from public.intake_file y
      where y.project_id = i.project_id and y.sha256 = i.sha256
        and y.created_at >= now() - p_older_than
    );
$$;

-- 9. A scope rule that named a variable that does not exist ---------------------------------------
-- require_scope_of('baseline_finding', id) raised "column p_subject_id does not exist": feedback
-- on a finding of the baseline review failed for everyone. Only that word changes.
do $$
declare
  v_definition text := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
begin
  if position('where f.id = p_subject_id' in v_definition) = 0 then
    raise exception 'require_scope_of no longer holds the line this migration corrects';
  end if;
  execute replace(v_definition, 'where f.id = p_subject_id', 'where f.id = p_id');
end;
$$;
