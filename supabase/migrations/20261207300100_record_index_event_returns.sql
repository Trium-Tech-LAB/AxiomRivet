-- R12, backward compatibility: record_index_event takes returns again, as R10's callers send them,
-- and hands them to return_index, so a return still has one path (a return without remarks).
create or replace function public.record_index_event(
  p_entry_id uuid,
  p_kind public.index_event_kind,
  p_index text default null,
  p_occurred_on date default null,
  p_reason text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.register_entry;
  v_state public.register_entry_state;
  v_index text := btrim(p_index);
  v_expected text;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('register_entry', p_entry_id);
  if p_kind in ('verification_returned', 'approval_returned') then
    return public.return_index(p_entry_id, p_kind, p_reason);
  end if;
  select * into v_entry from public.register_entry e where e.id = p_entry_id;
  perform public.require_role(v_entry.project_id, case
    when p_kind = 'drafted' then array['producer']
    when p_kind = 'verified' then array['checker']
    when p_kind = 'approved' then array['approver']
    else array['producer', 'change_manager']
  end::public.project_role[]);
  -- One act at a time on an entry.
  perform 1 from public.register_entry e where e.id = p_entry_id for no key update;
  select * into v_state from public.register_entry_state s where s.entry_id = p_entry_id;

  if p_kind = 'drafted' then
    if v_state.step <> 'drafting' then
      raise exception 'entry % is not awaiting an index', p_entry_id using errcode = 'AR005';
    end if;
    if v_index is null or not public.clean_label(v_index, 50) then
      raise exception 'an index is named' using errcode = 'invalid_parameter_value';
    end if;
    -- An index that left the house never comes back under the same name.
    if exists (
      select 1 from public.register_index_event v
      where v.entry_id = p_entry_id and v.index_label = v_index and v.kind = 'deposited'
    ) or exists (
      select 1 from public.submission s
      where s.project_id = v_entry.project_id and s.document_code = v_entry.code
        and s.revision = v_index
    ) then
      raise exception 'index % of entry % was already deposited', v_index, p_entry_id
        using errcode = 'AR005';
    end if;
  else
    v_index := v_state.index_label;
    v_expected := case
      when p_kind = 'verified' then 'verification'
      when p_kind = 'approved' then 'approval'
      else 'deposit'
    end;
    if v_state.step is distinct from v_expected then
      raise exception 'entry % is at step %, not ready for %', p_entry_id, v_state.step, p_kind
        using errcode = 'AR005';
    end if;
  end if;

  if p_kind = 'deposited' then
    if p_occurred_on is null or p_occurred_on > (now() at time zone 'Europe/Paris')::date
       or p_occurred_on < (
         select (v.created_at at time zone 'UTC')::date from public.register_index_event v
         where v.entry_id = p_entry_id and v.index_label = v_index and v.kind = 'approved'
         order by v.seq desc limit 1
       ) then
      raise exception 'a deposit has its date, between its approval and today'
        using errcode = 'invalid_parameter_value';
    end if;
    -- The deposited index joins the revision chain of its code.
    insert into public.submission (project_id, document_code, revision, work_package_id)
    values (v_entry.project_id, v_entry.code, v_index, v_entry.work_package_id)
    on conflict (project_id, document_code, revision) do nothing;
  end if;

  insert into public.register_index_event (project_id, entry_id, index_label, kind, occurred_on,
    reason, author_id)
  values (v_entry.project_id, p_entry_id, v_index, p_kind,
    case when p_kind = 'deposited' then p_occurred_on end, nullif(btrim(p_reason), ''),
    auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
