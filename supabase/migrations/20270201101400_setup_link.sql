-- The first account of a new server becomes its deployment administrator (docs/DEPLOY.md, "The
-- first account"), through a one-time link that install.sh prints in the operator's terminal.
--
-- 1. `setup_link`: one row per link, never updated, holding the SHA-256 of its token only. Only
--    the database owner writes it, and nobody, the owner included, once an account exists: no
--    second link can be made after the first account, by install.sh or otherwise.
-- 2. `claim_setup_link()` is the one way a grant is written without the owner typing it. The
--    service role calls it with the token, which neither it nor any account can read back. It
--    grants nothing once any grant was ever recorded, a withdrawn one included.

create table public.setup_link (
  id bigint generated always as identity primary key,
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

create function public.refuse_late_setup_link() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from auth.users) or exists (select 1 from public.deployment_admin_grant) then
    raise exception 'this server already has an account: no setup link'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger refuse_late_setup_link before insert on public.setup_link
for each row execute function public.refuse_late_setup_link();
create trigger audit after insert on public.setup_link
for each row execute function public.audit_row();
create trigger setup_link_refuse_update before update on public.setup_link
for each row execute function public.refuse_update();
create trigger setup_link_refuse_delete before delete on public.setup_link
for each row execute function public.audit_refuse_delete();
create trigger setup_link_refuse_truncate before truncate on public.setup_link
for each statement execute function public.refuse_truncate();

revoke all on public.setup_link from public, anon, authenticated, service_role;
revoke all on sequence public.setup_link_id_seq from public, anon, authenticated, service_role;
alter table public.setup_link enable row level security;
create policy second_factor on public.setup_link as restrictive for all
to authenticated using ((select public.require_aal2())) with check ((select public.require_aal2()));

/** Whether a token opens the latest link: under seven days old, and no administrator ever named. */
create function public.setup_link_open(p_token text) returns boolean
language sql volatile security definer set search_path = '' as $$
  select coalesce((
    select l.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
      and l.created_at > now() - interval '7 days'
    from public.setup_link l order by l.id desc limit 1
  ), false) and not exists (select 1 from public.deployment_admin_grant);
$$;

/** Makes an account the deployment administrator, if the token opens the link: true once only. */
create function public.claim_setup_link(p_token text, p_user_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  -- Two claims at once: the second waits here, then finds the first one's grant.
  lock table public.deployment_admin_grant in share row exclusive mode;
  if not public.setup_link_open(p_token) then
    return false;
  end if;
  insert into public.deployment_admin_grant (user_id, action, display_name, granted_by_name)
  select u.id, 'grant', left(u.email, 200), 'Setup link' from auth.users u where u.id = p_user_id;
  return found;
end;
$$;

revoke execute on function public.refuse_late_setup_link(), public.setup_link_open(text),
  public.claim_setup_link(text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.setup_link_open(text), public.claim_setup_link(text, uuid)
  to service_role;
