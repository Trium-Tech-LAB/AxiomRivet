-- Bug reports sent to the project (maintainer, 2026-12-11; docs/DEPLOY.md, "Bug reports sent to
-- the project"). A bug report stays in the deployment's database. A project administrator may read
-- one, rewrite it, and send that reviewed text to the project's address, only where the operator set
-- one (AXR_BUG_REPORT_URL). Five fields leave the server: the application's version, the screen's
-- route pattern, the action, the reviewed comment and the interface language; nothing else of the
-- report, of the project or of any account.
--
-- What is sent is recorded BEFORE it leaves, so that nothing leaves unrecorded:
-- `bug_report_sent` holds each attempt, exactly as it is about to be sent, by whom and when;
-- `bug_report_send_outcome` holds, once, what the project's address answered: `received` with its
-- receipt, `refused` (an answer other than acceptance), or `unknown` (no answer: it may have been
-- received). An attempt without an outcome is in flight, or the server stopped during it. Both
-- tables are insert-only (invariant 6), written only through `begin_bug_report_send()` and
-- `end_bug_report_send()`, read by the administrators of the report's project, and enter the audit
-- chain.

-- The project's own rules for free text (site/src/reports.ts), kept by the database too: no e-mail
-- address, no identifier, no control, invisible, bidirectional, private-use or tag character. The
-- server applies the stricter Unicode check (src/lib/feedback/send.server.ts); this is its backstop.
create function public.bug_report_text_ok(p text)
returns boolean
language sql immutable parallel safe set search_path = '' as $$
  select p !~ '[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+'
     and p !~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
     and p !~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f­؀-؅؜۝܏ᅟᅠ᠎​-‏ -‮⁠-⁯ㅤ-︀-️﻿ﾠ￹-￻\U000e0000-\U000e007f\U000e0100-\U000e01ef\U000f0000-\U0010ffff]'
$$;

create table public.bug_report_sent (
  id bigint generated always as identity primary key,
  bug_report_id uuid not null references public.bug_report (id),
  project_id uuid not null references public.project (id) on delete cascade,
  app_version text not null
    check (app_version ~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(-(dev|alpha|beta|rc)(\.[0-9]{1,4})?)?$'),
  screen text not null check (screen ~ '^/[A-Za-z0-9_$./()-]{0,199}$'
    and screen !~ '(^|/)[0-9]+(/|$)' and public.bug_report_text_ok(screen)),
  action text not null check (char_length(action) <= 200 and public.bug_report_text_ok(action)),
  comment text not null
    check (char_length(btrim(comment)) between 1 and 2000 and public.bug_report_text_ok(comment)),
  locale text not null check (locale in ('fr', 'en')),
  sent_by uuid not null references auth.users (id),
  sent_at timestamptz not null default clock_timestamp()
);
create index bug_report_sent_report_idx on public.bug_report_sent (bug_report_id, id);
create index bug_report_sent_project_idx on public.bug_report_sent (project_id, id);

create table public.bug_report_send_outcome (
  id bigint generated always as identity primary key,
  sent_id bigint not null unique references public.bug_report_sent (id),
  project_id uuid not null references public.project (id) on delete cascade,
  state text not null check (state in ('received', 'refused', 'unknown')),
  -- The id the project's address answered with, only when it received the report.
  receipt text check (receipt ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  recorded_at timestamptz not null default clock_timestamp(),
  check ((state = 'received') = (receipt is not null))
);
create index bug_report_send_outcome_project_idx on public.bug_report_send_outcome (project_id, id);

create trigger audit after insert on public.bug_report_sent
for each row execute function public.audit_row();
create trigger bug_report_sent_refuse_update before update on public.bug_report_sent
for each row execute function public.refuse_update();
create trigger bug_report_sent_refuse_delete before delete on public.bug_report_sent
for each row execute function public.audit_refuse_delete();
create trigger bug_report_sent_refuse_truncate before truncate on public.bug_report_sent
for each statement execute function public.refuse_truncate();

create trigger audit after insert on public.bug_report_send_outcome
for each row execute function public.audit_row();
create trigger bug_report_send_outcome_refuse_update before update on public.bug_report_send_outcome
for each row execute function public.refuse_update();
create trigger bug_report_send_outcome_refuse_delete before delete on public.bug_report_send_outcome
for each row execute function public.audit_refuse_delete();
create trigger bug_report_send_outcome_refuse_truncate before truncate
on public.bug_report_send_outcome
for each statement execute function public.refuse_truncate();

revoke all on public.bug_report_sent, public.bug_report_send_outcome
  from public, anon, authenticated, service_role;
revoke all on sequence public.bug_report_sent_id_seq, public.bug_report_send_outcome_id_seq
  from public, anon, authenticated, service_role;
grant select on public.bug_report_sent, public.bug_report_send_outcome to authenticated;
alter table public.bug_report_sent enable row level security;
alter table public.bug_report_send_outcome enable row level security;
create policy second_factor on public.bug_report_sent as restrictive for all
to authenticated using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy second_factor on public.bug_report_send_outcome as restrictive for all
to authenticated using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy bug_report_sent_select on public.bug_report_sent for select to authenticated
  using (public.has_role(project_id, array['administrator']::public.project_role[]));
create policy bug_report_send_outcome_select on public.bug_report_send_outcome for select
  to authenticated
  using (public.has_role(project_id, array['administrator']::public.project_role[]));

-- Read by the project's administrators only, like the bug reports themselves (the policy of
-- 20261207200100_access_model_set_policies.sql, with these two tables added).
drop policy audit_event_select on public.audit_event;
create policy audit_event_select on public.audit_event for select to authenticated
  using (project_id in (select public.full_projects())
    and (table_name <> all (array['feedback', 'bug_report', 'feedback_triage', 'bug_report_sent',
        'bug_report_send_outcome'])
      or public.has_role(project_id, array['administrator']::public.project_role[])));

/**
 * Records what an administrator of a bug report's project is about to send to the project, before
 * it leaves, and returns the attempt's id. Refused (42501) for anyone else and for a report outside
 * a project. Refused (23505) once the project's address has received this report, or while an
 * attempt is in flight (no outcome, less than five minutes old: the server waits ten seconds at
 * most). After a refusal, no answer, or an attempt the server never finished, the report may be sent
 * again; each attempt stays recorded. The report's row is locked, so two administrators sending at
 * once are serialized and the second is refused.
 */
create function public.begin_bug_report_send(p_bug_report_id uuid, p_app_version text,
  p_screen text, p_action text, p_comment text, p_locale text)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id bigint;
begin
  perform public.require_aal2();
  select b.project_id into v_project from public.bug_report b where b.id = p_bug_report_id
  for update;
  if auth.uid() is null or v_project is null
     or not public.has_role(v_project, array['administrator']::public.project_role[]) then
    raise exception 'bug report not found' using errcode = 'insufficient_privilege';
  end if;
  if exists (
    select 1 from public.bug_report_sent s
    left join public.bug_report_send_outcome o on o.sent_id = s.id
    where s.bug_report_id = p_bug_report_id
      and (o.state = 'received'
        or (o.id is null and s.sent_at > clock_timestamp() - interval '5 minutes'))
  ) then
    raise exception 'bug report already sent or being sent' using errcode = 'unique_violation';
  end if;
  insert into public.bug_report_sent (bug_report_id, project_id, app_version, screen, action,
    comment, locale, sent_by)
  values (p_bug_report_id, v_project, p_app_version, p_screen, coalesce(p_action, ''),
    p_comment, p_locale, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * Records, once, what the project's address answered to an attempt, by the account that made it
 * (its role may have been withdrawn since: the answer is still recorded). Refused (42501) for
 * anyone else, (23505) for an attempt that already has its outcome.
 */
create function public.end_bug_report_send(p_sent_id bigint, p_state text,
  p_receipt text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
begin
  perform public.require_aal2();
  select s.project_id into v_project from public.bug_report_sent s
  where s.id = p_sent_id and s.sent_by = auth.uid();
  if auth.uid() is null or v_project is null then
    raise exception 'attempt not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.bug_report_send_outcome (sent_id, project_id, state, receipt)
  values (p_sent_id, v_project, p_state, p_receipt);
end;
$$;

revoke execute on function public.bug_report_text_ok(text)
  from public, anon, authenticated, service_role;
revoke execute on function public.begin_bug_report_send(uuid, text, text, text, text, text)
  from public, anon, authenticated, service_role;
revoke execute on function public.end_bug_report_send(bigint, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.begin_bug_report_send(uuid, text, text, text, text, text)
  to authenticated;
grant execute on function public.end_bug_report_send(bigint, text, text) to authenticated;
