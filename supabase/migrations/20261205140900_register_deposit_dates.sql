-- R10 review, notes on record_index_event:
-- - the date of a deposit is not before the approval of its index, and may be today in Paris. The
--   lower bound is the approval's UTC day and the upper one the Paris day, both at least as wide as
--   the day the client or the server states (the form proposes the server's UTC day);
-- - the act locks its entry with `for no key update`: it changes no key of the entry, so the rows
--   that reference it are not blocked;
-- - the separation of checker and approver is now the trigger register_approver_not_checker.
-- Corrects two notes of 20261205140000: its AR002 separates the checker and the approver of one
-- index (nothing keeps a person holding both the producer and checker roles from verifying their
-- own draft), and the revoke on the service role in its section 11 covers the lifecycle rows only;
-- a person's sort is kept to that person by the trigger remark_sort_author.
-- One act of the lifecycle of an index, checked against the step the recorded rows derive.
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
  select * into v_entry from public.register_entry e where e.id = p_entry_id;
  perform public.require_role(v_entry.project_id, case
    when p_kind = 'drafted' then array['producer']
    when p_kind in ('verified', 'verification_returned') then array['checker']
    when p_kind in ('approved', 'approval_returned') then array['approver']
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
      when p_kind in ('verified', 'verification_returned') then 'verification'
      when p_kind in ('approved', 'approval_returned') then 'approval'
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
