-- Hardening of the revision chains after the adversarial review of step 12
-- (docs/reviews/expert-step-12-chains.md).

-- 1. Fields as the application validates them: trimmed, NFC, no control character, bounded. A
--    direct insert can no longer create look-alike codes ("DOC" and "DOC " or an NFD twin).
alter table public.submission
  add constraint submission_code_clean check (
    document_code = btrim(document_code) and document_code is nfc normalized
    and char_length(document_code) <= 200 and document_code !~ '[[:cntrl:]]'
  ),
  add constraint submission_revision_clean check (
    revision = btrim(revision) and revision is nfc normalized
    and char_length(revision) <= 50 and revision !~ '[[:cntrl:]]'
  );
alter table public.review_return
  add constraint review_return_code_clean check (
    review_code is null or (
      review_code = btrim(review_code) and review_code is nfc normalized
      and char_length(review_code) <= 50 and review_code !~ '[[:cntrl:]]'
    )
  );

-- 2. The trigger reads the document with the caller's rights: a document of another project is
--    invisible, so an unknown id and a foreign one give the same refusal (no existence oracle).
alter function public.review_return_of_annotated_pdf() security invoker;
revoke execute on function public.review_return_of_annotated_pdf() from public, anon, authenticated;

-- 3. A returned file and its attachment in one transaction: a file refused by the chain (its
--    revision already has a return) leaves no document and no comment behind.
create function public.import_review_return(
  p_project_id uuid,
  p_file_name text,
  p_sha256 text,
  p_storage_path text,
  p_source_entry_count integer,
  p_skipped_entries jsonb,
  p_comments jsonb,
  p_document_code text,
  p_revision text,
  p_review_code text default null,
  p_returned_on date default null
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_document_id uuid;
begin
  v_document_id := public.import_comments(
    p_project_id, 'annotated_pdf', p_file_name, p_sha256, p_storage_path, p_source_entry_count,
    p_skipped_entries, p_comments
  );
  perform public.attach_review_return(
    v_document_id, p_document_code, p_revision, p_review_code, p_returned_on
  );
  return v_document_id;
end;
$$;
revoke execute on function public.import_review_return from public, anon;
grant execute on function public.import_review_return to authenticated;
