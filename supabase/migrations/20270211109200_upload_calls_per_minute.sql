-- The calls of uploads (scopes `upload` and `tender_upload`, R129, R137) get a per-minute budget of
-- their own, per token: fifteen times the deployment's calls per minute of R123 (1,800 by default,
-- 30 a second, above the rate of the fabricated push of M-upload on a local machine). Before, they
-- were counted in no minute window, so that a folder of many small files did not crawl under the
-- 120 calls of the other endpoints; they still do not count in that window, and the other calls do
-- not count in theirs. A call past the budget answers as a call past the other one: `rate`, with
-- the seconds until the window has room again.
--
-- There is still no daily limit on the calls of uploads (maintainer, 2026-12-13): the daily
-- limits of uploads stay the files and volume a person's batches declare (R129), checked when a
-- batch opens. The daily count of analyses is unchanged.

create or replace function public.api_call_begin(p_operation text, p_scope public.api_scope,
  p_project_id uuid)
returns table (id uuid, refused text, retry_after integer, model_allowed boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_token uuid;
  v_user uuid := auth.uid();
  v_now timestamptz;
  v_minute integer;
  v_daily integer;
  v_upload boolean := p_scope in ('upload', 'tender_upload');
  v_budget integer;
  v_kth timestamptz;
  v_day timestamptz;
  v_used integer;
  v_refused text;
  v_retry integer;
  v_id uuid;
begin
  perform public.require_aal2();
  if not public.is_api_session() or v_user is null then
    raise exception 'an API session only' using errcode = 'insufficient_privilege';
  end if;
  v_token := ((select auth.jwt()) ->> 'axr_api_token')::uuid;
  -- One person's calls are counted one at a time (read committed: each count below is a new
  -- statement, so it sees the rows committed by the call that held the lock before).
  perform pg_advisory_xact_lock(726214, hashtext(v_user::text));
  v_now := clock_timestamp();
  select l.calls_per_minute, l.analyses_per_day into v_minute, v_daily from public.api_limits() l;
  -- Uploads send a call per part and per file: their own budget, fifteen times the others'.
  v_budget := case when v_upload then v_minute * 15 else v_minute end;

  -- The minute window, per token and per budget: full when the budget-th latest counted call of
  -- the same budget is within it; it has room again when that call leaves it.
  select c.started_at into v_kth
  from public.api_call c
  where c.token_id = v_token and c.refused is null and c.started_at > v_now - interval '1 minute'
    and (c.scope in ('upload', 'tender_upload')) = v_upload
  order by c.started_at desc
  offset v_budget - 1 limit 1;
  -- The day, per person: analysis calls, and reads' model calls.
  v_day := date_trunc('day', v_now at time zone 'utc') at time zone 'utc';
  v_used := public.api_day_used(v_user, v_day, v_daily);

  if v_kth is not null then
    v_refused := 'rate';
    v_retry := greatest(1, ceil(extract(epoch from (v_kth + interval '1 minute' - v_now))))::integer;
  elsif p_scope = 'analyse' and public.api_session_analyses() and v_used >= v_daily
    and not public.deployment_admin_of(v_user) then
    v_refused := 'daily';
    v_retry := greatest(1, ceil(extract(epoch from (v_day + interval '1 day' - v_now))))::integer;
  end if;

  if v_refused is not null and (
    select count(*) from public.api_call c
    where c.token_id = v_token and c.refused is not null
      and c.started_at > v_now - interval '1 minute') >= 10 then
    return query select null::uuid, v_refused, v_retry, false;
    return;
  end if;
  insert into public.api_call (token_id, user_id, operation, scope, project_id, refused, started_at)
  values (v_token, v_user, p_operation, p_scope, p_project_id, v_refused, v_now)
  returning api_call.id into v_id;
  return query select v_id, v_refused, v_retry, v_refused is null
    and (v_used < v_daily or public.deployment_admin_of(v_user));
end;
$$;
