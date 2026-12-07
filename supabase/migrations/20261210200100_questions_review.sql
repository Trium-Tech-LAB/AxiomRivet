-- R14, expert review (20261210200000_questions.sql stays as applied).
--
-- M1  An account of a design office reads, answers and closes a question only when it reads the
--     entry or the cited piece the question is about: the scope rules of step 57 hold per account,
--     not per party. The policies of question and question_event say so, evaluated on every read
--     (a withdrawn share or an unlinked package hides the question again); answer_question and
--     close_question check it too. A question linked to an order stays read by every account of the
--     party, as the order itself is (R13).
-- M2  A question never cites a reference text (R17's phase `reference`): the function runs with
--     definer rights and would otherwise answer, through the substring check, on text that R17's
--     policy hides. Compared as text so that this migration runs before R17 too.
-- S1  The project access lock is taken before the caller's side is checked.
-- S2  On our side, only the roles that already deal with a design office (R12's remarks and rework,
--     R13's orders) ask, answer or close: administrator, change manager, producer, checker,
--     approver. Not management nor the compliance officer.

-- M1: policies --------------------------------------------------------------------------------------

drop policy question_select on public.question;
create policy question_select on public.question for select to authenticated
  using (project_id in (select public.full_projects())
    or (party_id in (select public.my_parties())
      and (entry_id is null or entry_id in (select public.readable_entries()))
      -- The fragment as the caller reads it, under fragment's own policies.
      and (fragment_id is null
        or exists (select 1 from public.fragment f where f.id = question.fragment_id))));

drop policy question_event_select on public.question_event;
create policy question_event_select on public.question_event for select to authenticated
  using (project_id in (select public.full_projects())
    or exists (select 1 from public.question q where q.id = question_event.question_id));

-- S2 ------------------------------------------------------------------------------------------------

create or replace function public.question_side_on(p_party_id uuid) returns public.question_side
language plpgsql stable security definer set search_path = '' as $$
declare
  v_party public.party;
  v_level text;
begin
  perform public.require_aal2();
  select y.* into v_party from public.party y where y.id = p_party_id;
  if v_party.id is not null and v_party.kind <> 'internal' then
    v_level := public.access_level(v_party.project_id);
    if v_level = 'external' and public.my_party(v_party.project_id) = p_party_id then
      return 'party';
    elsif v_level = 'full' then
      perform public.require_role(v_party.project_id, array['administrator', 'change_manager',
        'producer', 'checker', 'approver']::public.project_role[]);
      return 'contractor';
    end if;
  end if;
  raise exception 'only an account of the party or one of ours with every work package does this'
    using errcode = 'insufficient_privilege';
end;
$$;

-- M1: the caller's side of a question it reads --------------------------------------------------------

/**
 * The caller's side of the question, raising 42501 when it is not a side or, on the party's side,
 * does not read the entry or the cited piece the question is about.
 */
create function public.question_side_in_scope(p_question_id uuid) returns public.question_side
language plpgsql stable security definer set search_path = '' as $$
declare
  v_question public.question;
  v_side public.question_side;
begin
  perform public.require_aal2();
  select q.* into v_question from public.question q where q.id = p_question_id;
  v_side := public.question_side_on(v_question.party_id);
  if v_side = 'party' and not (
    (v_question.entry_id is null or public.can_read_entry(v_question.entry_id))
    and (v_question.fragment_id is null or public.can_read_document(
      (select f.document_id from public.fragment f where f.id = v_question.fragment_id)))
  ) then
    raise exception 'this account does not read what the question is about'
      using errcode = 'insufficient_privilege';
  end if;
  return v_side;
end;
$$;

-- M2, S1: asking --------------------------------------------------------------------------------------

create or replace function public.ask_question(
  p_party_id uuid,
  p_body text,
  p_due_on date,
  p_order_id uuid default null,
  p_entry_id uuid default null,
  p_fragment_id uuid default null,
  p_passage text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_side public.question_side;
  v_project uuid;
  v_document uuid;
  v_phase text;
  v_id uuid;
begin
  perform public.require_aal2();
  -- What the party reads must not change between the checks and the insert.
  select y.project_id into v_project from public.party y where y.id = p_party_id;
  perform public.lock_project_access(v_project);
  v_side := public.question_side_on(p_party_id);
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 8000 then
    raise exception 'a question has its text' using errcode = 'invalid_parameter_value';
  end if;
  if p_due_on is null or p_due_on < (now() at time zone 'Europe/Paris')::date then
    raise exception 'a due date is today or later' using errcode = 'invalid_parameter_value';
  end if;
  if num_nonnulls(p_order_id, p_entry_id, p_fragment_id) <> 1
     or (p_fragment_id is null) <> (p_passage is null) then
    raise exception 'a question links one order, one entry or one cited passage'
      using errcode = 'invalid_parameter_value';
  end if;

  if p_order_id is not null and not exists (
    select 1 from public.party_order o where o.id = p_order_id and o.party_id = p_party_id
  ) then
    raise exception 'order % is not to this party', p_order_id using errcode = 'AR030';
  end if;
  if p_entry_id is not null and not (
    exists (
      select 1 from public.register_entry r
      where r.id = p_entry_id and r.project_id = v_project
        and (select a.party_id from public.register_entry_party a
             where a.entry_id = r.id order by a.seq desc limit 1) is not distinct from p_party_id
        and exists (
          select 1 from public.member_work_package w
          join public.party_member m on m.project_id = w.project_id and m.user_id = w.user_id
          where w.project_id = r.project_id and w.work_package_id = r.work_package_id
            and m.party_id = p_party_id and m.revoked_at is null
        )
    )
    and (v_side = 'contractor' or public.can_read_entry(p_entry_id))
  ) then
    raise exception 'entry % is not produced by this party in a package it reads', p_entry_id
      using errcode = 'AR030';
  end if;
  if p_fragment_id is not null then
    select f.document_id, f.phase::text into v_document, v_phase from public.fragment f
    where f.id = p_fragment_id and f.project_id = v_project;
    -- Never a reference text (R17), before any comparison with its text.
    if v_document is null or v_phase = 'reference'
       or not public.party_reads_document(p_party_id, v_document)
       or not (v_side = 'contractor' or public.can_read_document(v_document)) then
      raise exception 'the party does not read the piece of fragment %', p_fragment_id
        using errcode = 'AR031';
    end if;
  end if;

  insert into public.question (project_id, party_id, asked_by, body, order_id, entry_id,
    fragment_id, passage, due_on, due_source, author_id)
  values (v_project, p_party_id, v_side, btrim(p_body), p_order_id, p_entry_id, p_fragment_id,
    p_passage, p_due_on, 'manual', auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- M1, S1: answering and closing ------------------------------------------------------------------------

create or replace function public.answer_question(p_question_id uuid, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_question public.question;
  v_id uuid;
begin
  perform public.require_aal2();
  select q.* into v_question from public.question q where q.id = p_question_id;
  perform public.lock_project_access(v_question.project_id);
  if public.question_side_in_scope(p_question_id) = v_question.asked_by then
    raise exception 'the other side answers a question' using errcode = 'insufficient_privilege';
  end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 8000 then
    raise exception 'an answer has its text' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.question_event e where e.question_id = p_question_id) then
    raise exception 'this question is answered or closed already' using errcode = 'AR060';
  end if;
  insert into public.question_event (project_id, party_id, question_id, status, body, author_id)
  values (v_question.project_id, v_question.party_id, p_question_id, 'answered', btrim(p_body),
    auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.close_question(p_question_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_question public.question;
  v_id uuid;
begin
  perform public.require_aal2();
  select q.* into v_question from public.question q where q.id = p_question_id;
  perform public.lock_project_access(v_question.project_id);
  if public.question_side_in_scope(p_question_id) <> v_question.asked_by then
    raise exception 'the side that asked closes a question' using errcode = 'insufficient_privilege';
  end if;
  if exists (
    select 1 from public.question_event e where e.question_id = p_question_id and e.status = 'closed'
  ) then
    raise exception 'this question is closed already' using errcode = 'AR060';
  end if;
  insert into public.question_event (project_id, party_id, question_id, status, author_id)
  values (v_question.project_id, v_question.party_id, p_question_id, 'closed', auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.question_side_in_scope from public, anon, authenticated;
