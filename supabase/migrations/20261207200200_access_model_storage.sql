-- R11, third part: Storage reads. A listing scans every object of the bucket, other projects'
-- included, and the policy of 20261207200100 called can_read_object on each object outside the
-- caller's full projects. Only the objects of a project where the caller is limited or external
-- now reach that call; the folder test is an immutable function of the name, run per row.
drop policy documents_select on storage.objects;
create policy documents_select on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (
    (storage.foldername(name))[1] in (select p::text from public.full_projects() p)
    or ((storage.foldername(name))[1] in (
        select p::text from public.limited_projects() p
        union all
        select p::text from public.external_projects() p)
      and public.can_read_object(name))));
