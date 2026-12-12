-- R121: the analysis endpoints of the code-mode API, and what an API session may write.
--
-- An outside model reaching the API through a person's token is that person's client, and it
-- never writes a validated status, a decision or a sending (ROADMAP R119-R124). The application's
-- guard (src/lib/api/guard.ts) keeps each endpoint to the relations it lists; the database holds
-- the same line on its own, whatever the application sends. An API session may:
--
--   - read: any statement in a read-only transaction (PostgREST runs GET, HEAD and a POST to a
--     stable or immutable function so; the database's own setting is read, not inferred);
--   - make the two writes of the analysis endpoints, and only with a token of scope `analyse`: a
--     question to the project assistant (an `assistant_exchange` row, R43, checked by its own
--     trigger) and a model proposal on a remark (`record_assessment`, origin `llm`, status
--     `proposed`, step 6). A check run's result is recorded by the server's own client after the
--     database prepared its snapshot under the person's rights (`prepare_check_run`, stable).
--
-- Anything else an API session writes is refused, on every table and in every function.
-- Where: `require_aal2()`, which every table's restrictive `second_factor` policy and the first
-- line of every security definer function call (catalog tests in second-factor-migration.test.ts,
-- access-model-migration.test.ts and api-analyse.test.ts). PostgREST tells the outermost request
-- in `request.method` and `request.path`, transaction-local settings it sets from the request.

-- Whether the token of this API session holds the scope `analyse`.
create function public.api_session_analyses() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select 'analyse' = any (t.scopes) from public.api_token t
    where t.id = nullif((select auth.jwt()) ->> 'axr_api_token', '')::uuid
  ), false);
$$;
revoke execute on function public.api_session_analyses() from public, anon;
grant execute on function public.api_session_analyses() to authenticated, service_role;

create function public.api_request_writes_allowed() returns boolean
language sql stable set search_path = '' as $$
  select current_setting('transaction_read_only') = 'on'
    or (current_setting('request.method', true) = 'POST'
      and current_setting('request.path', true) in ('/assistant_exchange', '/rpc/record_assessment')
      and public.api_session_analyses());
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

-- The one volatile function an account runs without require_aal2 (it is how a session reaches
-- aal2): an API session never claims a code.
select pg_temp.patch(
  'public.claim_totp_code(uuid, text)',
  $o$begin
  if not exists (
    select 1 from auth.mfa_factors f where f.id = p_factor_id and f.user_id = auth.uid()$o$,
  $n$begin
  if public.is_api_session() then
    raise exception 'an API session writes nothing here' using errcode = 'insufficient_privilege';
  end if;
  if not exists (
    select 1 from auth.mfa_factors f where f.id = p_factor_id and f.user_id = auth.uid()$n$);

drop function pg_temp.patch(text, text, text);
