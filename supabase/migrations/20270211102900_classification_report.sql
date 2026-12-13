-- R136: the anonymised report of what a server learned to classify. Off unless the operator sets
-- its own address (AXR_CLASSIFICATION_REPORT_URL, apart from the bug reports' address). A
-- deployment administrator prepares the report on Settings > Classification, reads exactly what it
-- holds, and chooses to send it to the project's site. What is about to leave is recorded first, so
-- that nothing leaves unrecorded, then what the site answered, as for bug reports
-- (20270201101600_bug_report_sent.sql). The body is built and checked by the server
-- (src/lib/intake/learning-report.ts): counts, kinds, origins, prompt versions, model names and
-- words of a public trade vocabulary only; the database keeps it as it left.

create table public.classification_report_sent (
  id bigint generated always as identity primary key,
  body jsonb not null check (jsonb_typeof(body) = 'object' and body ->> 'schema' = '1'
    and pg_column_size(body) <= 65536),
  sent_by uuid not null references auth.users (id),
  sent_at timestamptz not null default clock_timestamp()
);
create table public.classification_report_send_outcome (
  id bigint generated always as identity primary key,
  sent_id bigint not null unique references public.classification_report_sent (id),
  state text not null check (state in ('received', 'refused', 'unknown')),
  receipt text check (receipt ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  recorded_at timestamptz not null default clock_timestamp(),
  check ((state = 'received') = (receipt is not null))
);
do $$
declare
  t text;
begin
  foreach t in array array['classification_report_sent', 'classification_report_send_outcome']
  loop
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('alter table public.%1$s enable row level security', t);
    execute format('create policy second_factor on public.%1$s as restrictive for all
      to authenticated using ((select public.require_aal2()))
      with check ((select public.require_aal2()))', t);
    execute format('revoke all on public.%1$s from public, anon, authenticated, service_role', t);
  end loop;
end;
$$;
revoke all on sequence public.classification_report_sent_id_seq,
  public.classification_report_send_outcome_id_seq from public, anon, authenticated, service_role;

/** The guard of the report: a deployment administrator, never from an API session. */
create function public.require_report_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if public.is_api_session() or auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'the report is sent by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
end;
$$;
revoke execute on function public.require_report_admin()
  from public, anon, authenticated, service_role;

/**
 * Records a report exactly as it is about to leave, by a deployment administrator. One attempt in
 * flight at a time (23505 while an attempt of the last five minutes has no answer).
 */
create function public.begin_classification_report_send(p_body jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint;
begin
  perform public.require_aal2();
  perform public.require_report_admin();
  perform pg_advisory_xact_lock(726220);
  if exists (
    select 1 from public.classification_report_sent s
    where s.sent_at > clock_timestamp() - interval '5 minutes'
      and not exists (select 1 from public.classification_report_send_outcome o
        where o.sent_id = s.id)
  ) then
    raise exception 'a report is being sent' using errcode = 'unique_violation';
  end if;
  insert into public.classification_report_sent (body, sent_by) values (p_body, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** Records, once, what the site answered to an attempt, by the administrator who made it. */
create function public.end_classification_report_send(p_sent_id bigint, p_state text,
  p_receipt text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if auth.uid() is null or not exists (select 1 from public.classification_report_sent s
    where s.id = p_sent_id and s.sent_by = auth.uid()) then
    raise exception 'attempt not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.classification_report_send_outcome (sent_id, state, receipt)
  values (p_sent_id, p_state, p_receipt);
end;
$$;

/** The reports sent from this server, latest first, with what left and what the site answered. */
create function public.classification_reports_sent()
returns table (id bigint, body jsonb, sent_at timestamptz, state text, receipt text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  perform public.require_report_admin();
  return query
  select s.id, s.body, s.sent_at, o.state, o.receipt
  from public.classification_report_sent s
  left join public.classification_report_send_outcome o on o.sent_id = s.id
  order by s.id desc
  limit 50;
end;
$$;
revoke execute on function public.begin_classification_report_send(jsonb),
  public.end_classification_report_send(bigint, text, text),
  public.classification_reports_sent()
  from public, anon, authenticated, service_role;
grant execute on function public.begin_classification_report_send(jsonb),
  public.end_classification_report_send(bigint, text, text),
  public.classification_reports_sent()
  to authenticated;
