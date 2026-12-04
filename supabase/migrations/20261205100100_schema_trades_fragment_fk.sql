-- R6 fix: two foreign keys from fragment to document made the API's embedding of fragments in
-- documents ambiguous. The key with the phase implies the older one, which goes.
alter table public.fragment drop constraint fragment_document_id_project_id_fkey;
