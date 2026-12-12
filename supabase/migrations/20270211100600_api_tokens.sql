-- R119 (docs/ROADMAP.md, "Reverse questions and the code-mode API", 1.11): the API switch, a
-- person's tokens and the sessions they open.
--
-- A deployment administrator turns the API on (off by default). A person then creates personal
-- tokens on their settings screen, right after signing in (and passing the second factor where it
-- is required): scopes `read` and `analyse`, an optional list of projects, at most 90 days. The
-- token is drawn here, shown once, and only its SHA-256 is stored.
--
-- The application never holds the database's signing secret (docs/DEPLOY.md, "How it reads"): a
-- separate signer process does (scripts/api-signer.ts). It sends the caller's token to
-- `api_token_resolve`, which answers only for a live token, and signs a one-minute session for the
-- token's person with the claim `axr_api_token`. Row-level security then decides every read as on
-- the screens. Such a session:
--   - never reads the tender file (`account_reads_tender` is false for it): the API exposes none;
--   - stops at once when the token is revoked, expires or the API is turned off
--     (`require_aal2`, which every policy and every definer function already calls); turning the
--     API off ends every token for good, so the switch is also a kill switch after a leak;
--   - cannot create, list or revoke tokens, nor switch the API.
--
-- Error codes: 42501 refusal; AR245 the API is off; AR246 no recent sign-in; AR247 a project the
-- person does not read, or too many; AR248 too many live tokens; AR249 the token is already
-- revoked.

-- 1. Whether the request is an API session ------------------------------------------------------

/** True when the request's token was signed for an API token (the claim `axr_api_token`). */
create function public.is_api_session() returns boolean
language sql stable set search_path = '' as $$
  select coalesce((select auth.jwt()) ? 'axr_api_token', false);
$$;
revoke execute on function public.is_api_session() from public, anon, authenticated, service_role;
grant execute on function public.is_api_session() to anon, authenticated, service_role;

-- 2. The deployment's switch ----------------------------------------------------------------------

create table public.api_setting (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  enabled boolean not null,
  operator_name text not null check (char_length(btrim(operator_name)) between 1 and 200),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

/** Whether the API is on: the latest row, off when none. */
create function public.api_enabled() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.enabled from public.api_setting s order by s.seq desc limit 1), false);
$$;
revoke execute on function public.api_enabled() from public, anon, authenticated, service_role;
grant execute on function public.api_enabled() to anon, authenticated, service_role;

/** A deployment administrator turns the API on or off, under a name; never from an API session. */
create function public.set_api_enabled(p_enabled boolean, p_operator_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if public.is_api_session() then
    raise exception 'not from an API session' using errcode = 'insufficient_privilege';
  end if;
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'the API is turned on by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  if p_enabled is null then
    raise exception 'on or off' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(726212);
  insert into public.api_setting (enabled, operator_name, created_by)
  values (p_enabled, btrim(p_operator_name), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.set_api_enabled(boolean, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_api_enabled(boolean, text) to authenticated;

-- 3. The tokens --------------------------------------------------------------------------------------

create type public.api_scope as enum ('read', 'analyse');

/** `read` always, each scope once. */
create function public.api_scopes_valid(p_scopes public.api_scope[]) returns boolean
language sql immutable set search_path = '' as $$
  select p_scopes is not null and 'read' = any (p_scopes)
    and array_position(p_scopes, null) is null
    and cardinality(p_scopes) = (select count(distinct s) from unnest(p_scopes) s);
$$;
revoke execute on function public.api_scopes_valid(public.api_scope[])
  from public, anon, authenticated, service_role;

-- Insert-only (invariant 6): a token is revoked by a row of its own. `hash` is the SHA-256 of the
-- whole token text; `prefix` its first characters after `axr_`, shown in lists so a person can
-- tell their tokens apart. `created_aal` is the level the person's session had when creating it.
create table public.api_token (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  user_id uuid not null references auth.users (id),
  name text not null check (char_length(btrim(name)) between 1 and 80 and name !~ '[\r\n\t]'),
  prefix text not null unique check (prefix ~ '^[A-Za-z0-9_-]{8}$'),
  hash bytea not null unique check (length(hash) = 32),
  scopes public.api_scope[] not null check (public.api_scopes_valid(scopes)),
  project_ids uuid[] check (project_ids is null or cardinality(project_ids) between 1 and 50),
  created_aal text not null check (created_aal in ('aal1', 'aal2')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  check (expires_at > created_at and expires_at <= created_at + interval '90 days')
);
create index api_token_user_idx on public.api_token (user_id, seq desc);

create table public.api_token_revocation (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  token_id uuid not null unique references public.api_token (id),
  revoked_by uuid not null references auth.users (id),
  by_admin boolean not null,
  revoked_at timestamptz not null default now()
);

do $$
declare
  v_table text;
begin
  foreach v_table in array array['api_setting', 'api_token', 'api_token_revocation'] loop
    execute format('create trigger %I before update on public.%I for each row execute function '
      'public.refuse_update()', v_table || '_refuse_update', v_table);
    execute format('create trigger %I before delete on public.%I for each row execute function '
      'public.audit_refuse_delete()', v_table || '_refuse_delete', v_table);
    execute format('create trigger %I before truncate on public.%I for each statement execute '
      'function public.refuse_truncate()', v_table || '_refuse_truncate', v_table);
    execute format('create trigger audit after insert on public.%I for each row execute function '
      'public.audit_row()', v_table);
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

/**
 * Whether one token opens a session now: the API on and not turned off since the token was
 * created, the token neither revoked nor expired, its
 * person neither removed nor banned, no action on their account since the token was created
 * (a disabled account or a reset second factor kills it), and, while the deployment requires a
 * second factor, a token created at that level by a person who still holds a verified factor.
 */
-- plpgsql, so that Auth's own tables are read only when called (as sign_in_mail_target).
create function public.api_token_live(p_token_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return public.api_enabled() and exists (
    select 1
    from public.api_token t
    join auth.users u on u.id = t.user_id
    where t.id = p_token_id
      and now() < t.expires_at
      -- Turning the API off ends every token for good: turning it on again revives none.
      and not exists (
        select 1 from public.api_setting s where not s.enabled and s.created_at >= t.created_at)
      and not exists (select 1 from public.api_token_revocation r where r.token_id = t.id)
      and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now())
      and not exists (
        select 1 from public.account_action a
        where a.user_id = t.user_id and a.created_at >= t.created_at)
      and (not public.second_factor_required() or (
        t.created_aal = 'aal2'
        and exists (
          select 1 from auth.mfa_factors f where f.user_id = t.user_id and f.status = 'verified')))
  );
end;
$$;
revoke execute on function public.api_token_live(uuid) from public, anon, authenticated, service_role;

/**
 * For an API session: whether its token is still live and belongs to the session's person. Read
 * by `require_aal2`, so a revocation or the switch turned off stops a session within its minute.
 */
create function public.api_session_live() returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_claim text := (select auth.jwt()) ->> 'axr_api_token';
begin
  if v_claim is null
    or v_claim !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return public.api_token_live(v_claim::uuid) and exists (
    select 1 from public.api_token t where t.id = v_claim::uuid and t.user_id = auth.uid());
end;
$$;
revoke execute on function public.api_session_live() from public, anon, authenticated, service_role;
grant execute on function public.api_session_live() to authenticated;

-- The choke point every policy and every definer function calls: an API session whose token is no
-- longer live is refused like a session without its second factor.
create or replace function public.require_aal2() returns boolean
language plpgsql stable set search_path = '' as $$
begin
  if auth.uid() is not null and (auth.jwt() ->> 'aal') is distinct from 'aal2'
    and public.second_factor_required() then
    raise exception 'a second factor is required' using errcode = 'insufficient_privilege';
  end if;
  -- Nested, not `and`: the second call is granted to `authenticated` only and must not run for
  -- the service role.
  if public.is_api_session() then
    if not public.api_session_live() then
      raise exception 'the API token is not live' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return true;
end;
$$;

/**
 * Whether the session signed in recently enough to create a token: within 15 minutes, by the
 * second factor while the deployment requires one, else by any sign-in method. Read from the
 * `amr` claim Supabase Auth writes (one entry per method, with its time).
 */
create function public.signed_in_recently() returns boolean
language sql stable set search_path = '' as $$
  select coalesce((
    select bool_or(
      (e ->> 'timestamp') ~ '^[0-9]+$'
      and to_timestamp((e ->> 'timestamp')::bigint) >= now() - interval '15 minutes'
      and to_timestamp((e ->> 'timestamp')::bigint) <= now() + interval '1 minute'
      and case when public.second_factor_required() then e ->> 'method' = 'totp'
        else e ->> 'method' in ('password', 'otp', 'magiclink', 'totp') end)
    from jsonb_array_elements(
      case when jsonb_typeof((select auth.jwt()) -> 'amr') = 'array'
        then (select auth.jwt()) -> 'amr' else '[]'::jsonb end) e
  ), false);
$$;
revoke execute on function public.signed_in_recently() from public, anon, authenticated, service_role;
grant execute on function public.signed_in_recently() to authenticated;

/** Refuses an API session and a session without a person: token management is the screen's. */
create function public.api_tokens_by_person() returns uuid
language plpgsql stable set search_path = '' as $$
begin
  perform public.require_aal2();
  if auth.uid() is null or public.is_api_session() then
    raise exception 'tokens are managed on the settings screen'
      using errcode = 'insufficient_privilege';
  end if;
  return auth.uid();
end;
$$;
revoke execute on function public.api_tokens_by_person()
  from public, anon, authenticated, service_role;
grant execute on function public.api_tokens_by_person() to authenticated;

/**
 * Creates a token for the caller and returns its text, once. The text is drawn here (32 random
 * bytes), so no caller can choose a weak one; only its SHA-256 is kept.
 */
create function public.create_api_token(
  p_name text, p_scopes public.api_scope[], p_project_ids uuid[], p_days integer
) returns table (id uuid, token text, prefix text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_token text;
  v_prefix text;
  v_id uuid;
  v_expires timestamptz;
  v_project uuid;
begin
  perform public.require_aal2();
  v_user := public.api_tokens_by_person();
  if not public.api_enabled() then
    raise exception 'the API is off' using errcode = 'AR245';
  end if;
  if not public.signed_in_recently() then
    raise exception 'sign in again to create a token' using errcode = 'AR246';
  end if;
  if p_days is null or p_days < 1 or p_days > 90 then
    raise exception 'a token lives 1 to 90 days' using errcode = 'invalid_parameter_value';
  end if;
  if p_project_ids is not null then
    if cardinality(p_project_ids) not between 1 and 50 then
      raise exception 'one to fifty projects' using errcode = 'AR247';
    end if;
    foreach v_project in array p_project_ids loop
      if v_project is null or public.access_level(v_project) is null then
        raise exception 'a project you do not read' using errcode = 'AR247';
      end if;
    end loop;
    select array_agg(distinct x) into p_project_ids from unnest(p_project_ids) x;
  end if;
  perform pg_advisory_xact_lock(726213, hashtext(v_user::text));
  -- Counted with the full liveness rule: a token ended by the switch or an account action no
  -- longer holds a place.
  if (select count(*) from public.api_token t
      where t.user_id = v_user and public.api_token_live(t.id)) >= 20
  then
    raise exception 'twenty live tokens at most' using errcode = 'AR248';
  end if;
  v_expires := now() + make_interval(days => p_days);
  loop
    v_token := 'axr_' || rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'),
      '+/', '-_'), '=');
    v_prefix := substr(v_token, 5, 8);
    exit when not exists (select 1 from public.api_token t where t.prefix = v_prefix);
  end loop;
  insert into public.api_token (user_id, name, prefix, hash, scopes, project_ids, created_aal,
    expires_at)
  values (v_user, btrim(p_name), v_prefix, extensions.digest(v_token, 'sha256'),
    p_scopes, p_project_ids, coalesce((select auth.jwt()) ->> 'aal', 'aal1'), v_expires)
  returning api_token.id into v_id;
  return query select v_id, v_token, v_prefix, v_expires;
end;
$$;
revoke execute on function public.create_api_token(text, public.api_scope[], uuid[], integer)
  from public, anon, authenticated, service_role;
grant execute on function public.create_api_token(text, public.api_scope[], uuid[], integer)
  to authenticated;

/** Revokes a token: its owner, or a deployment administrator. */
create function public.revoke_api_token(p_token_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_owner uuid;
  v_admin boolean;
  v_id uuid;
begin
  perform public.require_aal2();
  v_user := public.api_tokens_by_person();
  v_admin := public.is_deployment_admin();
  select t.user_id into v_owner from public.api_token t where t.id = p_token_id;
  if v_owner is null or (v_owner <> v_user and not v_admin) then
    raise exception 'not a token you may revoke' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from public.api_token_revocation r where r.token_id = p_token_id) then
    raise exception 'already revoked' using errcode = 'AR249';
  end if;
  insert into public.api_token_revocation (token_id, revoked_by, by_admin)
  values (p_token_id, v_user, v_owner <> v_user)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.revoke_api_token(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.revoke_api_token(uuid) to authenticated;

/**
 * The tokens a person sees: their own, or every token for a deployment administrator who asks
 * for all. Never the hash.
 */
create function public.api_tokens(p_all boolean default false)
returns table (id uuid, user_id uuid, owner_name text, name text, prefix text,
  scopes public.api_scope[], project_ids uuid[], created_at timestamptz, expires_at timestamptz,
  revoked_at timestamptz, revoked_by_admin boolean, live boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid;
begin
  perform public.require_aal2();
  v_user := public.api_tokens_by_person();
  if p_all and not public.is_deployment_admin() then
    raise exception 'every token is listed for a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  return query
  select t.id, t.user_id,
    case when p_all then coalesce(nullif(u.raw_user_meta_data ->> 'display_name', ''), u.email)
      else null end::text,
    t.name, t.prefix, t.scopes, t.project_ids, t.created_at, t.expires_at,
    r.revoked_at, r.by_admin,
    -- Whether it opens a session now: false too for a token the switch or an account action ended.
    public.api_token_live(t.id)
  from public.api_token t
  join auth.users u on u.id = t.user_id
  left join public.api_token_revocation r on r.token_id = t.id
  where p_all or t.user_id = v_user
  order by t.seq desc;
end;
$$;
revoke execute on function public.api_tokens(boolean) from public, anon, authenticated, service_role;
grant execute on function public.api_tokens(boolean) to authenticated;

/**
 * The signer's one question: the person, scopes and projects of a live token, from its text;
 * nothing for any other text. Callable without a session (the anonymous key): whoever holds a
 * live token is already its person's client, and a guess of 256 random bits finds nothing.
 */
create function public.api_token_resolve(p_token text)
returns table (token_id uuid, user_id uuid, scopes public.api_scope[], project_ids uuid[],
  expires_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_token is null or p_token !~ '^axr_[A-Za-z0-9_-]{43}$' then
    return;
  end if;
  return query
  select t.id, t.user_id, t.scopes, t.project_ids, t.expires_at
  from public.api_token t
  where t.hash = extensions.digest(p_token, 'sha256') and public.api_token_live(t.id);
end;
$$;
revoke execute on function public.api_token_resolve(text)
  from public, anon, authenticated, service_role;
grant execute on function public.api_token_resolve(text) to anon;

-- 4. The tender file stays out of the API -------------------------------------------------------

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

-- Every tender policy and function goes through this one (tender_projects, reads_tender,
-- writes_tender, audits_tender, names_tender_readers): false for an API session.
select pg_temp.patch(
  'public.account_reads_tender(uuid, uuid)',
  $o$  select p_user_id is not null and ($o$,
  $n$  select p_user_id is not null and not public.is_api_session() and ($n$);

-- The owner reads the tender file through ownership, without the function above.
select pg_temp.patch(
  'public.tender_projects()',
  $o$  select p.id from public.project p where p.owner_id = (select auth.uid())$o$,
  $n$  select p.id from public.project p where p.owner_id = (select auth.uid())
    and not public.is_api_session()$n$);

drop function pg_temp.patch(text, text, text);
