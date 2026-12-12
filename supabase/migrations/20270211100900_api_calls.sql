-- R123 (docs/ROADMAP.md, "Reverse questions and the code-mode API", 1.11): the API's call log, its
-- limits and what the administrator screen reads.
--
-- One row per call that carries a live token (`api_call`, written when the call starts, under the
-- token's own session) and its outcome (`api_call_end`, written by the server's client when it
-- answers, so a token revoked during the call keeps its status). Never the content: the operation's
-- name, the project id of the path, counts and times only. The log is not part of the audit chain
-- (one global lock per audited row, and a call is not a change); the limits and the tokens are.
--
-- Limits, set by a deployment administrator (defaults 120 and 100):
--   - per token, calls per minute (both scopes): the next call is refused with the seconds until
--     the window has room;
--   - per person, analyses per UTC day: calls of the scope `analyse`, and reads that called the
--     deployment's model (a search while the reformulation is on). Counted per person across all
--     their tokens, live or not, so revoking and creating a token does not reset the day. Past the
--     cap an analysis is refused until midnight UTC; a search runs without its reformulation.
-- A refused call is logged too, up to ten per token and minute: a program that ignores
-- `Retry-After` is refused beyond that without a row, so the log stays bounded.
--
-- Error codes: 42501 refusal.

-- 1. The limits ---------------------------------------------------------------------------------

create table public.api_limit (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  calls_per_minute integer not null check (calls_per_minute between 1 and 10000),
  analyses_per_day integer not null check (analyses_per_day between 0 and 100000),
  operator_name text not null check (char_length(btrim(operator_name)) between 1 and 200),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

-- 2. The log ------------------------------------------------------------------------------------

-- `operation` is the endpoint's operationId (letters only, checked), `project_id` the id in the
-- path as the caller wrote it: no foreign key, so that the log tells nothing of which ids exist.
create table public.api_call (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  token_id uuid not null references public.api_token (id),
  user_id uuid not null references auth.users (id),
  operation text not null check (operation ~ '^[A-Za-z]{1,40}$'),
  scope public.api_scope not null,
  project_id uuid,
  refused text check (refused in ('rate', 'daily')),
  started_at timestamptz not null default clock_timestamp()
);
create index api_call_token_idx on public.api_call (token_id, started_at) where refused is null;
create index api_call_user_idx on public.api_call (user_id, started_at) where refused is null;
-- The day's analyses of a person, and the screen's list of a person's calls.
create index api_call_analyse_idx on public.api_call (user_id, started_at)
  where scope = 'analyse' and refused is null;
create index api_call_user_seq_idx on public.api_call (user_id, seq desc);
create index api_call_refused_idx on public.api_call (token_id, started_at)
  where refused is not null;

create table public.api_call_end (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  call_id uuid not null unique references public.api_call (id),
  status smallint not null check (status between 100 and 599),
  items integer not null check (items >= 0),
  model_calls integer not null check (model_calls >= 0),
  response_bytes integer not null check (response_bytes >= 0),
  duration_ms integer not null check (duration_ms >= 0),
  ended_at timestamptz not null default clock_timestamp()
);

-- A read's model call, recorded before it is made and only within the person's day: the daily cap
-- binds reads at the moment they spend, whatever becomes of the call's end.
create table public.api_call_model (
  seq bigint generated always as identity primary key,
  call_id uuid not null references public.api_call (id),
  user_id uuid not null references auth.users (id),
  spent_at timestamptz not null default clock_timestamp()
);
create index api_call_model_user_idx on public.api_call_model (user_id, spent_at);

do $$
declare
  v_table text;
begin
  foreach v_table in array array['api_limit', 'api_call', 'api_call_end', 'api_call_model'] loop
    execute format('create trigger %I before update on public.%I for each row execute function '
      'public.refuse_update()', v_table || '_refuse_update', v_table);
    execute format('create trigger %I before delete on public.%I for each row execute function '
      'public.audit_refuse_delete()', v_table || '_refuse_delete', v_table);
    execute format('create trigger %I before truncate on public.%I for each statement execute '
      'function public.refuse_truncate()', v_table || '_refuse_truncate', v_table);
    -- Read and written only through the functions below: no policy opens them to a client.
    execute format('alter table public.%I enable row level security', v_table);
    execute format('create policy second_factor on public.%I as restrictive for all to '
      'authenticated using ((select public.require_aal2())) with check ((select '
      'public.require_aal2()))', v_table);
    execute format('revoke all on public.%I from anon, authenticated, service_role', v_table);
    execute format('revoke all on sequence public.%I_seq_seq from anon, authenticated, '
      'service_role', v_table);
  end loop;
end;
$$;
-- Every project_id table carries the token's projects (migration 20270211100700).
create policy api_projects on public.api_call as restrictive for all
  using ((select not public.is_api_session()) or public.api_reaches(project_id))
  with check ((select not public.is_api_session()) or public.api_reaches(project_id));
-- The limits are a deployment setting: in the audit chain. The log is not.
create trigger audit after insert on public.api_limit for each row
  execute function public.audit_row();

/** The limits in force: the latest row, else the defaults. */
create function public.api_limits(out calls_per_minute integer, out analyses_per_day integer)
language sql stable security definer set search_path = '' as $$
  select coalesce((select l.calls_per_minute from public.api_limit l order by l.seq desc limit 1),
      120),
    coalesce((select l.analyses_per_day from public.api_limit l order by l.seq desc limit 1), 100);
$$;
revoke execute on function public.api_limits() from public, anon, authenticated, service_role;
grant execute on function public.api_limits() to authenticated, service_role;

/** A deployment administrator sets the limits, under a name; never from an API session. */
create function public.set_api_limits(
  p_calls_per_minute integer, p_analyses_per_day integer, p_operator_name text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if public.is_api_session() then
    raise exception 'not from an API session' using errcode = 'insufficient_privilege';
  end if;
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'the API limits are set by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  insert into public.api_limit (calls_per_minute, analyses_per_day, operator_name, created_by)
  values (p_calls_per_minute, p_analyses_per_day, btrim(p_operator_name), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.set_api_limits(integer, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_api_limits(integer, integer, text) to authenticated;

-- 3. A call starts, spends and ends -------------------------------------------------------------

/**
 * A person's units of the day so far, counted up to the cap: the calls of the `analyse` scope by a
 * token that holds it (one refused 403 for lack of it spends nothing), and the reads' model calls.
 * Not exposed: called by the functions below.
 */
create function public.api_day_used(p_user uuid, p_day timestamptz, p_daily integer)
returns integer language sql stable set search_path = '' as $$
  select (select count(*) from (
      select 1 from public.api_call c join public.api_token t on t.id = c.token_id
      where c.user_id = p_user and c.scope = 'analyse' and c.refused is null
        and c.started_at >= p_day and 'analyse' = any (t.scopes)
      limit p_daily) a)::integer
    + (select count(*) from (
      select 1 from public.api_call_model m where m.user_id = p_user and m.spent_at >= p_day
      limit p_daily) m)::integer;
$$;
revoke execute on function public.api_day_used(uuid, timestamptz, integer)
  from public, anon, authenticated, service_role;

/**
 * A call starts: logged under the token of the session (the claim, never a parameter) and checked
 * against the limits. Returns the row's id (null for a refusal past ten a minute), the refusal and
 * its `Retry-After` in seconds, and whether the person may still spend a model call today (a
 * search past the cap runs without its reformulation). The daily cap binds an `analyse` call only
 * for a token that holds that scope: another is answered 403 by the router, logged, and counted by
 * the minute window alone.
 */
create function public.api_call_begin(p_operation text, p_scope public.api_scope, p_project_id uuid)
returns table (id uuid, refused text, retry_after integer, model_allowed boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_token uuid;
  v_user uuid := auth.uid();
  v_now timestamptz;
  v_minute integer;
  v_daily integer;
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

  -- The minute window, per token: full when the limit-th latest counted call is within it; it has
  -- room again when that call leaves it.
  select c.started_at into v_kth
  from public.api_call c
  where c.token_id = v_token and c.refused is null and c.started_at > v_now - interval '1 minute'
  order by c.started_at desc
  offset v_minute - 1 limit 1;
  -- The day, per person: analysis calls, and reads' model calls.
  v_day := date_trunc('day', v_now at time zone 'utc') at time zone 'utc';
  v_used := public.api_day_used(v_user, v_day, v_daily);

  if v_kth is not null then
    v_refused := 'rate';
    v_retry := greatest(1, ceil(extract(epoch from (v_kth + interval '1 minute' - v_now))))::integer;
  elsif p_scope = 'analyse' and public.api_session_analyses() and v_used >= v_daily then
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
  return query select v_id, v_refused, v_retry, v_refused is null and v_used < v_daily;
end;
$$;
revoke execute on function public.api_call_begin(text, public.api_scope, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.api_call_begin(text, public.api_scope, uuid) to authenticated;

/**
 * A read is about to call the model: recorded within the person's day, else refused (false). The
 * server's own client calls it, before each model call of a read; an analysis was counted at its
 * start. Under the same lock as the starts, so concurrent reads cannot overspend.
 */
create function public.api_call_spend(p_call_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_scope public.api_scope;
  v_refused text;
  v_now timestamptz;
  v_day timestamptz;
  v_daily integer;
begin
  perform public.require_aal2();
  if auth.uid() is not null then
    raise exception 'the server records a model call' using errcode = 'insufficient_privilege';
  end if;
  select c.user_id, c.scope, c.refused into v_user, v_scope, v_refused
  from public.api_call c where c.id = p_call_id;
  if v_user is null or v_refused is not null then
    return false;
  end if;
  if v_scope = 'analyse' then
    return true;
  end if;
  perform pg_advisory_xact_lock(726214, hashtext(v_user::text));
  v_now := clock_timestamp();
  v_day := date_trunc('day', v_now at time zone 'utc') at time zone 'utc';
  select l.analyses_per_day into v_daily from public.api_limits() l;
  if public.api_day_used(v_user, v_day, v_daily) >= v_daily then
    return false;
  end if;
  insert into public.api_call_model (call_id, user_id, spent_at) values (p_call_id, v_user, v_now);
  return true;
end;
$$;
revoke execute on function public.api_call_spend(uuid) from public, anon, authenticated, service_role;
grant execute on function public.api_call_spend(uuid) to service_role;

/** A call ends: its status and counts, written once by the server's own client. */
create function public.api_call_end(
  p_call_id uuid, p_status integer, p_items integer, p_model_calls integer,
  p_response_bytes integer, p_duration_ms integer
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if auth.uid() is not null then
    raise exception 'the server writes the end of a call' using errcode = 'insufficient_privilege';
  end if;
  insert into public.api_call_end (call_id, status, items, model_calls, response_bytes, duration_ms)
  values (p_call_id, p_status, p_items, p_model_calls, p_response_bytes, p_duration_ms);
end;
$$;
revoke execute on function public.api_call_end(uuid, integer, integer, integer, integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.api_call_end(uuid, integer, integer, integer, integer, integer)
  to service_role;

-- 4. What the screen reads ----------------------------------------------------------------------

/**
 * Calls, newest first: the person's own, or every call for a deployment administrator who asks
 * for all. Never from an API session. The project is its id only: an administrator may not read
 * that project, so its name is not resolved here.
 */
create function public.api_calls(p_all boolean default false, p_before bigint default null,
  p_limit integer default 100)
returns table (seq bigint, id uuid, started_at timestamptz, token_id uuid, token_prefix text,
  token_name text, user_id uuid, owner_name text, operation text, scope public.api_scope,
  project_id uuid, refused text, status smallint, items integer, model_calls integer,
  response_bytes integer, duration_ms integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid;
begin
  perform public.require_aal2();
  v_user := public.api_tokens_by_person();
  if p_all and not public.is_deployment_admin() then
    raise exception 'every call is listed for a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  return query
  select c.seq, c.id, c.started_at, c.token_id, t.prefix, t.name, c.user_id,
    case when p_all then coalesce(nullif(u.raw_user_meta_data ->> 'display_name', ''), u.email)
      else null end::text,
    c.operation, c.scope, c.project_id, c.refused, e.status, e.items, e.model_calls,
    e.response_bytes, e.duration_ms
  from public.api_call c
  join public.api_token t on t.id = c.token_id
  join auth.users u on u.id = c.user_id
  left join public.api_call_end e on e.call_id = c.id
  where (p_all or c.user_id = v_user) and (p_before is null or c.seq < p_before)
  order by c.seq desc
  limit least(greatest(coalesce(p_limit, 100), 1), 200);
end;
$$;
revoke execute on function public.api_calls(boolean, bigint, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.api_calls(boolean, bigint, integer) to authenticated;

-- 5. An API session writes its call's start ------------------------------------------------------

drop function if exists pg_temp.patch(text, text, text);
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

-- Besides reads and the two writes of R121: the start of its own call, whatever its scope.
select pg_temp.patch(
  'public.api_request_writes_allowed()',
  $o$  select current_setting('transaction_read_only') = 'on'
    or ($o$,
  $n$  select current_setting('transaction_read_only') = 'on'
    or (current_setting('request.method', true) = 'POST'
      and current_setting('request.path', true) = '/rpc/api_call_begin')
    or ($n$);

drop function pg_temp.patch(text, text, text);
