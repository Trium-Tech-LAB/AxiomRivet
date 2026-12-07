-- Trades per account (maintainer, 2026-12-07): a deployment administrator gives an account the
-- trade domains it works in; on a project where that account's scope is every work package, it
-- then reads only the work packages of its domains, those created later included, and the rows
-- common to the contractor, as a `limited` account of R11 does. Same mechanism as R11, not a
-- parallel one: the predicates below only compute the effective scope differently.
--
-- What does not change:
--   - an account with no domain (every existing account) reads exactly what it read before;
--   - an explicit list of work packages on a project (set_member_scope) stays the account's scope
--     there, whatever its domains: the administrator's choice for that project wins;
--   - the project owner, and an account holding a role that needs the full view on the project
--     (administrator, compliance_officer, management: the roles R11 refuses to a limited account),
--     keep reading everything;
--   - an external account: its scope is its work packages, domains play no part.
-- The domains only narrow: no account reads a row it could not read before this migration.

-- 1. Domains ---------------------------------------------------------------------------------------

-- Ventilation and smoke control are one trade on site (CVCD): one domain covers both. A work
-- package of trade `other` belongs to no domain.
create type public.trade_domain as enum (
  'hvac_smoke_control', 'electrical_power', 'low_current', 'sprinkler', 'piping'
);

create function public.trade_domain_of(p_trade public.trade) returns public.trade_domain
language sql immutable set search_path = '' as $$
  select case p_trade
    when 'hvac' then 'hvac_smoke_control'
    when 'smoke_control' then 'hvac_smoke_control'
    when 'electrical_power' then 'electrical_power'
    when 'low_current' then 'low_current'
    when 'sprinkler' then 'sprinkler'
    when 'piping' then 'piping'
  end::public.trade_domain;
$$;

-- Insert-only, like deployment_admin_grant: each grant or revocation of a domain is a row that
-- names the account, the domain and its author, so the audit chain and the table together say who
-- narrowed or widened whom, and when. The latest row of an account and a domain wins.
create table public.account_domain_change (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  user_id uuid not null references auth.users (id) on delete cascade,
  domain public.trade_domain not null,
  action public.grant_action not null,
  actor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index account_domain_change_user_idx on public.account_domain_change (user_id, domain, seq desc);
create trigger account_domain_change_refuse_update before update on public.account_domain_change
for each row execute function public.refuse_update();
create trigger account_domain_change_refuse_delete before delete on public.account_domain_change
for each row execute function public.refuse_delete();
create trigger account_domain_change_refuse_truncate before truncate
on public.account_domain_change for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.account_domain_change
for each row execute function public.audit_row();

alter table public.account_domain_change enable row level security;
create policy second_factor on public.account_domain_change as restrictive for all
  to authenticated using ((select public.require_aal2()))
  with check ((select public.require_aal2()));
revoke all on public.account_domain_change from anon, authenticated;
revoke all on sequence public.account_domain_change_seq_seq from anon, authenticated;
grant select on public.account_domain_change to authenticated;
-- An account reads its own domains; a deployment administrator reads every account's.
create policy account_domain_change_select on public.account_domain_change for select
  to authenticated
  using (user_id = (select auth.uid()) or (select public.is_deployment_admin()));

/** The domains each account holds now: the latest row of each account and domain, a grant. */
create view public.account_domain with (security_invoker = true) as
select c.user_id, c.domain
from (
  select distinct on (x.user_id, x.domain) x.user_id, x.domain, x.action
  from public.account_domain_change x
  order by x.user_id, x.domain, x.seq desc
) c
where c.action = 'grant';
revoke all on public.account_domain from anon, authenticated;
grant select on public.account_domain to authenticated;

/**
 * Replaces an account's domains (an empty list: every trade). Deployment administrators only. An
 * external account's scope is its work packages: it takes no domain, though its domains may be
 * withdrawn (D9: an account may have become external since).
 */
create function public.set_account_domains(p_user_id uuid, p_domains public.trade_domain[])
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_domains public.trade_domain[] := coalesce(p_domains, '{}');
begin
  perform public.require_aal2();
  if not public.is_deployment_admin() then
    raise exception 'this action needs a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  if p_user_id is null or not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'unknown account' using errcode = 'AR030';
  end if;
  -- Serialises with the account becoming external (add_party_member, accept_invitation).
  perform public.lock_account_kind(p_user_id);
  if cardinality(v_domains) > 0 and exists (
    select 1 from public.party_member m join public.party y on y.id = m.party_id
    where m.user_id = p_user_id and y.kind <> 'internal'
  ) then
    raise exception 'an external account takes no trade domain' using errcode = 'AR030';
  end if;
  insert into public.account_domain_change (user_id, domain, action)
  select p_user_id, a.domain, 'revoke'
  from public.account_domain a
  where a.user_id = p_user_id and a.domain <> all (v_domains);
  insert into public.account_domain_change (user_id, domain, action)
  select p_user_id, d, 'grant'
  from (select distinct unnest(v_domains) as d) x
  where not exists (
    select 1 from public.account_domain a where a.user_id = p_user_id and a.domain = x.d
  );
end;
$$;

-- D9: an account holding domains does not join an external party; its domains are withdrawn
-- first. Both writes take the account's lock.
create function public.party_member_no_domain() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.lock_account_kind(new.user_id);
  if exists (select 1 from public.party y where y.id = new.party_id and y.kind <> 'internal')
    and exists (select 1 from public.account_domain a where a.user_id = new.user_id)
  then
    raise exception 'an account with trade domains joins no external party' using errcode = 'AR030';
  end if;
  return new;
end;
$$;
revoke execute on function public.party_member_no_domain from public, anon, authenticated;
create trigger party_member_no_domain before insert on public.party_member
for each row execute function public.party_member_no_domain();

-- 2. Effective scope -------------------------------------------------------------------------------
-- Internal helpers taking an account: never callable by a client (they would tell one account
-- another's scope); the security-definer predicates below call them.

/**
 * The account's scope on the project is narrowed to its domains: an active internal membership
 * over every work package, an account with at least one domain, neither the owner nor holding a
 * role that needs the full view. PL/pgSQL: its plans are cached across the calls of a statement.
 */
create function public.domain_limited(p_project_id uuid, p_user_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (select 1 from public.account_domain a where a.user_id = p_user_id)
    and exists (
      select 1 from public.party_member m join public.party y on y.id = m.party_id
      where m.project_id = p_project_id and m.user_id = p_user_id and m.revoked_at is null
        and y.kind = 'internal' and m.scope_all
    )
    and not exists (
      select 1 from public.project p where p.id = p_project_id and p.owner_id = p_user_id
    )
    and not exists (
      select 1 from public.project_member r
      where r.project_id = p_project_id and r.user_id = p_user_id
        and r.role in ('administrator', 'compliance_officer', 'management')
    );
end;
$$;

/**
 * The work packages the account is limited to on the project: those of its domains when its scope
 * is narrowed to them, else its listed ones (empty for an account that reads them all).
 */
create function public.member_packages(p_project_id uuid, p_user_id uuid) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare
  v_domains public.trade_domain[];
begin
  if public.domain_limited(p_project_id, p_user_id) then
    v_domains := array(select a.domain from public.account_domain a where a.user_id = p_user_id);
    return coalesce(array(
      select w.id from public.work_package w
      where w.project_id = p_project_id and public.trade_domain_of(w.trade) = any (v_domains)
      order by 1
    ), '{}');
  end if;
  return coalesce(array(
    select w.work_package_id from public.member_work_package w
    where w.project_id = p_project_id and w.user_id = p_user_id order by 1
  ), '{}');
end;
$$;

revoke execute on function public.domain_limited, public.member_packages
  from public, anon, authenticated, service_role;
revoke execute on function public.set_account_domains from public, anon, service_role;
grant execute on function public.set_account_domains to authenticated;

-- 3. The predicates of R11, with the effective scope ----------------------------------------------

create or replace function public.access_level(p_project_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select case
    when exists (
      select 1 from public.project p where p.id = p_project_id and p.owner_id = (select auth.uid())
    ) then 'full'
    else (
      select case
        when y.kind <> 'internal' then 'external'
        when m.scope_all and not public.domain_limited(m.project_id, m.user_id) then 'full'
        else 'limited'
      end
      from public.party_member m join public.party y on y.id = m.party_id
      where m.project_id = p_project_id and m.user_id = (select auth.uid())
        and m.revoked_at is null
    )
  end;
$$;

create or replace function public.my_work_packages(p_project_id uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select case when exists (
      select 1 from public.party_member m
      where m.project_id = p_project_id and m.user_id = (select auth.uid())
        and m.revoked_at is null
    ) then public.member_packages(p_project_id, (select auth.uid()))
    else '{}'::uuid[] end;
$$;

create or replace function public.full_projects() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select p.id from public.project p where p.owner_id = (select auth.uid())
  union
  select m.project_id from public.party_member m join public.party y on y.id = m.party_id
  where m.user_id = (select auth.uid()) and m.revoked_at is null and y.kind = 'internal'
    and m.scope_all and not public.domain_limited(m.project_id, m.user_id);
$$;

create or replace function public.limited_projects() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select m.project_id from public.party_member m join public.party y on y.id = m.party_id
  where m.user_id = (select auth.uid()) and m.revoked_at is null and y.kind = 'internal'
    and (not m.scope_all or public.domain_limited(m.project_id, m.user_id))
    and not exists (select 1 from public.project p where p.id = m.project_id
      and p.owner_id = m.user_id);
$$;

create or replace function public.my_listed_work_packages() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select unnest(public.member_packages(m.project_id, m.user_id))
  from public.party_member m
  where m.user_id = (select auth.uid()) and m.revoked_at is null;
$$;

create or replace function public.readable_entries() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  with mine as materialized (
    select m.project_id, m.party_id, y.kind,
      public.member_packages(m.project_id, m.user_id) as packages
    from public.party_member m join public.party y on y.id = m.party_id
    where m.user_id = (select auth.uid()) and m.revoked_at is null
      and not (y.kind = 'internal' and m.scope_all
        and not public.domain_limited(m.project_id, m.user_id))
      and not exists (
        select 1 from public.project p where p.id = m.project_id and p.owner_id = m.user_id
      )
  )
  select e.id
  from mine join public.register_entry e on e.project_id = mine.project_id
  where case
    when mine.kind = 'internal' then e.work_package_id is null
      or e.work_package_id = any (mine.packages)
    else e.work_package_id = any (mine.packages) and (
        select r.party_id from public.register_entry_party r
        where r.entry_id = e.id order by r.seq desc limit 1
      ) is not distinct from mine.party_id
  end;
$$;

create or replace function public.readable_documents() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  with mine as materialized (
    select m.project_id, m.party_id, y.kind,
      public.member_packages(m.project_id, m.user_id) as packages
    from public.party_member m join public.party y on y.id = m.party_id
    where m.user_id = (select auth.uid()) and m.revoked_at is null
      and not (y.kind = 'internal' and m.scope_all
        and not public.domain_limited(m.project_id, m.user_id))
      and not exists (
        select 1 from public.project p where p.id = m.project_id and p.owner_id = m.user_id
      )
  )
  select d.id
  from mine join public.document d on d.project_id = mine.project_id
  where case
    when mine.kind = 'internal' then not exists (
        select 1 from public.document_work_package l where l.document_id = d.id
      ) or exists (
        select 1 from public.document_work_package l
        where l.document_id = d.id and l.work_package_id = any (mine.packages)
      )
    else public.shareable_kind(d.type, d.piece_kind) and (
        (public.default_external_kind(d.type, d.piece_kind) and exists (
          select 1 from public.document_work_package l
          where l.document_id = d.id and l.work_package_id = any (mine.packages)
        ))
        or coalesce((
          select s.action = 'share' from public.document_share s
          where s.document_id = d.id and s.party_id = mine.party_id
          order by s.seq desc limit 1
        ), false)
      )
  end
  union
  select public.external_returns();
$$;

/**
 * Whether a person may follow a remark: the project's owner, or an internal account not revoked
 * that reads every package, or the remark's package (a remark without one: any) and its document.
 */
create or replace function public.remark_assignable(
  p_project_id uuid, p_user_id uuid, p_work_package_id uuid, p_document_id uuid
) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
      select 1 from public.project p where p.id = p_project_id and p.owner_id = p_user_id)
    or exists (
      select 1 from public.party_member m join public.party y on y.id = m.party_id
      where m.project_id = p_project_id and m.user_id = p_user_id and m.revoked_at is null
        and y.kind = 'internal'
        and ((m.scope_all and not public.domain_limited(p_project_id, p_user_id)) or (
          (p_work_package_id is null
            or p_work_package_id = any (public.member_packages(p_project_id, p_user_id)))
          -- As can_read_document for a limited account: a document of no package, or of one of
          -- its packages.
          and (not exists (
              select 1 from public.document_work_package l where l.document_id = p_document_id)
            or exists (
              select 1 from public.document_work_package l
              where l.document_id = p_document_id
                and l.work_package_id = any (public.member_packages(p_project_id, p_user_id))
            )))));
$$;

/**
 * The caller's membership: its party, whether it reads every work package (false once its domains
 * narrow it) and the work packages it is limited to. Security definer since it reads the effective
 * scope; it returns the caller's own row only.
 */
create or replace function public.my_access(p_project_id uuid)
returns table (party_id uuid, party_kind public.party_kind, scope_all boolean,
  work_package_ids uuid[])
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select m.party_id, y.kind,
    m.scope_all and not public.domain_limited(m.project_id, m.user_id),
    public.member_packages(m.project_id, m.user_id)
  from public.party_member m join public.party y on y.id = m.party_id
  where m.project_id = p_project_id and m.user_id = (select auth.uid()) and m.revoked_at is null;
$$;

/** The domains of each account of the project, for the parties screen (its members read it). */
create function public.member_domains(p_project_id uuid)
returns table (user_id uuid, domains public.trade_domain[], narrowed boolean)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select m.user_id,
    coalesce(array(
      select a.domain from public.account_domain a where a.user_id = m.user_id order by 1
    ), '{}'),
    public.domain_limited(p_project_id, m.user_id)
  from public.party_member m
  where m.project_id = p_project_id and public.access_level(p_project_id) = 'full';
$$;
revoke execute on function public.member_domains from public, anon, service_role;
grant execute on function public.member_domains to authenticated;
