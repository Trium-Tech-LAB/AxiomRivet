-- The update button (maintainer, 2026-12-11; docs/DEPLOY.md, "Updates from the status page").
--
-- A deployment administrator asks, from the status page, for the version the update channel
-- announces. The application never upgrades anything: it records the request, and the server's
-- own agent (`axr upgrade-agent`, run by root from a systemd timer) reads it, verifies the release
-- tag's signature against the keys the operator installed, backs up, upgrades and records what
-- happened. The trust anchor is that signature, never the channel nor this table.
--
-- 1. `upgrade_request`: one row per press of the button, never updated (invariant 6). Written only
--    through `request_upgrade()`, by a deployment administrator, at most one open request at a
--    time. Each row enters the audit chain.
-- 2. `upgrade_outcome`: what the agent did with a request (started, then succeeded, failed or
--    refused), one row per step, never updated. Only the database owner writes it: no grant to
--    any API role, the application's service role included, so no account can forge an outcome.
-- 3. `upgrade_status()`: the latest request and its latest outcome, for a deployment
--    administrator.

create table public.upgrade_request (
  id bigint generated always as identity primary key,
  -- A release tag of the project: the agent refuses anything else.
  tag text not null check (tag ~ '^v[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$'),
  requested_by uuid not null references auth.users (id),
  requested_at timestamptz not null default clock_timestamp()
);

create table public.upgrade_outcome (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.upgrade_request (id),
  state text not null check (state in ('started', 'succeeded', 'failed', 'refused')),
  -- One line for the operator, in English (a log line, not a sentence for the interface).
  detail text check (detail is null or char_length(detail) <= 1000),
  recorded_at timestamptz not null default clock_timestamp()
);
create index upgrade_outcome_request_idx on public.upgrade_outcome (request_id, id desc);

create trigger audit after insert on public.upgrade_request
for each row execute function public.audit_row();
create trigger upgrade_request_refuse_update before update on public.upgrade_request
for each row execute function public.refuse_update();
create trigger upgrade_request_refuse_delete before delete on public.upgrade_request
for each row execute function public.audit_refuse_delete();
create trigger upgrade_request_refuse_truncate before truncate on public.upgrade_request
for each statement execute function public.refuse_truncate();

create trigger audit after insert on public.upgrade_outcome
for each row execute function public.audit_row();
create trigger upgrade_outcome_refuse_update before update on public.upgrade_outcome
for each row execute function public.refuse_update();
create trigger upgrade_outcome_refuse_delete before delete on public.upgrade_outcome
for each row execute function public.audit_refuse_delete();
create trigger upgrade_outcome_refuse_truncate before truncate on public.upgrade_outcome
for each statement execute function public.refuse_truncate();

revoke all on public.upgrade_request, public.upgrade_outcome
  from public, anon, authenticated, service_role;
revoke all on sequence public.upgrade_request_id_seq, public.upgrade_outcome_id_seq
  from public, anon, authenticated, service_role;
alter table public.upgrade_request enable row level security;
alter table public.upgrade_outcome enable row level security;
create policy second_factor on public.upgrade_request as restrictive for all
to authenticated using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy second_factor on public.upgrade_outcome as restrictive for all
to authenticated using ((select public.require_aal2())) with check ((select public.require_aal2()));

/**
 * Whether a request is still open: no final outcome, and either started within the last two hours
 * or made within the last hour. The agent ignores a request older than an hour that it never
 * started (the server was off, or has no agent), so the button is not locked forever.
 */
create function public.upgrade_request_open(p_id bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
      when o.state in ('succeeded', 'failed', 'refused') then false
      when o.state = 'started' then o.recorded_at > now() - interval '2 hours'
      else r.requested_at > now() - interval '1 hour'
    end
    from public.upgrade_request r
    left join lateral (
      select x.state, x.recorded_at from public.upgrade_outcome x
      where x.request_id = r.id order by x.id desc limit 1
    ) o on true
    where r.id = p_id
  ), false);
$$;

/** Records a deployment administrator's request for a release tag; refused while one is open. */
create function public.request_upgrade(p_tag text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint;
begin
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'only a deployment administrator may request an upgrade'
      using errcode = 'insufficient_privilege';
  end if;
  -- Two presses at once: the second waits here, then finds the first one open.
  lock table public.upgrade_request in share row exclusive mode;
  if exists (
    select 1 from public.upgrade_request r where public.upgrade_request_open(r.id)
  ) then
    raise exception 'an upgrade is already requested' using errcode = 'unique_violation';
  end if;
  insert into public.upgrade_request (tag, requested_by) values (p_tag, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** The latest request and its latest outcome, for a deployment administrator; null without one. */
create function public.upgrade_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'only a deployment administrator may read the upgrades'
      using errcode = 'insufficient_privilege';
  end if;
  return (
    select jsonb_build_object(
      'id', r.id,
      'tag', r.tag,
      'requested_at', r.requested_at,
      'open', public.upgrade_request_open(r.id),
      'state', o.state,
      'detail', o.detail,
      'recorded_at', o.recorded_at
    )
    from public.upgrade_request r
    left join lateral (
      select x.state, x.detail, x.recorded_at from public.upgrade_outcome x
      where x.request_id = r.id order by x.id desc limit 1
    ) o on true
    order by r.id desc limit 1
  );
end;
$$;

revoke execute on function public.upgrade_request_open(bigint) from public, anon, authenticated,
  service_role;
revoke execute on function public.request_upgrade(text) from public, anon, authenticated,
  service_role;
revoke execute on function public.upgrade_status() from public, anon, authenticated, service_role;
grant execute on function public.request_upgrade(text) to authenticated;
grant execute on function public.upgrade_status() to authenticated;
