-- R10 review, finding 6: an index abandoned inside the house (returned at verification or approval,
-- then replaced by a later index) could come back once that later index was deposited, out of the
-- order the project manager sees. A drafted index is a name never used on the entry, or the
-- current index redrafted while it has not been deposited; checked on the row itself.
create function public.register_index_name_free() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_current text;
begin
  if new.kind <> 'drafted' then
    return new;
  end if;
  select v.index_label into v_current from public.register_index_event v
  where v.entry_id = new.entry_id and v.kind = 'drafted' order by v.seq desc limit 1;
  if exists (
    select 1 from public.register_index_event v
    where v.entry_id = new.entry_id and v.index_label = new.index_label
      and (new.index_label is distinct from v_current or v.kind = 'deposited')
  ) then
    raise exception 'index % of entry % was used before', new.index_label, new.entry_id
      using errcode = 'AR005';
  end if;
  return new;
end;
$$;
create trigger register_index_name_free before insert on public.register_index_event
for each row execute function public.register_index_name_free();
revoke execute on function public.register_index_name_free from public, anon, authenticated;
