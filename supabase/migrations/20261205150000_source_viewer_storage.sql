-- R8a, source viewer: a stored file is read with the same rule as the rows that cite it. Since the
-- roles of step 24 every member of a project reads its documents, fragments and staged files
-- (is_member), but the storage read policy of the first schema still allowed the owner only: a
-- checker opening a citation got nothing. Writes are unchanged (owner only, as before).

drop policy documents_select on storage.objects;
create policy documents_select on storage.objects for select to authenticated
  using (
    bucket_id = 'documents'
    and exists (
      select 1 from public.project p
      where p.id::text = (storage.foldername(objects.name))[1]
        and public.is_member(p.id)
    )
  );
