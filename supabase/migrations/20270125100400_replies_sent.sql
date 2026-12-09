-- Audit lot 4 (J12): the "answered" states of a remark were not linked. After two hundred replies
-- validated and exported, the steering screens still counted two hundred open remarks, then
-- late ones. An export of the replies now proposes to record as answered the remarks it wrote a
-- validated reply for; a person confirms, once the sheet is sent. Nothing is recorded by the
-- export itself: the tool does not know that a file left.

/**
 * The remarks of a project the caller reads, or of one of its documents, whose reply a person
 * validated and whose follow-up is still open: what an export of the replies proposes to record
 * as answered. With the caller's rights.
 */
create function public.replies_to_record(p_project_id uuid, p_document_id uuid default null)
returns table (comment_id uuid)
language sql stable set search_path = '' as $$
  select c.id
  from public.comment c
  join public.current_assessment a on a.comment_id = c.id
  left join lateral (
    select s.status from public.remark_status s
    where s.comment_id = c.id order by s.seq desc limit 1
  ) st on true
  where c.project_id = p_project_id
    and (p_document_id is null or c.document_id = p_document_id)
    and a.status = 'validated' and btrim(a.proposed_reply) <> ''
    and coalesce(st.status, 'open') in ('open', 'reopened');
$$;
revoke execute on function public.replies_to_record from public, anon;
grant execute on function public.replies_to_record to authenticated;

/**
 * A person records as answered the remarks whose validated reply was sent: one inserted status
 * per remark, source `reply_sent`, as record_remark_status would write it one by one. A remark
 * the caller does not follow refuses the whole call; one that is no longer open, or whose reply
 * is no longer a validated one, is left as it is and not counted.
 */
create function public.record_replies_sent(p_comment_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_project uuid;
  v_current public.remark_follow_status;
  v_count integer := 0;
begin
  perform public.require_aal2();
  if coalesce(cardinality(p_comment_ids), 0) = 0 or cardinality(p_comment_ids) > 5000 then
    raise exception 'between 1 and 5000 remarks' using errcode = 'invalid_parameter_value';
  end if;
  -- In one order for every caller: two calls on the same remarks do not wait on each other.
  for v_id in select distinct i from unnest(p_comment_ids) i where i is not null order by i loop
    v_project := public.require_remark_follower(v_id);
    select s.status into v_current from public.remark_status s
    where s.comment_id = v_id order by s.seq desc limit 1;
    continue when coalesce(v_current, 'open') not in ('open', 'reopened');
    continue when not exists (
      select 1 from public.current_assessment a
      where a.comment_id = v_id and a.status = 'validated' and btrim(a.proposed_reply) <> ''
    );
    insert into public.remark_status (project_id, comment_id, status, source, decided_by)
    values (v_project, v_id, 'answered', 'reply_sent', auth.uid());
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke execute on function public.record_replies_sent from public, anon;
grant execute on function public.record_replies_sent to authenticated;
