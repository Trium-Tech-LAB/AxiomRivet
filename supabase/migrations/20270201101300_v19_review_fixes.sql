-- Fixes from the GLM review of version 1.9 after its merge (R94, R96 and others): each function
-- is patched where it stands, the replaced text found exactly once, never copied whole.

create function pg_temp.patch(p_signature text, p_old text, p_new text)
returns void language plpgsql as $$
declare
  v_def text := pg_get_functiondef(p_signature::regprocedure);
begin
  if (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old) <> 1 then
    raise exception '%: expected the patched text once', p_signature;
  end if;
  execute replace(v_def, p_old, p_new);
end;
$$;

-- R94: after a reopen, the round starts again. A day stated for a sending or an answer is not
-- before the reopen, and the office reads "answer received" only for an answer of this round.
select pg_temp.patch(
  'public.record_pm_question_state(uuid, public.pm_question_status, date, text, uuid, text, date)',
  $old$    case when p_status = 'answered' then (
      select e.stated_on from public.pm_question_event e
      where e.question_id = p_question_id and e.status = 'sent' order by e.seq desc limit 1
    ) end
  ) into v_floor;$old$,
  $new$    case when p_status = 'answered' then (
      select e.stated_on from public.pm_question_event e
      where e.question_id = p_question_id and e.status = 'sent' order by e.seq desc limit 1
    ) end,
    -- The latest opening, the raise or a reopen: a round's days are not before it.
    case when p_status in ('sent', 'answered') then (
      select (e.created_at at time zone 'Europe/Paris')::date from public.pm_question_event e
      where e.question_id = p_question_id and e.status = 'open' order by e.seq desc limit 1
    ) end
  ) into v_floor;$new$);

select pg_temp.patch(
  'public.pm_relay_states(uuid)',
  $old$      select e.stated_on from public.pm_question_event e
      where e.question_id = p.id and e.status = 'answered' order by e.seq desc limit 1
    ) end$old$,
  $new$      select e.stated_on from public.pm_question_event e
      where e.question_id = p.id and e.status = 'answered'
        -- An answer of the current round: a closing after a reopen with no answer reads none.
        and e.seq > (select max(o.seq) from public.pm_question_event o
          where o.question_id = p.id and o.status = 'open')
      order by e.seq desc limit 1
    ) end$new$);

-- R96: the check input a line filled is read from its latest check outcome, not from a review
-- decision recorded after it.
select pg_temp.patch(
  'public.note_carry_sources(uuid)',
  $old$    where y.item_id = n.item_id order by y.seq desc limit 1$old$,
  $new$    where y.item_id = n.item_id and y.kind = 'check' order by y.seq desc limit 1$new$);

-- R96: a check is not offered to be set up again when one of its carried lines already has an
-- outcome on the new index: create_note_check and bind_note_item_input would refuse it (AR005).
select pg_temp.patch(
  'public.note_carry_check_reason(uuid, uuid)',
  $old$  if v_creator = 0 then
    return 'not_reproducible';
  end if;$old$,
  $new$  if v_creator = 0 then
    return 'not_reproducible';
  end if;
  if exists (
    select 1 from public.note_item_outcome o
    join public.note_item_carry c
      on c.document_id = p_document_id and c.earlier_item_id = o.item_id
    join public.note_item_outcome b on b.item_id = c.item_id
    where o.check_id = p_check_id and o.kind = 'check'
  ) then
    return 'not_reproducible';
  end if;$new$);

-- R96: the note's lock before its items', as carry_note_items takes them, so that no line is
-- carried between the reason computed here and the check set up, and the two cannot deadlock.
select pg_temp.patch(
  'public.set_up_carried_check(uuid, uuid)',
  $old$  -- The items of B first, in one order, as validated_note_item takes them before the note's lock.
  for v_item in$old$,
  $new$  -- The note's lock first, as carry_note_items takes it before the items'. validated_note_item
  -- takes an item's before the note's: a deadlock between those two is refused by the database.
  perform pg_advisory_xact_lock(hashtextextended('axr.note:' || p_document_id::text, 0));
  -- Then the items of B, in one order.
  for v_item in$new$);

-- R103: the 15-minute window after part 0's download has its own code, so that the server says
-- the window ran out instead of refusing the owner as if they had no right to archive.
select pg_temp.patch(
  'public.require_archive_reader(uuid)',
  $old$    raise exception 'part 0 of archive % was not downloaded', p_archive_id
      using errcode = 'insufficient_privilege';$old$,
  $new$    raise exception 'part 0 of archive % was not downloaded in the last 15 minutes', p_archive_id
      using errcode = 'AR233';$new$);
