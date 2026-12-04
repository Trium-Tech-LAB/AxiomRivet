-- R1a (docs/ROADMAP.md): model provider settings, saved by a deployment administrator.
--
-- Deployment administrators are deployment-level, like validators (R5a), but stricter: the server
-- holds the service-role key at run time, so neither the service role nor any account may write a
-- grant. Only the database owner does, through SQL; the latest row of an account wins:
--
--   insert into public.deployment_admin_grant (user_id, action, display_name, granted_by_name)
--   values ((select id from auth.users where email = 'admin@example.org'), 'grant',
--     'Display Name', 'Operator name');
--
-- and the same statement with 'revoke' withdraws it.
--
-- The settings are insert-only rows in the audit trail. The API key is never in them: it is
-- encrypted by the server (AES-256-GCM, key LLM_SETTINGS_KEY from the server's environment) and
-- kept in a separate table that only two security-definer functions touch; a settings row keeps a
-- keyed fingerprint of it at most. Without a saved row, or when the latest row has no base URL,
-- the environment variables (LLM_API, LLM_BASE_URL, LLM_API_KEY, LLM_MODEL) apply.

create table public.deployment_admin_grant (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  user_id uuid not null references auth.users (id),
  action public.grant_action not null,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 200),
  granted_by_name text not null check (char_length(btrim(granted_by_name)) between 1 and 200),
  created_at timestamptz not null default now()
);
create index deployment_admin_grant_user_idx on public.deployment_admin_grant (user_id, seq desc);

create function public.is_deployment_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select g.action = 'grant' from public.deployment_admin_grant g
    where g.user_id = auth.uid() order by g.seq desc limit 1
  ), false);
$$;

-- Tasks that may have their own model; `default` covers every other call. Mirrors MODEL_TASKS in
-- src/lib/model-settings/tasks.ts.
create type public.model_task as enum ('default', 'assistant', 'datasheet_comparison');

create table public.model_settings (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  -- Both null: back to the environment variables.
  base_url text check (char_length(base_url) <= 500 and base_url ~ '^https?://[^\s]+$'),
  default_model text check (char_length(btrim(default_model)) between 1 and 200),
  -- Overrides by task, e.g. {"assistant": "model-a"}; checked by save_model_settings.
  task_models jsonb not null default '{}' check (jsonb_typeof(task_models) = 'object'
    and octet_length(task_models::text) <= 2000),
  monthly_call_cap integer check (monthly_call_cap between 1 and 100000000),
  key_fingerprint text check (key_fingerprint ~ '^[0-9a-f]{16}$'),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  check ((base_url is null) = (default_model is null)),
  check (base_url is not null or (task_models = '{}' and key_fingerprint is null))
);

create table public.model_settings_secret (
  settings_id uuid primary key references public.model_settings (id),
  ciphertext text not null check (char_length(ciphertext) between 1 and 4000),
  created_at timestamptz not null default now()
);

-- One row per call made through the adapter with a provider; counts and the cap read it.
create table public.model_call (
  seq bigint generated always as identity primary key,
  task public.model_task not null,
  model text not null check (char_length(model) between 1 and 200),
  created_at timestamptz not null default now()
);
create index model_call_created_idx on public.model_call (created_at);

/** Start of the current calendar month, in UTC: the period of the counter and of the cap. */
create function public.model_call_month() returns timestamptz
language sql stable set search_path = '' as $$
  select date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
$$;

create function public.save_model_settings(
  p_base_url text,
  p_default_model text,
  p_task_models jsonb default '{}',
  p_monthly_call_cap integer default null,
  -- keep: the key of the latest row; replace: p_key_ciphertext; remove: none.
  p_key_action text default 'keep',
  p_key_ciphertext text default null,
  p_key_fingerprint text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_previous public.model_settings;
  v_ciphertext text;
  v_fingerprint text;
  v_task text;
  v_model jsonb;
  v_id uuid;
begin
  if v_uid is null or not public.is_deployment_admin() then
    raise exception 'model settings are changed by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  if p_key_action not in ('keep', 'replace', 'remove') then
    raise exception 'unknown key action %', p_key_action using errcode = 'invalid_parameter_value';
  end if;
  if (p_key_action = 'replace') <> (p_key_ciphertext is not null and p_key_fingerprint is not null)
  then
    raise exception 'a replaced key comes with its ciphertext and fingerprint'
      using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_typeof(coalesce(p_task_models, '{}')) <> 'object' then
    raise exception 'task models must be an object' using errcode = 'invalid_parameter_value';
  end if;
  for v_task, v_model in select * from jsonb_each(coalesce(p_task_models, '{}')) loop
    if v_task = 'default' or not v_task = any(enum_range(null::public.model_task)::text[]) then
      raise exception 'unknown task %', v_task using errcode = 'invalid_parameter_value';
    end if;
    if jsonb_typeof(v_model) <> 'string'
       or char_length(btrim(v_model #>> '{}')) not between 1 and 200 then
      raise exception 'the model of task % is a name of 1 to 200 characters', v_task
        using errcode = 'invalid_parameter_value';
    end if;
  end loop;

  -- One writer at a time, so that "keep" copies the key of the row it follows.
  perform pg_advisory_xact_lock(726174);
  select * into v_previous from public.model_settings s order by s.seq desc limit 1;
  if p_base_url is not null then
    if p_key_action = 'replace' then
      v_ciphertext := p_key_ciphertext;
      v_fingerprint := p_key_fingerprint;
    elsif p_key_action = 'keep' and v_previous.seq is not null then
      select k.ciphertext into v_ciphertext from public.model_settings_secret k
      where k.settings_id = v_previous.id;
      v_fingerprint := case when v_ciphertext is null then null else v_previous.key_fingerprint end;
    end if;
  end if;

  insert into public.model_settings (base_url, default_model, task_models, monthly_call_cap,
    key_fingerprint, created_by)
  values (nullif(btrim(p_base_url), ''), nullif(btrim(p_default_model), ''),
    case when p_base_url is null then '{}' else coalesce(p_task_models, '{}') end,
    p_monthly_call_cap, v_fingerprint, v_uid)
  returning id into v_id;
  if v_ciphertext is not null then
    insert into public.model_settings_secret (settings_id, ciphertext) values (v_id, v_ciphertext);
  end if;
  return v_id;
end;
$$;

-- What the settings screen reads: never the key, only whether one is set.
create function public.model_settings_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_row public.model_settings;
  v_counts jsonb;
begin
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'model settings are read by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  select * into v_row from public.model_settings s order by s.seq desc limit 1;
  select coalesce(jsonb_object_agg(t.task, t.calls), '{}') into v_counts
  from (
    select c.task, count(*) as calls from public.model_call c
    where c.created_at >= public.model_call_month() group by c.task
  ) t;
  return jsonb_build_object(
    'saved', v_row.seq is not null,
    'base_url', v_row.base_url,
    'default_model', v_row.default_model,
    'task_models', coalesce(v_row.task_models, '{}'),
    'monthly_call_cap', v_row.monthly_call_cap,
    'key_set', v_row.key_fingerprint is not null,
    'saved_at', v_row.created_at,
    'calls', v_counts
  );
end;
$$;

-- What the server reads before a call: the latest settings with the encrypted key. Service role only.
create function public.current_model_provider()
returns table (base_url text, default_model text, task_models jsonb, monthly_call_cap integer,
  key_ciphertext text)
language sql stable security definer set search_path = '' as $$
  select s.base_url, s.default_model, s.task_models, s.monthly_call_cap, k.ciphertext
  from public.model_settings s
  left join public.model_settings_secret k on k.settings_id = s.id
  order by s.seq desc limit 1;
$$;

-- Counts one call before it is made, or refuses it once the month's cap is reached (AR010).
create function public.record_model_call(p_task public.model_task, p_model text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_cap integer;
begin
  perform pg_advisory_xact_lock(726175);
  select s.monthly_call_cap into v_cap from public.model_settings s order by s.seq desc limit 1;
  if v_cap is not null and (
    select count(*) from public.model_call c where c.created_at >= public.model_call_month()
  ) >= v_cap then
    raise exception 'monthly call cap of % reached', v_cap using errcode = 'AR010';
  end if;
  insert into public.model_call (task, model) values (p_task, p_model);
end;
$$;

-- Insert-only; grants and settings in the audit trail (its payload holds ids, never the key).
create trigger deployment_admin_grant_refuse_update before update on public.deployment_admin_grant
for each row execute function public.refuse_update();
create trigger deployment_admin_grant_refuse_delete before delete on public.deployment_admin_grant
for each row execute function public.audit_refuse_delete();
create trigger deployment_admin_grant_refuse_truncate before truncate
on public.deployment_admin_grant for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.deployment_admin_grant
for each row execute function public.audit_row();

create trigger model_settings_refuse_update before update on public.model_settings
for each row execute function public.refuse_update();
create trigger model_settings_refuse_delete before delete on public.model_settings
for each row execute function public.audit_refuse_delete();
create trigger model_settings_refuse_truncate before truncate on public.model_settings
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.model_settings
for each row execute function public.audit_row();

create trigger model_settings_secret_refuse_update before update on public.model_settings_secret
for each row execute function public.refuse_update();
create trigger model_settings_secret_refuse_delete before delete on public.model_settings_secret
for each row execute function public.audit_refuse_delete();
create trigger model_settings_secret_refuse_truncate before truncate
on public.model_settings_secret for each statement execute function public.refuse_truncate();

create trigger model_call_refuse_update before update on public.model_call
for each row execute function public.refuse_update();
create trigger model_call_refuse_delete before delete on public.model_call
for each row execute function public.audit_refuse_delete();
create trigger model_call_refuse_truncate before truncate on public.model_call
for each statement execute function public.refuse_truncate();

-- Privileges: no direct access for anyone but the owner; everything goes through the functions.
revoke all on public.deployment_admin_grant, public.model_settings, public.model_settings_secret,
  public.model_call from public, anon, authenticated, service_role;
revoke all on sequence public.deployment_admin_grant_seq_seq, public.model_settings_seq_seq,
  public.model_call_seq_seq from public, anon, authenticated, service_role;
alter table public.deployment_admin_grant enable row level security;
alter table public.model_settings enable row level security;
alter table public.model_settings_secret enable row level security;
alter table public.model_call enable row level security;

revoke execute on function public.is_deployment_admin, public.model_call_month,
  public.save_model_settings, public.model_settings_status, public.current_model_provider,
  public.record_model_call from public, anon, authenticated, service_role;
grant execute on function public.is_deployment_admin, public.save_model_settings,
  public.model_settings_status to authenticated;
grant execute on function public.current_model_provider, public.record_model_call
  to service_role;
