-- Maintainer's decision (2026-12-07, "Exiger le fichier"): an index of a calculation note is never
-- verified without its file read and inventoried, whoever produced it. The guard of
-- 20270106100100 only held when a design office had deposited a file; an in-house index recorded
-- without its file reached verification and could be verified with nothing read. It now refuses
-- `verified` on any calculation note index with no execution document of that index.

create or replace function public.note_verification_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_document uuid;
  v_latest text;
  v_note boolean;
begin
  if new.kind <> 'verified' then
    return new;
  end if;
  v_note := exists (select 1 from public.register_entry e
    where e.id = new.entry_id and e.kind = 'calculation_note');
  if not v_note then
    return new;
  end if;
  -- The file last deposited at that index (a returned index may be deposited again under the
  -- same label): it is its bytes that must have been read, not those of an earlier deposit.
  select f.sha256 into v_latest
  from public.index_file f
  join public.register_index_event v on v.id = f.event_id
  where f.entry_id = new.entry_id and f.index_label = new.index_label
  order by v.seq desc limit 1;
  if v_latest is not null and not exists (
      select 1 from public.document d
      where d.register_entry_id = new.entry_id and d.index_label = new.index_label
        and d.type = 'execution_document' and d.sha256 = v_latest) then
    raise exception 'the calculation note deposited at index % has not been read yet',
      new.index_label using errcode = 'AR070';
  end if;
  -- No file at all (an in-house index recorded without it): nothing was read, nothing verified.
  if not exists (
      select 1 from public.document d
      where d.register_entry_id = new.entry_id and d.index_label = new.index_label
        and d.type = 'execution_document') then
    raise exception 'the calculation note of index % has no file read yet', new.index_label
      using errcode = 'AR070';
  end if;
  for v_document in
    select d.id from public.document d
    where d.register_entry_id = new.entry_id and d.index_label = new.index_label
      and d.type = 'execution_document'
  loop
    perform public.require_note_settled(v_document);
  end loop;
  return new;
end;
$$;
