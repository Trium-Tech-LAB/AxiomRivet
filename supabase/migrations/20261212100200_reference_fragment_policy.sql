-- R17: the restrictive policy that hides a standard's fragments outside licensed_text looked up
-- regulations in the whole document table, under its own policies, for every read of fragment.
-- The CASE runs that lookup only for a fragment of a reference text, and a scalar sub-select
-- (never hashed into a scan of document) reads its one document by key.
drop policy fragment_reference_text on public.fragment;
create policy fragment_reference_text on public.fragment as restrictive for select
  to authenticated
  using (case
    when fragment.phase <> 'reference' then true
    when (select s.mode from public.reference_settings() s) = 'licensed_text' then true
    else coalesce((select d.piece_kind = 'regulation' from public.document d
      where d.id = fragment.document_id), false)
  end);

-- Same for shareable_kind, called for every document an external account may read: the settings
-- are read only for a reference kind.
create or replace function public.shareable_kind(p_type public.document_type,
  p_kind public.piece_kind)
returns boolean
language sql stable set search_path = '' as $$
  select p_type = 'specification' and p_kind not in ('ccap', 'dpgf')
    and case when public.is_reference_kind(p_kind)
      then coalesce((select s.external_party_reads from public.reference_settings() s), false)
      else true end;
$$;
