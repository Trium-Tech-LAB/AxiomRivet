-- R10 review, finding 5: record_index_event compared the approver with the latest checker of the
-- index only. An index returned at approval and redrafted under the same name is verified again,
-- possibly by someone else, and the first checker could then approve it. Whoever verified any
-- draft of an index does not approve it, nor return it at approval; checked on the row itself.
create function public.register_approver_not_checker() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind in ('approved', 'approval_returned') and exists (
    select 1 from public.register_index_event v
    where v.entry_id = new.entry_id and v.index_label = new.index_label and v.kind = 'verified'
      and v.author_id = new.author_id
  ) then
    raise exception 'the checker of an index does not approve it' using errcode = 'AR002';
  end if;
  return new;
end;
$$;
create trigger register_approver_not_checker before insert on public.register_index_event
for each row execute function public.register_approver_not_checker();
revoke execute on function public.register_approver_not_checker from public, anon, authenticated;
