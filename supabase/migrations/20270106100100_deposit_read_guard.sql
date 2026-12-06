-- Independent audit of 1.2 (2026-12-06), bug 2: an index of a calculation note that the design
-- office deposited with its file (R12, index_file) could be verified although the tool never read
-- that file, so with no inventory (R19). The deposit is now read from the register in one click
-- (the server imports the stored bytes as the execution document of that index, R15), and an
-- index of a calculation note deposited with a file is not verified until a note document of
-- that index is imported, then settled as before (require_note_settled). An index tracked without
-- any file stays as R19 left it (the tool reads nothing, BUILD-STATUS says so).

create or replace function public.note_verification_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_document uuid;
begin
  if new.kind <> 'verified' then
    return new;
  end if;
  if exists (
      select 1 from public.register_entry e
      join public.index_file f on f.entry_id = e.id and f.index_label = new.index_label
      where e.id = new.entry_id and e.kind = 'calculation_note')
    and not exists (
      select 1 from public.document d
      where d.register_entry_id = new.entry_id and d.index_label = new.index_label
        and d.type = 'execution_document') then
    raise exception 'the calculation note deposited at index % has not been read yet',
      new.index_label using errcode = 'AR070';
  end if;
  for v_document in
    select d.id from public.document d join public.register_entry e on e.id = d.register_entry_id
    where d.register_entry_id = new.entry_id and d.index_label = new.index_label
      and d.type = 'execution_document' and e.kind = 'calculation_note'
  loop
    perform public.require_note_settled(v_document);
  end loop;
  return new;
end;
$$;
