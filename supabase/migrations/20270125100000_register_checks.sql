-- Audit lot 4 (J7): the register and the checks were two circuits without a link. The register
-- could mark "verified" then "approved" a calculation note one of whose checks showed a gap,
-- with no derogation anywhere.
--
-- A calculation note read by the tool has one deliverable (deliverable.note_document_id), whose
-- checks carry the results. The approval of its index in the register is now refused while one
-- of those checks shows a gap or is to run again, unless the three-stage circuit approved that
-- very content: the latest revision of the deliverable is approved and the deliverable has not
-- changed since (its derogations and its fire safety acknowledgement were given there).
--
-- Adversarial review (expert) before merge, fixed here: a gap set aside as not applicable by one
-- person opened the approval; a revision approved in the checks' circuit also let through a
-- result to run again since; the file of an earlier deposit under the same index kept counting;
-- the entry's screen computed every check of the project.

-- The files of a calculation note that count at an index: the one last deposited there (a returned
-- index may be deposited again under the same label, and its earlier file is no longer the note),
-- or every file read at that index when none was deposited through the register.
create function public.index_note_documents(p_entry_id uuid, p_index text) returns setof uuid
language sql stable security definer set search_path = '' rows 2 as $$
  select d.id
  from public.document d
  left join lateral (
    select f.sha256 from public.index_file f
    join public.register_index_event v on v.id = f.event_id
    where f.entry_id = p_entry_id and f.index_label = p_index
    order by v.seq desc limit 1
  ) latest on true
  where d.register_entry_id = p_entry_id and d.index_label = p_index
    and d.type = 'execution_document'
    and (latest.sha256 is null or d.sha256 = latest.sha256);
$$;
revoke execute on function public.index_note_documents from public, anon, authenticated;

-- What of a check stands in the way of an approval, as it reads now: `run_again` for a result to
-- run again, `gap` for a gap (shown as such, or as a possible gap under a fire safety rule that is
-- not validated), else nothing. A check a person set aside as not applicable is judged on the
-- computed result beneath: its gap, or a rule revised since, still stands, as in the checks' own
-- circuit (blocking_results), where a derogation and a second person accept it. A check never
-- run, a result too close to decide and a fire safety result on which nothing is stated do not
-- stand in the way: the entry shows them, a person weighs them. Not exposed: no caller's scope.
create function public.check_approval_hold(p_check_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
      when public.result_stale(r.id) or (r.state = 'not_applicable'
        and public.rule_superseded(k.rule, k.rule_version)) then 'run_again'
      when public.displayed_result_state(r.check_id, r.state::text, r.rule, r.rule_version,
          r.requirement_version_id) in ('violated', 'possible_gap')
        or (r.state = 'not_applicable' and k.id is not null
          and public.displayed_result_state(k.check_id, k.state::text, k.rule, k.rule_version,
            k.requirement_version_id) in ('violated', 'possible_gap')) then 'gap'
    end
  from (
    select x.* from public.check_result x
    where x.check_id = p_check_id order by x.seq desc limit 1
  ) r
  left join lateral (
    select y.* from public.check_result y
    where r.state = 'not_applicable' and y.check_id = r.check_id and y.seq < r.seq
      and y.state <> 'not_applicable'
    order by y.seq desc limit 1
  ) k on true;
$$;
revoke execute on function public.check_approval_hold from public, anon, authenticated;

-- The checks that stand in the way of the approval of an index of a calculation note. A gap no
-- longer does once the three-stage circuit approved that very content (the deliverable's latest
-- revision is approved and nothing changed since); a result to run again always does: the
-- circuit approved it as it read then. The checks of the note are listed first (`materialized`):
-- the costly reading of each is never pushed down to every check of the deployment.
create function public.note_blocking_checks(p_entry_id uuid, p_index text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  with checks as materialized (
    select c.id, d.id as deliverable_id, public.check_approval_hold(c.id) as hold
    from public.index_note_documents(p_entry_id, p_index) x
    join public.deliverable d on d.note_document_id = x
    join public.rule_check c on c.deliverable_id = d.id
  )
  select k.id
  from checks k
  where k.hold = 'run_again'
    or (k.hold = 'gap' and not coalesce((
      select s.stage = 'approved' and public.revision_fresh(r)
      from public.revision r join public.revision_stage s on s.revision_id = r.id
      where r.deliverable_id = k.deliverable_id order by r.seq desc limit 1
    ), false));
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
 * The checks of the calculation notes of a register entry, counted per index by the state they
 * show now, with those that stand in the way of the approval of that index: the entry's screen
 * says what the guard above will say. Only the checks the caller reads (reads_check), each state
 * as it is displayed to it (shown_result); the checks of that entry alone are computed.
 */
create function public.entry_check_states(p_entry_id uuid)
returns table (index_label text, state text, checks integer, blocking integer)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  with notes as materialized (
    select x.id, x.index_label from public.document x
    where x.register_entry_id = p_entry_id and x.type = 'execution_document'
      and x.index_label is not null
  ),
  -- The checks of the entry first, then what is read of each: nothing costly is pushed down to
  -- every check of the deployment.
  checks as materialized (
    select n.index_label, c.id
    from notes n
    join public.deliverable d on d.note_document_id = n.id
    join public.rule_check c on c.deliverable_id = d.id
  ),
  -- Once per index, not once per check.
  blocking as materialized (
    select i.index_label, b as check_id
    from (select distinct n.index_label from notes n) i
    cross join lateral public.note_blocking_checks(p_entry_id, i.index_label) b
  )
  select c.index_label,
    case
      when r.id is null then 'not_run'
      when t.stale then 'to_revalidate'
      else s.displayed_state
    end,
    count(*)::integer,
    (count(*) filter (where exists (
      select 1 from blocking b where b.index_label = c.index_label and b.check_id = c.id)))::integer
  from checks c
  left join lateral (
    select y.id from public.check_result y where y.check_id = c.id order by y.seq desc limit 1
  ) r on true
  cross join lateral (
    -- `offset 0`: once for the row, not once for each reference.
    select r.id is not null and public.result_stale(r.id) as stale offset 0
  ) t
  left join lateral public.shown_result(r.id) s on true
  where public.reads_check(c.id)
  group by 1, 2;
$$;
revoke execute on function public.entry_check_states from public, anon;
grant execute on function public.entry_check_states to authenticated;
