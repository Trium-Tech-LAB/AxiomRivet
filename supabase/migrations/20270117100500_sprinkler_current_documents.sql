-- R68 review: the rows a report on the sprinkler reconciliation is checked against are those of
-- the CURRENT document of each register entry, as the screen reconciles them
-- (`currentDocuments` in src/lib/tags/tags.server.ts): per entry, the latest document imported at
-- the entry's current index (the latest index drafted), else its latest document. Before this,
-- rows of an earlier index of a revised schedule were still current here, so a person's report on
-- an installation the revision removed ("in the note, not in the schedule") was refused as not
-- found, although the screen lists it.

create function public.is_current_register_document(p_document uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select d.id = (
      select x.id from public.document x
      where x.register_entry_id = d.register_entry_id and x.type = 'execution_document'
      order by coalesce(x.index_label = (
          select v.index_label from public.register_index_event v
          where v.entry_id = d.register_entry_id and v.kind = 'drafted'
          order by v.seq desc limit 1), false) desc,
        x.imported_at desc, x.id desc
      limit 1)
    from public.document d
    where d.id = p_document and d.register_entry_id is not null
  ), false);
$$;

create or replace function public.sprinkler_current_rows(p_project uuid)
returns setof public.sprinkler_installation_row
language sql stable security definer set search_path = '' as $$
  select r.* from public.sprinkler_installation_row r
  where r.project_id = p_project and not r.withdrawn
    and public.can_read_document(r.document_id)
    and public.is_current_register_document(r.document_id)
    and not exists (select 1 from public.sprinkler_installation_row l
      where l.document_id = r.document_id and l.seq > r.seq
        and public.installation_key(l.installation) = public.installation_key(r.installation));
$$;

revoke execute on function public.is_current_register_document, public.sprinkler_current_rows
  from public, anon, authenticated;
