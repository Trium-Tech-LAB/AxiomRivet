-- R41 (step 50 of docs/PLAN-v3.md, extended by docs/ROADMAP.md): the steering view and its alerts.
-- Every figure of the view is the length of a list the caller reads through the policies already
-- in place (invoker reads and the scoped readers of earlier steps), so no new reader is added
-- here. The only new rows are the two windows a project sets: "due within N days" for remarks and
-- "out-of-scope flag older than N days with no change order" for the alerts. Insert-only, the
-- latest row applies, written by a person with full access who manages the project.

create table public.steering_setting (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  due_soon_days integer not null check (due_soon_days between 1 and 90),
  out_of_scope_days integer not null check (out_of_scope_days between 1 and 365),
  decided_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now()
);
create index steering_setting_idx on public.steering_setting (project_id, seq desc);

create trigger steering_setting_person before insert on public.steering_setting
  for each row execute function public.require_person_act();
create trigger steering_setting_refuse_update before update on public.steering_setting
  for each row execute function public.refuse_update();
create trigger steering_setting_refuse_delete before delete on public.steering_setting
  for each row execute function public.refuse_delete();
create trigger steering_setting_refuse_truncate before truncate on public.steering_setting
  for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.steering_setting
  for each row execute function public.audit_row();
alter table public.steering_setting enable row level security;
create policy second_factor on public.steering_setting as restrictive for all
  to authenticated using ((select public.require_aal2()))
  with check ((select public.require_aal2()));
revoke all on public.steering_setting from anon, authenticated;
grant select on public.steering_setting to authenticated;
revoke insert, update, delete, truncate on public.steering_setting from service_role;

-- Our accounts read the windows; an external party reads no steering.
create policy steering_setting_select on public.steering_setting for select to authenticated
  using (project_id in (select public.full_projects())
    or project_id in (select public.limited_projects()));

/** Sets both windows of the steering view; the refusal of require_duration_manager (R40). */
create function public.set_steering_setting(
  p_project_id uuid, p_due_soon_days integer, p_out_of_scope_days integer
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_duration_manager(p_project_id);
  insert into public.steering_setting (project_id, due_soon_days, out_of_scope_days, decided_by)
  values (p_project_id, p_due_soon_days, p_out_of_scope_days, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.set_steering_setting from public, anon;
grant execute on function public.set_steering_setting to authenticated;
