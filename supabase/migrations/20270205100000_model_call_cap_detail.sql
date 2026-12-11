-- The refusal of the monthly call cap says how many calls the deployment made this month and what
-- the cap is, so a screen can explain that the cap counts every call of the deployment (every
-- function, project and account) and not only the caller's own questions. Same body otherwise:
-- the cap of the latest settings, the count since the start of the UTC month, under one lock.
create or replace function public.record_model_call(p_task public.model_task, p_model text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_cap integer;
  v_used bigint;
begin
  perform pg_advisory_xact_lock(726175);
  select s.monthly_call_cap into v_cap from public.model_settings s order by s.seq desc limit 1;
  if v_cap is not null then
    select count(*) into v_used from public.model_call c
    where c.created_at >= public.model_call_month();
    if v_used >= v_cap then
      raise exception 'monthly call cap of % reached', v_cap using errcode = 'AR010',
        detail = jsonb_build_object('cap', v_cap, 'used', v_used)::text;
    end if;
  end if;
  insert into public.model_call (task, model) values (p_task, p_model);
end;
$$;

-- create or replace keeps the privileges; restated so the file reads alone.
revoke execute on function public.record_model_call from public, anon, authenticated, service_role;
grant execute on function public.record_model_call to service_role;
