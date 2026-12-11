-- The e-mail settings screen (maintainer, 2026-12-11; docs/DEPLOY.md, "E-mail").
--
-- A deployment administrator sets, from the interface, the SMTP server the application sends its
-- e-mails through: invitations, password resets, sign-in codes, the digest and the event e-mails.
-- Until then, and whenever the latest row says so, the server's environment applies
-- (AXR_SMTP_URL and AXR_MAIL_FROM in /etc/axiomrivet/app.env), as before this screen.
--
-- 1. `mail_settings`: one row per save, never updated (invariant 6); the latest row wins. A row
--    with no host returns to the environment. Each row enters the audit chain: who changed the
--    sending, when, towards which server, and whether the password changed (its fingerprint).
--    `created_by` is null for a row the operator wrote from the server's shell
--    (`axr mail-settings environment`, the way back when the saved server no longer sends and
--    nobody can sign in with an e-mailed code).
-- 2. `mail_settings_secret`: the SMTP password, encrypted by the server (AES-256-GCM, the key of
--    LLM_SETTINGS_KEY, bound to the host, port and user name), touched only by two functions.
--    Nobody reads it back through the interface; the server decrypts it only to send.
-- 3. `save_mail_settings()`, `mail_settings_status()`: a deployment administrator's, through
--    is_deployment_admin() (second factor included). `current_mail_settings()`: the server's
--    service role, before it sends.

create type public.mail_security as enum (
  -- TLS from the first byte (usually port 465).
  'tls',
  -- STARTTLS required (usually port 587): the server never sends in clear text.
  'starttls',
  -- No encryption: only towards the machine itself (a local relay).
  'none'
);

create table public.mail_settings (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  -- Null: back to the environment (AXR_SMTP_URL, AXR_MAIL_FROM).
  host text check (char_length(host) <= 253 and (
    host ~ '^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$'
    or host = '::1')),
  port integer check (port between 1 and 65535),
  security public.mail_security,
  username text check (char_length(username) between 1 and 320 and username !~ '[[:cntrl:]]'),
  from_address text check (char_length(from_address) <= 320
    and from_address ~ '^[^[:space:][:cntrl:]@<>",;]+@[^[:space:][:cntrl:]@<>",;]+$'),
  from_name text check (char_length(btrim(from_name)) between 1 and 100
    and from_name !~ '[[:cntrl:]<>"]'),
  -- A keyed fingerprint of the password (never the password): it says that it changed.
  password_fingerprint text check (password_fingerprint ~ '^[0-9a-f]{16}$'),
  created_by uuid references auth.users (id),
  note text check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  check ((host is null) = (port is null) and (host is null) = (security is null)
    and (host is null) = (from_address is null)),
  check (host is not null or (username is null and from_name is null
    and password_fingerprint is null)),
  check (password_fingerprint is null or username is not null),
  check (security is distinct from 'none' or host in ('localhost', '127.0.0.1', '::1'))
);

create table public.mail_settings_secret (
  settings_id uuid primary key references public.mail_settings (id),
  ciphertext text not null check (char_length(ciphertext) between 1 and 4000),
  created_at timestamptz not null default now()
);

create function public.save_mail_settings(
  p_host text,
  p_port integer,
  p_security public.mail_security,
  p_username text,
  p_from_address text,
  p_from_name text default null,
  -- keep: the password of the latest row; replace: p_password_ciphertext; remove: none.
  p_password_action text default 'keep',
  p_password_ciphertext text default null,
  p_password_fingerprint text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_previous public.mail_settings;
  v_host text := nullif(lower(btrim(p_host)), '');
  v_username text := nullif(btrim(p_username), '');
  v_ciphertext text;
  v_fingerprint text;
  v_id uuid;
begin
  if v_uid is null or not public.is_deployment_admin() then
    raise exception 'e-mail settings are changed by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  if p_password_action not in ('keep', 'replace', 'remove') then
    raise exception 'unknown password action %', p_password_action
      using errcode = 'invalid_parameter_value';
  end if;
  if (p_password_action = 'replace')
     <> (p_password_ciphertext is not null and p_password_fingerprint is not null) then
    raise exception 'a replaced password comes with its ciphertext and fingerprint'
      using errcode = 'invalid_parameter_value';
  end if;

  -- One writer at a time, so that "keep" copies the password of the row it follows.
  perform pg_advisory_xact_lock(726176);
  select * into v_previous from public.mail_settings s order by s.seq desc limit 1;
  if v_host is not null and v_username is not null then
    if p_password_action = 'replace' then
      v_ciphertext := p_password_ciphertext;
      v_fingerprint := p_password_fingerprint;
    elsif p_password_action = 'keep' and v_previous.seq is not null then
      select k.ciphertext into v_ciphertext from public.mail_settings_secret k
      where k.settings_id = v_previous.id;
      -- A kept password never follows the settings to another server or account: whoever
      -- changes where it goes enters it again (the server binds its encryption to them too).
      if v_ciphertext is not null and (v_previous.host is distinct from v_host
          or v_previous.port is distinct from p_port
          or v_previous.username is distinct from v_username) then
        raise exception 'the saved password is not sent to another server or user name'
          using errcode = 'AR260';
      end if;
      v_fingerprint := case when v_ciphertext is null then null
        else v_previous.password_fingerprint end;
    end if;
  end if;

  insert into public.mail_settings (host, port, security, username, from_address, from_name,
    password_fingerprint, created_by)
  values (v_host,
    case when v_host is null then null else p_port end,
    case when v_host is null then null else p_security end,
    case when v_host is null then null else v_username end,
    case when v_host is null then null else nullif(btrim(p_from_address), '') end,
    case when v_host is null then null else nullif(btrim(p_from_name), '') end,
    v_fingerprint, v_uid)
  returning id into v_id;
  if v_ciphertext is not null then
    insert into public.mail_settings_secret (settings_id, ciphertext) values (v_id, v_ciphertext);
  end if;
  return v_id;
end;
$$;

-- What the settings screen reads: never the password, only whether one is set, and the last
-- changes (who, when, towards which server, whether the password changed).
create function public.mail_settings_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_row public.mail_settings;
  v_history jsonb;
begin
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'e-mail settings are read by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  select * into v_row from public.mail_settings s order by s.seq desc limit 1;
  select coalesce(jsonb_agg(h order by h.seq desc), '[]') into v_history
  from (
    select s.seq, s.created_at as saved_at, s.host, s.port, s.from_address,
      u.email as saved_by,
      -- A return to the environment carries no password: it changes none.
      s.host is not null and s.password_fingerprint is distinct from lag(s.password_fingerprint)
        over (order by s.seq) as password_changed
    from public.mail_settings s
    left join auth.users u on u.id = s.created_by
    order by s.seq desc limit 10
  ) h;
  return jsonb_build_object(
    'saved', v_row.seq is not null,
    'host', v_row.host,
    'port', v_row.port,
    'security', v_row.security,
    'username', v_row.username,
    'from_address', v_row.from_address,
    'from_name', v_row.from_name,
    'password_set', v_row.password_fingerprint is not null,
    'saved_at', v_row.created_at,
    'history', v_history
  );
end;
$$;

-- What the server reads before it sends: the latest settings with the encrypted password.
-- Service role only.
create function public.current_mail_settings()
returns table (host text, port integer, security public.mail_security, username text,
  from_address text, from_name text, password_ciphertext text)
language sql stable security definer set search_path = '' as $$
  select s.host, s.port, s.security, s.username, s.from_address, s.from_name, k.ciphertext
  from public.mail_settings s
  left join public.mail_settings_secret k on k.settings_id = s.id
  order by s.seq desc limit 1;
$$;

create trigger mail_settings_refuse_update before update on public.mail_settings
for each row execute function public.refuse_update();
create trigger mail_settings_refuse_delete before delete on public.mail_settings
for each row execute function public.audit_refuse_delete();
create trigger mail_settings_refuse_truncate before truncate on public.mail_settings
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.mail_settings
for each row execute function public.audit_row();

create trigger mail_settings_secret_refuse_update before update on public.mail_settings_secret
for each row execute function public.refuse_update();
create trigger mail_settings_secret_refuse_delete before delete on public.mail_settings_secret
for each row execute function public.audit_refuse_delete();
create trigger mail_settings_secret_refuse_truncate before truncate
on public.mail_settings_secret for each statement execute function public.refuse_truncate();

-- No direct access for anyone but the owner; everything goes through the functions.
revoke all on public.mail_settings, public.mail_settings_secret
  from public, anon, authenticated, service_role;
revoke all on sequence public.mail_settings_seq_seq from public, anon, authenticated, service_role;
alter table public.mail_settings enable row level security;
alter table public.mail_settings_secret enable row level security;
create policy second_factor on public.mail_settings as restrictive for all
to authenticated using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy second_factor on public.mail_settings_secret as restrictive for all
to authenticated using ((select public.require_aal2())) with check ((select public.require_aal2()));

revoke execute on function public.save_mail_settings, public.mail_settings_status,
  public.current_mail_settings from public, anon, authenticated, service_role;
grant execute on function public.save_mail_settings, public.mail_settings_status to authenticated;
grant execute on function public.current_mail_settings to service_role;
