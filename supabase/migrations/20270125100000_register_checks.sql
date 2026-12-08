-- Audit lot 4 (J7): the register and the checks were two circuits without a link. The register
-- could mark "verified" then "approved" a calculation note one of whose checks showed a gap,
-- with no derogation anywhere.
--
-- A calculation note read by the tool has one deliverable (deliverable.note_document_id), whose
-- checks carry the results. The approval of its index in the register is now refused while one
-- of those checks shows a gap or is to run again, unless the three-stage circuit approved that
-- very content: the latest revision of the deliverable is approved and the deliverable has not
-- changed since (its derogations and its fire safety acknowledgement were given there).

-- Whether a check stands in the way of an approval, as it reads now: a gap (shown as such, or
-- as a possible gap under a fire safety rule that is not validated), or a result to run again.
-- A check never run, a result too close to decide and a fire safety result on which nothing is
-- stated do not: the entry shows them, a person weighs them. Not exposed: no caller's scope.
create function public.check_blocks_approval(p_check_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select exists (select 1 from public.check_revalidation v where v.result_id = r.id)
      or public.result_stale(r.id)
      or public.displayed_result_state(r.check_id, r.state::text, r.rule, r.rule_version,
           r.requirement_version_id) in ('violated', 'possible_gap')
    from public.check_result r
    where r.check_id = p_check_id order by r.seq desc limit 1
  ), false);
$$;
revoke execute on function public.check_blocks_approval from public, anon, authenticated;

-- The checks that stand in the way of the approval of an index of a calculation note.
create function public.note_blocking_checks(p_entry_id uuid, p_index text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.id
  from public.document x
  join public.deliverable d on d.note_document_id = x.id
  join public.rule_check c on c.deliverable_id = d.id
  where x.register_entry_id = p_entry_id and x.index_label = p_index
    and x.type = 'execution_document'
    -- The three-stage circuit approved this very content.
    and not coalesce((
      select s.stage = 'approved' and public.revision_fresh(r)
      from public.revision r join public.revision_stage s on s.revision_id = r.id
      where r.deliverable_id = d.id order by r.seq desc limit 1
    ), false)
    and public.check_blocks_approval(c.id);
$$;
revoke execute on function public.note_blocking_checks from public, anon, authenticated;

create function public.note_approval_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_blocking integer;
begin
  if new.kind <> 'approved' or not exists (
    select 1 from public.register_entry e
    where e.id = new.entry_id and e.kind = 'calculation_note') then
    return new;
  end if;
  select count(*) into v_blocking
  from public.note_blocking_checks(new.entry_id, new.index_label);
  if v_blocking > 0 then
    raise exception 'the calculation note of index % has % checks that show a gap or are to run again',
      new.index_label, v_blocking using errcode = 'AR114';
  end if;
  return new;
end;
$$;
revoke execute on function public.note_approval_guard from public, anon, authenticated;
create trigger note_approval_guard before insert on public.register_index_event
for each row execute function public.note_approval_guard();

/**
 * The checks of each calculation note of the register, counted by the state they show now, for
 * the entry's screen. With the caller's rights: the checks and the notes it reads.
 */
create function public.entry_check_states(p_project_id uuid)
returns table (entry_id uuid, index_label text, deliverable_id uuid, state text, checks integer)
language sql stable set search_path = '' as $$
  select x.register_entry_id, x.index_label, d.id, coalesce(c.state, 'not_run'),
    count(*)::integer
  from public.checks_as_of(p_project_id) c
  join public.deliverable d on d.id = c.deliverable_id
  join public.document x on x.id = d.note_document_id
  where x.register_entry_id is not null and x.type = 'execution_document'
  group by x.register_entry_id, x.index_label, d.id, coalesce(c.state, 'not_run');
$$;
revoke execute on function public.entry_check_states from public, anon;
grant execute on function public.entry_check_states to authenticated;
