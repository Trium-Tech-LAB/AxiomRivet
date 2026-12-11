-- Bug reports sent to the project (maintainer, 2026-12-11; docs/DEPLOY.md, "Bug reports sent to
-- the project"). A bug report stays in the deployment's database. A project administrator may read
-- one, rewrite it, and send that reviewed text to the project's address, only where the operator set
-- one (AXR_BUG_REPORT_URL). Five fields leave the server: the application's version, the screen's
-- route pattern, the action, the reviewed comment and the interface language; nothing else of the
-- report, of the project or of any account.
--
-- `bug_report_sent`: what was sent, exactly, by whom and when, with the receipt the project gave.
-- One row per report, never updated (invariant 6), written only through `record_bug_report_sent()`
-- by an administrator of the report's project; read by that project's administrators. Each row
-- enters the audit chain.

create table public.bug_report_sent (
  id bigint generated always as identity primary key,
  bug_report_id uuid not null unique references public.bug_report (id),
  project_id uuid not null references public.project (id) on delete cascade,
  app_version text not null check (app_version ~ '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$'),
  screen text not null check (screen ~ '^/[A-Za-z0-9_$./()-]{0,199}$'),
  action text not null check (char_length(action) <= 200),
  comment text not null check (char_length(btrim(comment)) between 1 and 2000),
  locale text not null check (locale in ('fr', 'en')),
  -- The id the project's address answered with.
  receipt text not null check (receipt ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  sent_by uuid not null references auth.users (id),
  sent_at timestamptz not null default clock_timestamp()
);
create index bug_report_sent_project_idx on public.bug_report_sent (project_id, id);

create trigger audit after insert on public.bug_report_sent
for each row execute function public.audit_row();
create trigger bug_report_sent_refuse_update before update on public.bug_report_sent
for each row execute function public.refuse_update();
create trigger bug_report_sent_refuse_delete before delete on public.bug_report_sent
for each row execute function public.audit_refuse_delete();
create trigger bug_report_sent_refuse_truncate before truncate on public.bug_report_sent
for each statement execute function public.refuse_truncate();

revoke all on public.bug_report_sent from public, anon, authenticated, service_role;
revoke all on sequence public.bug_report_sent_id_seq from public, anon, authenticated, service_role;
grant select on public.bug_report_sent to authenticated;
alter table public.bug_report_sent enable row level security;
create policy second_factor on public.bug_report_sent as restrictive for all
to authenticated using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy bug_report_sent_select on public.bug_report_sent for select to authenticated
  using (public.has_role(project_id, array['administrator']::public.project_role[]));

-- Read by the project's administrators only, like the bug reports themselves (the policy of
-- 20261207200100_access_model_set_policies.sql, with this table added).
drop policy audit_event_select on public.audit_event;
create policy audit_event_select on public.audit_event for select to authenticated
  using (project_id in (select public.full_projects())
    and (table_name <> all (array['feedback', 'bug_report', 'feedback_triage', 'bug_report_sent'])
      or public.has_role(project_id, array['administrator']::public.project_role[])));

/**
 * Records what an administrator of a bug report's project sent to the project, after the project's
 * address accepted it. Refused for anyone else, for a report outside a project, and for a report
 * already sent.
 */
create function public.record_bug_report_sent(p_bug_report_id uuid, p_app_version text,
  p_screen text, p_action text, p_comment text, p_locale text, p_receipt text)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id bigint;
begin
  perform public.require_aal2();
  select b.project_id into v_project from public.bug_report b where b.id = p_bug_report_id;
  if auth.uid() is null or v_project is null
     or not public.has_role(v_project, array['administrator']::public.project_role[]) then
    raise exception 'bug report not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.bug_report_sent (bug_report_id, project_id, app_version, screen, action,
    comment, locale, receipt, sent_by)
  values (p_bug_report_id, v_project, p_app_version, p_screen, coalesce(p_action, ''),
    p_comment, p_locale, p_receipt, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.record_bug_report_sent(uuid, text, text, text, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_bug_report_sent(uuid, text, text, text, text, text, text)
  to authenticated;
