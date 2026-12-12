-- R121: the analysis endpoints of the code-mode API, and what an API session may write.
--
-- An outside model reaching the API through a person's token is that person's client, and it
-- never writes a validated status, a decision or a sending (ROADMAP R119-R124). The application's
-- guard (src/lib/api/guard.ts) keeps each endpoint to the relations it lists; the database holds
-- the same line on its own, whatever the application sends:
--
--   - a read (GET, HEAD) is a read: PostgREST runs it in a read-only transaction;
--   - a POST to a function that is stable or immutable is a read too (supabase-js calls read
--     functions by POST);
--   - the only writes are the three the analysis endpoints make: a question to the project
--     assistant (an `assistant_exchange` row, R43), a model proposal on a remark
--     (`record_assessment`, origin `llm`, status `proposed`, step 6), and a check run, whose result
--     the server's own client records after the database prepared its snapshot under the
--     person's rights (`prepare_check_run`, stable);
--   - anything else an API session writes is refused, on every table and in every function.
--
-- Where: `require_aal2()`, which every table's restrictive `second_factor` policy and the first
-- line of every security definer function call (catalog tests in second-factor-migration.test.ts
-- and access-model-migration.test.ts). PostgREST tells the outermost request in `request.method`
-- and `request.path`; a session that names neither writes nothing.

create function public.api_request_writes_allowed() returns boolean
language sql stable set search_path = '' as $$
  select case
    when current_setting('request.method', true) in ('GET', 'HEAD') then true
    when current_setting('request.method', true) is distinct from 'POST' then false
    when current_setting('request.path', true) in ('/assistant_exchange', '/rpc/record_assessment')
      then true
    when current_setting('request.path', true) !~ '^/rpc/[a-z0-9_]+$' then false
    else exists (
        select 1 from pg_catalog.pg_proc p
        where p.pronamespace = 'public'::regnamespace
          and p.proname = substr(current_setting('request.path', true), 6))
      and not exists (
        select 1 from pg_catalog.pg_proc p
        where p.pronamespace = 'public'::regnamespace
          and p.proname = substr(current_setting('request.path', true), 6)
          and p.provolatile = 'v')
  end;
$$;
revoke execute on function public.api_request_writes_allowed() from public, anon;
grant execute on function public.api_request_writes_allowed() to authenticated, service_role;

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

select pg_temp.patch(
  'public.require_aal2()',
  $o$    if not public.api_session_live() then
      raise exception 'the API token is not live' using errcode = 'insufficient_privilege';
    end if;$o$,
  $n$    if not public.api_session_live() then
      raise exception 'the API token is not live' using errcode = 'insufficient_privilege';
    end if;
    -- R121: an API session reads, and writes only what the analysis endpoints write.
    if not public.api_request_writes_allowed() then
      raise exception 'an API session writes nothing here' using errcode = 'insufficient_privilege';
    end if;$n$);

-- A model proposal, never a person's decision: through the API, record_assessment takes only the
-- rows the assistant's own model proposes (the function already refuses an `llm` row that is not
-- `proposed`).
select pg_temp.patch(
  'public.record_assessment(uuid, public.technical_merit, public.contract_status, text, public.assessment_origin, public.assessment_status, jsonb, text, text, text, text, uuid, integer, integer, uuid, integer)',
  $o$  perform public.require_aal2();
  -- Role, scope and the lock that serializes the writers of one remark.$o$,
  $n$  perform public.require_aal2();
  if public.is_api_session() and p_origin is distinct from 'llm' then
    raise exception 'an API session records only a model proposal'
      using errcode = 'insufficient_privilege';
  end if;
  -- Role, scope and the lock that serializes the writers of one remark.$n$);

drop function pg_temp.patch(text, text, text);
