-- Stores a comment source, its comments and its reconciliation in one transaction, with the
-- caller's rights (invariant 5: the counts and the skipped entries are kept with the document).
create function public.import_comments(
  p_project_id uuid,
  p_type public.document_type,
  p_file_name text,
  p_sha256 text,
  p_storage_path text,
  p_source_entry_count integer,
  p_skipped_entries jsonb,
  p_comments jsonb
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_document_id uuid;
  v_created integer;
begin
  if p_type = 'specification' then
    raise exception 'a specification is not a comment source'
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
    author, bcf_status, bcf_type, snapshot_path, model_file, element_ids
  )
  select p_project_id, v_document_id, c.ordinal, c.anchor, c.original_text, c.reviewed_document,
    c.item_mark, c.author, c.bcf_status, c.bcf_type, c.snapshot_path, c.model_file, c.element_ids
  from jsonb_to_recordset(p_comments) as c(
    ordinal integer, anchor jsonb, original_text text, reviewed_document text, item_mark text,
    author text, bcf_status text, bcf_type text, snapshot_path text, model_file text,
    element_ids text[]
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
grant execute on function public.import_comments to authenticated;
