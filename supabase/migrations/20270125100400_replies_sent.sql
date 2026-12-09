-- Audit lot 4 (J12): the "answered" states of a remark were not linked. After two hundred replies
-- validated and exported, the steering screens still counted two hundred open remarks, then
-- late ones. An export of the replies now proposes to record as answered the remarks it wrote a
-- validated reply for; a person confirms, once the sheet is sent. Nothing is recorded by the
-- export itself: the tool does not know that a file left.
--
-- Adversarial review (expert) before merge, fixed here: the source `reply_sent` could be written
-- one remark at a time without any validated reply; a call near its cap could not end within the
-- statement timeout and held the audit lock of the whole deployment meanwhile; a remark was
-- locked after the first insert, which could deadlock with another audited insert on it.

/**
 * The remarks of a project the caller reads, or of one of its documents, whose reply a person
 * validated and whose follow-up is still open: what an export of the replies proposes to record
 * as answered. With the caller's rights, and only to an account that records the follow-up of
 * remarks (the roles of require_remark_follower): another reader is proposed nothing.
 */
create function public.replies_to_record(p_project_id uuid, p_document_id uuid default null)
returns table (comment_id uuid)
language sql stable set search_path = '' as $$
  select c.id
  from public.comment c
  -- The latest assessment, as current_assessment reads it, one remark at a time.
  join lateral (
    select x.status, x.proposed_reply from public.assessment x
    where x.comment_id = c.id and x.run_id is null order by x.seq desc limit 1
  ) a on true
  left join lateral (
    select s.status from public.remark_status s
    where s.comment_id = c.id order by s.seq desc limit 1
  ) st on true
  where c.project_id = p_project_id
    and (p_document_id is null or c.document_id = p_document_id)
    and a.status = 'validated' and btrim(a.proposed_reply) <> ''
    and coalesce(st.status, 'open') in ('open', 'reopened')
    and (public.owns_project(p_project_id) or public.has_role(p_project_id,
      array['administrator', 'change_manager', 'checker', 'approver', 'producer']
        ::public.project_role[]));
$$;
revoke execute on function public.replies_to_record from public, anon;
grant execute on function public.replies_to_record to authenticated;

/**
 * A person records as answered the remarks whose validated reply was sent: one inserted status
 * per remark, source `reply_sent`. At most 500 remarks a call (the caller sends the rest in
 * further calls). A remark the caller does not follow refuses the whole call; one that is no
 * longer open, or whose reply is no longer a validated one, is left as it is and not counted.
 */
create function public.record_replies_sent(p_comment_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
  v_id uuid;
  v_count integer := 0;
begin
  perform public.require_aal2();
  select coalesce(array_agg(distinct i order by i), '{}') into v_ids
  from unnest(p_comment_ids) i where i is not null;
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 500 then
    raise exception 'between 1 and 500 remarks' using errcode = 'invalid_parameter_value';
  end if;
  -- First every right and every lock, in one order for every caller: nothing is inserted, and
  -- the audit lock is not held, while a remark is still to lock.
  foreach v_id in array v_ids loop
    perform public.require_remark_follower(v_id);
  end loop;
  insert into public.remark_status (project_id, comment_id, status, source, decided_by)
  select c.project_id, c.id, 'answered', 'reply_sent', auth.uid()
  from public.comment c
  join lateral (
    select x.status, x.proposed_reply from public.assessment x
    where x.comment_id = c.id and x.run_id is null order by x.seq desc limit 1
  ) a on true
  left join lateral (
    select s.status from public.remark_status s
    where s.comment_id = c.id order by s.seq desc limit 1
  ) st on true
  where c.id = any (v_ids)
    and a.status = 'validated' and btrim(a.proposed_reply) <> ''
    and coalesce(st.status, 'open') in ('open', 'reopened');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function public.record_replies_sent from public, anon;
grant execute on function public.record_replies_sent to authenticated;

-- The source `reply_sent` says that a validated reply was sent: only record_replies_sent, which
-- reads that reply, writes it.
create or replace function public.record_remark_status(p_comment_id uuid,
  p_status public.remark_follow_status, p_source public.remark_status_source,
  p_review_code text default null, p_source_document_id uuid default null,
  p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_current public.remark_follow_status;
  v_id uuid;
begin
  perform public.require_aal2();
  -- A reply sent is recorded for the remarks whose validated reply was sent, by
  -- record_replies_sent, which checks that reply: never as a free source here.
  if p_source = 'reply_sent' then
    raise exception 'a reply sent is recorded with the export of the validated replies'
      using errcode = 'check_violation';
  end if;
  v_project := public.require_remark_follower(p_comment_id);
  select s.status into v_current from public.remark_status s
  where s.comment_id = p_comment_id order by s.seq desc limit 1;
  if not ((v_current is null and p_status in ('open', 'answered', 'closed'))
      or (v_current in ('open', 'reopened') and p_status in ('answered', 'closed'))
      or (v_current = 'answered' and p_status in ('closed', 'reopened'))
      or (v_current = 'closed' and p_status = 'reopened')) then
    raise exception 'a remark % goes to answered, closed or reopened, not %',
      coalesce(v_current::text, 'open'), p_status using errcode = 'check_violation';
  end if;
  if p_source = 'meeting_minutes' and not exists (
    select 1 from public.document d
    where d.id = p_source_document_id and d.project_id = v_project and d.type = 'site_minutes'
      and public.can_read_document(d.id)
  ) then
    raise exception 'the source is minutes of the project' using errcode = 'check_violation';
  end if;
  insert into public.remark_status (project_id, comment_id, status, source, review_code,
    source_document_id, note, decided_by)
  values (v_project, p_comment_id, p_status, p_source,
    case when p_source = 'review_code' then nullif(btrim(p_review_code), '') end,
    case when p_source = 'meeting_minutes' then p_source_document_id end,
    nullif(btrim(p_note), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
