-- R11 (docs/ROADMAP.md; steps 56 and 57 of docs/PLAN-v3.md): one access model. Parties of a
-- project (the contractor, `internal`, and each external design office), one party per account
-- per project, and a list of work packages per account. An internal account reads everything
-- (`full`, every account that existed before this migration) or only its work packages and the
-- rows common to the contractor (`limited`); an external account reads only the technical pieces
-- of its work packages, the pieces shared with its party and the register entries its party
-- produces (`external`). Deny by default: a revoked account, or any other one, reads nothing.
--
-- R11 only narrows: every existing member is backfilled `full`, and for `full` every rule below is
-- literally "all" (tests/db/access-model-migration.test.ts compares what each existing account
-- reads before and after this migration).
--
-- Decisions (maintainer, 2026-12-04, from the expert design):
--   D1 a piece linked to no work package is common to the contractor's own accounts and invisible
--      to an external party unless shared with it;
--   D2 the CCAP, the DPGF and the client's returns are never shared with an external party;
--   D3 an external account holds no project role (its writes come with R12's own functions);
--   D4 the scope is per account;
--   D5 no effective date for an external account in R11 (baseline rows are not read);
--   D6 an external account reads the events of its entries, the reason of a return included;
--   D7 an external account reads a validation status only through subject_status();
--   D8 signed links last five minutes (application side);
--   D9 an account is internal or external for the whole deployment, and only an internal account
--      creates a project. An account is internal unless it belongs to an external party: the
--      operator's accounts (`axr user-add`) and the contractor's are internal, an account invited
--      to a design office's party is external from then on (docs/DEPLOY.md).
--
-- Error codes: 42501 refusal (a role, the scope); AR030 a party rule; AR031 a sharing rule;
-- AR032 a confirmation is missing or out of date (the list of what an external party will read
-- must be the one an administrator confirmed). AR020 is taken by the TOTP attempt limit (R2).
--
-- Every helper and every user-callable security-definer function below checks the second factor
-- first (R2), and every new table gets the restrictive `second_factor` policy.

-- 1. Types and tables -----------------------------------------------------------------------------

create type public.party_kind as enum ('internal', 'external_design_office');
create type public.share_action as enum ('share', 'withdraw');

-- A party of a project. Only its name changes. The contractor's party has no name: the screens
-- show a catalog label.
create table public.party (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  kind public.party_kind not null,
  name text check (case when kind = 'internal' then name is null
    else name is not null and public.clean_label(name, 200) end),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (id, project_id)
);
create unique index party_internal_idx on public.party (project_id) where kind = 'internal';

-- One party per account per project, for ever: a row is never deleted nor moved to another party.
create table public.party_member (
  project_id uuid not null references public.project (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  party_id uuid not null,
  scope_all boolean not null,
  revoked_at timestamptz,
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (project_id, user_id),
  foreign key (party_id, project_id) references public.party (id, project_id)
);
create index party_member_user_idx on public.party_member (user_id);
create index party_member_party_idx on public.party_member (party_id);

-- The work packages an account is limited to (read when scope_all is false). A state table like
-- project_member: rows come and go through the functions below, each change in the audit chain.
create table public.member_work_package (
  id uuid not null default gen_random_uuid() unique,
  project_id uuid not null,
  user_id uuid not null,
  work_package_id uuid not null,
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (project_id, user_id, work_package_id),
  foreign key (project_id, user_id) references public.party_member (project_id, user_id)
    on delete cascade,
  foreign key (work_package_id, project_id) references public.work_package (id, project_id)
    on delete cascade
);
create index member_work_package_wp_idx on public.member_work_package (work_package_id);

-- A piece shared with an external party beyond its default kinds, or withdrawn. Insert-only; the
-- latest row of a piece and a party wins.
create table public.document_share (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  party_id uuid not null,
  action public.share_action not null,
  reason text check (reason is null or char_length(btrim(reason)) between 1 and 2000),
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  foreign key (party_id, project_id) references public.party (id, project_id)
);
create index document_share_document_idx on public.document_share (document_id, party_id, seq desc);

-- The party that produces a register entry. Insert-only; the latest row wins; no row means the
-- contractor. register_entry itself is untouched.
create table public.register_entry_party (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  entry_id uuid not null,
  party_id uuid not null,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (party_id, project_id) references public.party (id, project_id)
);
create index register_entry_party_entry_idx on public.register_entry_party (entry_id, seq desc);

create trigger party_refuse_update before update on public.party
for each row execute function public.refuse_update_except('name');
create trigger party_refuse_delete before delete on public.party
for each row execute function public.refuse_delete();
create trigger party_refuse_truncate before truncate on public.party
for each statement execute function public.refuse_truncate();
create trigger party_member_refuse_update before update on public.party_member
for each row execute function public.refuse_update_except('scope_all', 'revoked_at');
create trigger party_member_refuse_delete before delete on public.party_member
for each row execute function public.refuse_delete();
create trigger party_member_refuse_truncate before truncate on public.party_member
for each statement execute function public.refuse_truncate();
create trigger member_work_package_refuse_update before update on public.member_work_package
for each row execute function public.refuse_update();
create trigger document_share_refuse_update before update on public.document_share
for each row execute function public.refuse_update();
create trigger document_share_refuse_delete before delete on public.document_share
for each row execute function public.refuse_delete();
create trigger document_share_refuse_truncate before truncate on public.document_share
for each statement execute function public.refuse_truncate();
create trigger register_entry_party_refuse_update before update on public.register_entry_party
for each row execute function public.refuse_update();
create trigger register_entry_party_refuse_delete before delete on public.register_entry_party
for each row execute function public.refuse_delete();
create trigger register_entry_party_refuse_truncate before truncate on public.register_entry_party
for each statement execute function public.refuse_truncate();

-- 2. Backfill: one contractor party per project, every owner and member in it with every work
-- package. No existing row is rewritten; like the backfill of project_member (step 24), these rows
-- are written before the audit triggers exist, so the audit chain is unchanged.
insert into public.party (project_id, kind)
select p.id, 'internal' from public.project p;

insert into public.party_member (project_id, user_id, party_id, scope_all)
select x.project_id, x.user_id, y.id, true
from (
  select p.id as project_id, p.owner_id as user_id from public.project p
  union
  select m.project_id, m.user_id from public.project_member m
) x
join public.party y on y.project_id = x.project_id and y.kind = 'internal';

create trigger audit after insert or update on public.party
for each row execute function public.audit_row();
create trigger audit after insert or update on public.party_member
for each row execute function public.audit_row();
create trigger audit after insert or delete on public.member_work_package
for each row execute function public.audit_row();
create trigger audit after insert on public.document_share
for each row execute function public.audit_row();
create trigger audit after insert on public.register_entry_party
for each row execute function public.audit_row();

-- 3. Predicates ----------------------------------------------------------------------------------
-- All security definer (they read the party tables whatever their policies), second factor first.

/** 'full', 'limited', 'external', or null: what the caller is on the project. */
create function public.access_level(p_project_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select case
    when exists (
      select 1 from public.project p where p.id = p_project_id and p.owner_id = (select auth.uid())
    ) then 'full'
    else (
      select case
        when y.kind <> 'internal' then 'external'
        when m.scope_all then 'full'
        else 'limited'
      end
      from public.party_member m join public.party y on y.id = m.party_id
      where m.project_id = p_project_id and m.user_id = (select auth.uid())
        and m.revoked_at is null
    )
  end;
$$;

/** The caller's party on the project, while the membership is active. */
create function public.my_party(p_project_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select m.party_id from public.party_member m
  where m.project_id = p_project_id and m.user_id = (select auth.uid()) and m.revoked_at is null;
$$;

/** The work packages the caller is limited to on the project (empty when it reads them all). */
create function public.my_work_packages(p_project_id uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce(array_agg(w.work_package_id), '{}')
  from public.member_work_package w
  join public.party_member m on m.project_id = w.project_id and m.user_id = w.user_id
  where w.project_id = p_project_id and w.user_id = (select auth.uid()) and m.revoked_at is null;
$$;

/** The caller belongs, or belonged, to an external party of any project. */
create function public.is_external_account() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select exists (
    select 1 from public.party_member m join public.party y on y.id = m.party_id
    where m.user_id = (select auth.uid()) and y.kind <> 'internal'
  );
$$;

/**
 * A row of the work package (null: common to the contractor) is within the caller's scope.
 * Full: always. Limited: common rows and its packages. External: its packages only.
 */
create function public.in_scope(p_project_id uuid, p_work_package_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select case public.access_level(p_project_id)
    when 'full' then true
    when 'limited' then p_work_package_id is null
      or p_work_package_id = any (public.my_work_packages(p_project_id))
    when 'external' then p_work_package_id is not null
      and p_work_package_id = any (public.my_work_packages(p_project_id))
    else false
  end;
$$;

-- The kinds an external party reads by default, when linked to one of its work packages.
create function public.default_external_kind(p_type public.document_type, p_kind public.piece_kind)
returns boolean
language sql immutable set search_path = '' as $$
  select p_type = 'specification' and p_kind in ('cctp', 'drawing', 'technical_note', 'schedule');
$$;

-- A piece that may be shared with an external party: never the CCAP, the DPGF, nor a client's
-- return (review sheet, annotated PDF, BCF topics).
create function public.shareable_kind(p_type public.document_type, p_kind public.piece_kind)
returns boolean
language sql immutable set search_path = '' as $$
  select p_type = 'specification' and p_kind not in ('ccap', 'dpgf');
$$;

/** The latest share decision of a piece for a party is `share`. */
create function public.shared_with(p_document_id uuid, p_party_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select s.action = 'share' from public.document_share s
    where s.document_id = p_document_id and s.party_id = p_party_id
    order by s.seq desc limit 1
  ), false);
$$;

create function public.can_read_document(p_document_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select case public.access_level(d.project_id)
      when 'full' then true
      -- Every type and kind: its own staff reads the CCAP and the client's returns of its packages.
      when 'limited' then not exists (
          select 1 from public.document_work_package l where l.document_id = d.id
        ) or exists (
          select 1 from public.document_work_package l
          where l.document_id = d.id
            and l.work_package_id = any (public.my_work_packages(d.project_id))
        )
      when 'external' then public.shareable_kind(d.type, d.piece_kind) and (
          (public.default_external_kind(d.type, d.piece_kind) and exists (
            select 1 from public.document_work_package l
            where l.document_id = d.id
              and l.work_package_id = any (public.my_work_packages(d.project_id))
          ))
          or public.shared_with(d.id, public.my_party(d.project_id))
        )
      else false
    end
    from public.document d where d.id = p_document_id
  ), false);
$$;

create function public.can_read_entry(p_entry_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select case public.access_level(e.project_id)
      when 'full' then true
      when 'limited' then public.in_scope(e.project_id, e.work_package_id)
      when 'external' then public.in_scope(e.project_id, e.work_package_id) and (
          select r.party_id from public.register_entry_party r
          where r.entry_id = e.id order by r.seq desc limit 1
        ) is not distinct from public.my_party(e.project_id)
      else false
    end
    from public.register_entry e where e.id = p_entry_id
  ), false);
$$;

-- Set forms, evaluated once per statement, for the two large tables (fragment, citation): a text
-- match (`@@`) is not leakproof, so the policy runs on every fragment of a project before it.
-- Same meaning as the scalar predicates; tests/db/access-model.test.ts compares them.

/** The projects the caller reads in full. */
create function public.full_projects() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select p.id from public.project p where p.owner_id = (select auth.uid())
  union
  select m.project_id from public.party_member m join public.party y on y.id = m.party_id
  where m.user_id = (select auth.uid()) and m.revoked_at is null and y.kind = 'internal'
    and m.scope_all;
$$;

/** The documents the caller reads in the projects it does not read in full. */
create function public.readable_documents() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  with mine as (
    select m.project_id, m.party_id, y.kind,
      coalesce(array(
        select w.work_package_id from public.member_work_package w
        where w.project_id = m.project_id and w.user_id = m.user_id
      ), '{}') as packages
    from public.party_member m join public.party y on y.id = m.party_id
    where m.user_id = (select auth.uid()) and m.revoked_at is null
      and not (y.kind = 'internal' and m.scope_all)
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
  end;
$$;

/** A staged intake file the caller reads: full, or limited with a package in common or none. */
create function public.can_read_intake(p_project_id uuid, p_work_package_ids uuid[])
returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select case public.access_level(p_project_id)
    when 'full' then true
    when 'limited' then p_work_package_ids = '{}'
      or p_work_package_ids && public.my_work_packages(p_project_id)
    else false
  end;
$$;

/**
 * A stored object of the `documents` bucket the caller reads: everything of a project it reads in
 * full, otherwise only an object mapped to a row it reads (a document, the snapshot of a remark, a
 * staged intake file). An object mapped to no readable row is unreadable (fail closed).
 */
create function public.can_read_object(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select public.access_level(p.id) = 'full'
      or exists (
        select 1 from public.document d
        where d.project_id = p.id and d.storage_path = p_name and public.can_read_document(d.id)
      )
      or exists (
        select 1 from public.comment c
        where c.project_id = p.id and c.snapshot_path = p_name
          and public.access_level(p.id) = 'limited'
          and public.in_scope(p.id, c.work_package_id) and public.can_read_document(c.document_id)
      )
      or exists (
        select 1 from public.intake_file i
        where i.project_id = p.id and p.id::text || '/' || i.sha256 = p_name
          and public.can_read_intake(p.id, i.work_package_ids)
      )
    from public.project p where p.id::text = (storage.foldername(p_name))[1]
  ), false);
$$;

-- An internal member of the project, full or limited. Redefined on the parties: every account it
-- held before (owner, or a project_member row) is backfilled `full`, and a revoked account loses
-- its project_member rows with its membership.
create or replace function public.is_member(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce(public.access_level(p_project_id) in ('full', 'limited'), false);
$$;

/**
 * For writes: raises 42501 when a limited or external caller acts on a row outside its scope.
 * Silent for a full caller and for a non-member, whose refusal is the role check that follows.
 */
create function public.require_scope_of(p_table text, p_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_project uuid;
  v_ok boolean;
begin
  perform public.require_aal2();
  if p_id is null then
    return;
  end if;
  case p_table
    when 'deliverable' then
      select d.project_id, public.in_scope(d.project_id, d.work_package_id) into v_project, v_ok
      from public.deliverable d where d.id = p_id;
    when 'requirement' then
      select r.project_id, public.in_scope(r.project_id, r.work_package_id) into v_project, v_ok
      from public.requirement r where r.id = p_id;
    when 'requirement_version' then
      select r.project_id, public.in_scope(r.project_id, r.work_package_id) into v_project, v_ok
      from public.requirement_version v join public.requirement r on r.id = v.requirement_id
      where v.id = p_id;
    when 'submission' then
      select s.project_id, public.in_scope(s.project_id, s.work_package_id) into v_project, v_ok
      from public.submission s where s.id = p_id;
    when 'comment' then
      select c.project_id, public.in_scope(c.project_id, c.work_package_id)
          and public.can_read_document(c.document_id)
      into v_project, v_ok
      from public.comment c where c.id = p_id;
    when 'assessment' then
      select c.project_id, public.in_scope(c.project_id, c.work_package_id)
          and public.can_read_document(c.document_id)
      into v_project, v_ok
      from public.assessment a join public.comment c on c.id = a.comment_id where a.id = p_id;
    when 'register_entry' then
      select e.project_id, public.can_read_entry(e.id) into v_project, v_ok
      from public.register_entry e where e.id = p_id;
    when 'rule_check', 'check_input', 'check_result' then
      select k.project_id,
          (d.id is null or public.in_scope(d.project_id, d.work_package_id))
          and public.in_scope(r.project_id, r.work_package_id)
      into v_project, v_ok
      from public.rule_check k
      join public.requirement r on r.id = k.requirement_id
      left join public.deliverable d on d.id = k.deliverable_id
      where k.id = case p_table
        when 'rule_check' then p_id
        when 'check_input' then (select i.check_id from public.check_input i where i.id = p_id)
        else (select x.check_id from public.check_result x where x.id = p_id)
      end;
    when 'revision' then
      select d.project_id, public.in_scope(d.project_id, d.work_package_id) into v_project, v_ok
      from public.revision v join public.deliverable d on d.id = v.deliverable_id
      where v.id = p_id;
    when 'fragment' then
      select f.project_id, public.can_read_document(f.document_id) into v_project, v_ok
      from public.fragment f where f.id = p_id;
    when 'document' then
      select d.project_id, public.can_read_document(d.id) into v_project, v_ok
      from public.document d where d.id = p_id;
    when 'work_package' then
      select w.project_id, public.in_scope(w.project_id, w.id) into v_project, v_ok
      from public.work_package w where w.id = p_id;
    when 'intake_file' then
      select i.project_id, public.can_read_intake(i.project_id, i.work_package_ids)
      into v_project, v_ok
      from public.intake_file i where i.id = p_id;
    else
      raise exception 'no scope rule for %', p_table using errcode = 'invalid_parameter_value';
  end case;
  if v_project is not null and public.access_level(v_project) in ('limited', 'external')
     and not coalesce(v_ok, false) then
    raise exception 'outside the work packages of this account'
      using errcode = 'insufficient_privilege';
  end if;
end;
$$;

/** For project-wide writes and figures: raises 42501 for a limited or external caller. */
create function public.require_full_access(p_project_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if public.access_level(p_project_id) in ('limited', 'external') then
    raise exception 'this needs every work package of the project'
      using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- 4. Rules on the tables (triggers) --------------------------------------------------------------

create function public.party_member_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_kind public.party_kind := (select y.kind from public.party y where y.id = new.party_id);
begin
  if new.scope_all and v_kind <> 'internal' then
    raise exception 'only an account of the contractor reads every work package'
      using errcode = 'AR030';
  end if;
  if tg_op = 'INSERT' and exists (
    select 1 from public.party_member m join public.party y on y.id = m.party_id
    where m.user_id = new.user_id and m.project_id <> new.project_id
      and (y.kind = 'internal') <> (v_kind = 'internal')
  ) or (v_kind <> 'internal' and exists (
    select 1 from public.project p where p.owner_id = new.user_id
  )) then
    raise exception 'an account is internal or external for the whole deployment'
      using errcode = 'AR030';
  end if;
  if exists (select 1 from public.project p where p.id = new.project_id and p.owner_id = new.user_id)
     and (v_kind <> 'internal' or not new.scope_all or new.revoked_at is not null) then
    raise exception 'the owner of a project reads all of it' using errcode = 'AR030';
  end if;
  if not new.scope_all and exists (
    select 1 from public.project_member r
    where r.project_id = new.project_id and r.user_id = new.user_id
      and r.role in ('administrator', 'compliance_officer', 'management')
  ) then
    raise exception 'an administrator, a compliance officer and management read every work package'
      using errcode = 'AR030';
  end if;
  if v_kind <> 'internal' and (
    coalesce((select g.action = 'grant' from public.validator_grant g
      where g.user_id = new.user_id order by g.seq desc limit 1), false)
    or coalesce((select g.action = 'grant' from public.deployment_admin_grant g
      where g.user_id = new.user_id order by g.seq desc limit 1), false)
  ) then
    raise exception 'an account with deployment rights is internal' using errcode = 'AR030';
  end if;
  return new;
end;
$$;
create trigger party_member_rules before insert or update on public.party_member
for each row execute function public.party_member_rules();

-- A role only for an active account of the contractor's party. An account that has no party on
-- the project yet joins the contractor's party with every work package, as a role granted before
-- R11 made it a full member.
create function public.project_member_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_member public.party_member;
  v_kind public.party_kind;
begin
  select m.* into v_member from public.party_member m
  where m.project_id = new.project_id and m.user_id = new.user_id;
  if v_member.user_id is null then
    if exists (
      select 1 from public.party_member m join public.party y on y.id = m.party_id
      where m.user_id = new.user_id and y.kind <> 'internal'
    ) then
      raise exception 'an account of an external party holds no role' using errcode = 'AR030';
    end if;
    insert into public.party_member (project_id, user_id, party_id, scope_all, granted_by)
    select new.project_id, new.user_id, y.id, true, new.granted_by
    from public.party y where y.project_id = new.project_id and y.kind = 'internal';
    return new;
  end if;
  select y.kind into v_kind from public.party y where y.id = v_member.party_id;
  if v_kind <> 'internal' then
    raise exception 'an account of an external party holds no role' using errcode = 'AR030';
  end if;
  if v_member.revoked_at is not null then
    raise exception 'this account was revoked from the project: restore it first'
      using errcode = 'AR030';
  end if;
  if not v_member.scope_all and new.role in ('administrator', 'compliance_officer', 'management')
  then
    raise exception 'an administrator, a compliance officer and management read every work package'
      using errcode = 'AR030';
  end if;
  return new;
end;
$$;
create trigger project_member_rules before insert on public.project_member
for each row execute function public.project_member_rules();

-- Deployment rights only for an internal account (granted by the database owner, docs/DEPLOY.md).
create function public.refuse_external_grant() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.action = 'grant' and exists (
    select 1 from public.party_member m join public.party y on y.id = m.party_id
    where m.user_id = new.user_id and y.kind <> 'internal'
  ) then
    raise exception 'an account of an external party holds no deployment right'
      using errcode = 'AR030';
  end if;
  return new;
end;
$$;
create trigger refuse_external_grant before insert on public.validator_grant
for each row execute function public.refuse_external_grant();
create trigger refuse_external_grant before insert on public.deployment_admin_grant
for each row execute function public.refuse_external_grant();

create function public.document_share_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_document public.document;
begin
  if (select y.kind from public.party y where y.id = new.party_id) = 'internal' then
    raise exception 'a piece is shared with an external party' using errcode = 'AR031';
  end if;
  select d.* into v_document from public.document d where d.id = new.document_id;
  if new.action = 'share' and not public.shareable_kind(v_document.type, v_document.piece_kind)
  then
    raise exception 'the CCAP, the DPGF and the client''s returns are never shared'
      using errcode = 'AR031';
  end if;
  return new;
end;
$$;
create trigger document_share_rules before insert on public.document_share
for each row execute function public.document_share_rules();

create function public.register_entry_party_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select y.kind from public.party y where y.id = new.party_id) <> 'internal' and (
    select e.work_package_id from public.register_entry e where e.id = new.entry_id
  ) is null then
    raise exception 'an entry produced by an external party belongs to a work package'
      using errcode = 'AR030';
  end if;
  return new;
end;
$$;
create trigger register_entry_party_rules before insert on public.register_entry_party
for each row execute function public.register_entry_party_rules();

-- A new project: the contractor's party, its owner in it with every work package, then the
-- owner's roles as before.
create or replace function public.project_bootstrap_members() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_party uuid;
begin
  insert into public.party (project_id, kind, created_by)
  values (new.id, 'internal', new.owner_id)
  returning id into v_party;
  insert into public.party_member (project_id, user_id, party_id, scope_all, granted_by)
  values (new.id, new.owner_id, v_party, true, new.owner_id);
  insert into public.project_member (project_id, user_id, role)
  values (new.id, new.owner_id, 'administrator'), (new.id, new.owner_id, 'change_manager'),
    (new.id, new.owner_id, 'producer');
  return new;
end;
$$;

-- 5. Row-level security --------------------------------------------------------------------------

alter table public.party enable row level security;
alter table public.party_member enable row level security;
alter table public.member_work_package enable row level security;
alter table public.document_share enable row level security;
alter table public.register_entry_party enable row level security;
do $$
declare
  t text;
begin
  foreach t in array array['party', 'party_member', 'member_work_package', 'document_share',
    'register_entry_party'] loop
    execute format('create policy second_factor on public.%I as restrictive for all to authenticated '
      'using ((select public.require_aal2())) with check ((select public.require_aal2()))', t);
  end loop;
end;
$$;
revoke all on public.party, public.party_member, public.member_work_package,
  public.document_share, public.register_entry_party from anon, authenticated;
grant select on public.party, public.party_member, public.member_work_package,
  public.document_share, public.register_entry_party to authenticated;

create policy party_select on public.party for select to authenticated
  using (public.is_member(project_id) or id = public.my_party(project_id)
    or (kind = 'internal' and public.access_level(project_id) = 'external'));
create policy party_member_select on public.party_member for select to authenticated
  using (public.is_member(project_id) or party_id = public.my_party(project_id));
create policy member_work_package_select on public.member_work_package for select
  to authenticated
  using (public.is_member(project_id)
    or (user_id = (select auth.uid()) and public.access_level(project_id) = 'external'));
create policy document_share_select on public.document_share for select to authenticated
  using (public.is_member(project_id));
create policy register_entry_party_select on public.register_entry_party for select
  to authenticated
  using (public.is_member(project_id));

-- Project creation: an internal account only (hole 1 of the design).
drop policy project_insert on public.project;
create policy project_insert on public.project for insert to authenticated
  with check (owner_id = (select auth.uid()) and not (select public.is_external_account()));

-- Each policy that read `is_member` is replaced. Owner policies (`*_select` on owns_project) stay:
-- the owner is always full.
drop policy project_member_select on public.project;
create policy project_member_select on public.project for select to authenticated
  using (public.access_level(id) is not null);

drop policy project_member_select_own on public.project_member;
create policy project_member_select_own on public.project_member for select to authenticated
  using (public.is_member(project_id));

drop policy work_package_select on public.work_package;
create policy work_package_select on public.work_package for select to authenticated
  using (public.is_member(project_id) or public.in_scope(project_id, id));

drop policy document_member_select on public.document;
create policy document_member_select on public.document for select to authenticated
  using (public.can_read_document(id));

-- An external account never learns the id of a package outside its list.
drop policy document_work_package_select on public.document_work_package;
create policy document_work_package_select on public.document_work_package for select
  to authenticated
  using (public.can_read_document(document_id)
    and (public.is_member(project_id) or public.in_scope(project_id, work_package_id)));

drop policy fragment_member_select on public.fragment;
create policy fragment_member_select on public.fragment for select to authenticated
  using (project_id in (select public.full_projects())
    or document_id in (select public.readable_documents()));

-- D5: the baseline's reasons are ours; no effective date for an external account in R11.
drop policy baseline_entry_select on public.baseline_entry;
create policy baseline_entry_select on public.baseline_entry for select to authenticated
  using (public.is_member(project_id) and public.can_read_document(document_id));

drop policy precedence_order_select on public.precedence_order;
create policy precedence_order_select on public.precedence_order for select to authenticated
  using (public.is_member(project_id));
drop policy precedence_rank_select on public.precedence_rank;
create policy precedence_rank_select on public.precedence_rank for select to authenticated
  using (public.is_member(project_id));

drop policy intake_file_select on public.intake_file;
create policy intake_file_select on public.intake_file for select to authenticated
  using (public.can_read_intake(project_id, work_package_ids));

drop policy comment_member_select on public.comment;
create policy comment_member_select on public.comment for select to authenticated
  using (public.access_level(project_id) = 'full'
    or (public.access_level(project_id) = 'limited'
      and public.in_scope(project_id, work_package_id) and public.can_read_document(document_id)));

drop policy assessment_member_select on public.assessment;
create policy assessment_member_select on public.assessment for select to authenticated
  using (public.access_level(project_id) = 'full'
    or (public.access_level(project_id) = 'limited'
      and exists (select 1 from public.comment c where c.id = comment_id)));

drop policy remark_sort_select on public.remark_sort;
create policy remark_sort_select on public.remark_sort for select to authenticated
  using (public.access_level(project_id) = 'full'
    or (public.access_level(project_id) = 'limited'
      and exists (select 1 from public.comment c where c.id = comment_id)));

drop policy citation_member_select on public.citation;
create policy citation_member_select on public.citation for select to authenticated
  using (project_id in (select public.full_projects())
    or (public.access_level(project_id) = 'limited'
      and exists (select 1 from public.assessment a where a.id = assessment_id)));

drop policy submission_member_select on public.submission;
create policy submission_member_select on public.submission for select to authenticated
  using (public.is_member(project_id) and public.in_scope(project_id, work_package_id));

drop policy review_return_member_select on public.review_return;
create policy review_return_member_select on public.review_return for select to authenticated
  using (public.is_member(project_id) and public.can_read_document(document_id));

drop policy review_code_meaning_select on public.review_code_meaning;
create policy review_code_meaning_select on public.review_code_meaning for select
  to authenticated using (public.is_member(project_id));
drop policy review_sheet_mapping_select on public.review_sheet_mapping;
create policy review_sheet_mapping_select on public.review_sheet_mapping for select
  to authenticated using (public.is_member(project_id));
drop policy reply_sheet_template_select on public.reply_sheet_template;
create policy reply_sheet_template_select on public.reply_sheet_template for select
  to authenticated using (public.is_member(project_id));

drop policy register_entry_select on public.register_entry;
create policy register_entry_select on public.register_entry for select to authenticated
  using (public.can_read_entry(id));
-- D6: the events of its entries, with the reason of a return, which is written for the drafter.
drop policy register_index_event_select on public.register_index_event;
create policy register_index_event_select on public.register_index_event for select
  to authenticated using (public.can_read_entry(entry_id));
drop policy register_pin_select on public.register_pin;
create policy register_pin_select on public.register_pin for select to authenticated
  using (public.is_member(project_id) and public.can_read_entry(entry_id));
drop policy register_status_record_select on public.register_status_record;
create policy register_status_record_select on public.register_status_record for select
  to authenticated using (public.is_member(project_id) and public.can_read_entry(entry_id));

drop policy register_entry_insert on public.register_entry;
create policy register_entry_insert on public.register_entry for insert to authenticated
  with check (created_by = auth.uid()
    and public.has_role(project_id, array['change_manager', 'producer']::public.project_role[])
    and public.in_scope(project_id, work_package_id));
drop policy register_pin_insert on public.register_pin;
create policy register_pin_insert on public.register_pin for insert to authenticated
  with check (created_by = auth.uid()
    and public.has_role(project_id, array['change_manager']::public.project_role[])
    and public.can_read_entry(entry_id));
drop policy register_status_record_insert on public.register_status_record;
create policy register_status_record_insert on public.register_status_record for insert
  to authenticated
  with check (created_by = auth.uid()
    and public.has_role(project_id, array['change_manager']::public.project_role[])
    and public.can_read_entry(entry_id));

drop policy requirement_member_select on public.requirement;
create policy requirement_member_select on public.requirement for select to authenticated
  using (public.is_member(project_id) and public.in_scope(project_id, work_package_id));
drop policy requirement_version_member_select on public.requirement_version;
create policy requirement_version_member_select on public.requirement_version for select
  to authenticated
  using (public.access_level(project_id) = 'full'
    or (public.access_level(project_id) = 'limited'
      and exists (select 1 from public.requirement r where r.id = requirement_id)));
drop policy requirement_scan_member_select on public.requirement_scan;
create policy requirement_scan_member_select on public.requirement_scan for select
  to authenticated
  using (public.access_level(project_id) = 'full'
    or (public.access_level(project_id) = 'limited'
      and exists (select 1 from public.fragment f where f.id = fragment_id)));

drop policy deliverable_member_select on public.deliverable;
create policy deliverable_member_select on public.deliverable for select to authenticated
  using (public.is_member(project_id) and public.in_scope(project_id, work_package_id));
drop policy revision_select on public.revision;
create policy revision_select on public.revision for select to authenticated
  using (public.access_level(project_id) = 'full'
    or (public.access_level(project_id) = 'limited'
      and exists (select 1 from public.deliverable d where d.id = deliverable_id)));
drop policy revision_transition_select on public.revision_transition;
create policy revision_transition_select on public.revision_transition for select
  to authenticated
  using (public.access_level(project_id) = 'full'
    or (public.access_level(project_id) = 'limited'
      and exists (select 1 from public.revision r where r.id = revision_id)));
drop policy derogation_select on public.derogation;
create policy derogation_select on public.derogation for select to authenticated
  using (public.access_level(project_id) = 'full'
    or (public.access_level(project_id) = 'limited'
      and exists (select 1 from public.revision r where r.id = revision_id)));

drop policy rule_check_member_select on public.rule_check;
create policy rule_check_member_select on public.rule_check for select to authenticated
  using (public.access_level(project_id) = 'full'
    or (public.access_level(project_id) = 'limited'
      and exists (select 1 from public.requirement r where r.id = requirement_id)
      and (deliverable_id is null
        or exists (select 1 from public.deliverable d where d.id = deliverable_id))));
drop policy check_input_member_select on public.check_input;
create policy check_input_member_select on public.check_input for select to authenticated
  using (public.access_level(project_id) = 'full'
    or (public.access_level(project_id) = 'limited'
      and exists (select 1 from public.rule_check k where k.id = check_id)));
drop policy check_result_member_select on public.check_result;
create policy check_result_member_select on public.check_result for select to authenticated
  using (public.access_level(project_id) = 'full'
    or (public.access_level(project_id) = 'limited'
      and exists (select 1 from public.rule_check k where k.id = check_id)));
drop policy check_revalidation_select on public.check_revalidation;
create policy check_revalidation_select on public.check_revalidation for select
  to authenticated
  using (public.access_level(project_id) = 'full'
    or (public.access_level(project_id) = 'limited'
      and exists (select 1 from public.rule_check k where k.id = check_id)));

-- The audit trail spans work packages: full accounts only, as before for every member.
drop policy audit_event_select on public.audit_event;
create policy audit_event_select on public.audit_event for select to authenticated
  using (project_id is not null and public.access_level(project_id) = 'full'
    and (table_name <> all (array['feedback', 'bug_report', 'feedback_triage'])
      or public.has_role(project_id, array['administrator']::public.project_role[])));

-- D7: an external account reads a validation status only, through subject_status().
drop policy validation_decision_select on public.validation_decision;
create policy validation_decision_select on public.validation_decision for select
  to authenticated using (not (select public.is_external_account()));
drop policy validation_subject_select on public.validation_subject;
create policy validation_subject_select on public.validation_subject for select
  to authenticated using (not (select public.is_external_account()));

-- Stored files follow the rows (R8a's rule, now per row for a limited or external account).
drop policy documents_select on storage.objects;
create policy documents_select on storage.objects for select to authenticated
  using (bucket_id = 'documents' and public.can_read_object(name));

-- 6. Functions that return rows or content, and role-guarded writes -------------------------------

-- Members of a project with their roles: the contractor's accounts read them all, an external
-- account the accounts of its own party (which hold no role).
create or replace function public.project_members(p_project_id uuid)
returns table (user_id uuid, email text, role public.project_role, granted_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select m.user_id, u.email::text, m.role, m.granted_at
  from public.project_member m join auth.users u on u.id = m.user_id
  where m.project_id = p_project_id and public.is_member(p_project_id)
  union all
  select m.user_id, u.email::text, null, m.granted_at
  from public.party_member m join auth.users u on u.id = m.user_id
  where m.project_id = p_project_id and m.revoked_at is null
    and public.access_level(p_project_id) = 'external'
    and m.party_id = public.my_party(p_project_id)
  order by 2, 3;
$$;

-- An external account may report a bug too.
create or replace function public.report_bug(p_project_id uuid, p_screen text, p_action text,
  p_comment text, p_app_version text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null
     or (p_project_id is not null and public.access_level(p_project_id) is null) then
    raise exception 'project not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.bug_report (project_id, screen, action, comment, app_version, author_id)
  values (p_project_id, p_screen, nullif(btrim(p_action), ''), p_comment, p_app_version,
    auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- After the second-factor check, each function below checks the scope of its target row
-- (require_scope_of) or needs every work package (require_full_access). The statement is put first
-- in each function's current body, as the R2 migration did: `create or replace` keeps owner and
-- grants, and nothing else of the body changes.
do $$
declare
  f record;
  v_def text;
begin
  for f in
    select p.oid, p.proname, x.stmt
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    join (values
      ('sort_remarks', 'perform public.require_scope_of(''comment'', x) from unnest(p_comment_ids) x;'),
      ('record_index_event', 'perform public.require_scope_of(''register_entry'', p_entry_id);'),
      ('create_check', 'perform public.require_scope_of(''deliverable'', p_deliverable_id), public.require_scope_of(''requirement'', p_requirement_id);'),
      ('enter_check_input', 'perform public.require_scope_of(''rule_check'', p_check_id), public.require_scope_of(''fragment'', p_fragment_id), public.require_scope_of(''document'', p_document_id);'),
      ('decide_check_input', 'perform public.require_scope_of(''check_input'', p_revises_id);'),
      ('decide_not_applicable', 'perform public.require_scope_of(''rule_check'', p_check_id);'),
      ('prepare_check_run', 'perform public.require_scope_of(''rule_check'', p_check_id);'),
      ('submit_revision', 'perform public.require_scope_of(''deliverable'', p_deliverable_id);'),
      ('deliverable_digest', 'perform public.require_scope_of(''deliverable'', p_deliverable_id);'),
      ('check_revision', 'perform public.require_scope_of(''revision'', p_revision_id);'),
      ('approve_revision', 'perform public.require_scope_of(''revision'', p_revision_id);'),
      ('grant_derogation', 'perform public.require_scope_of(''revision'', p_revision_id);'),
      ('propose_requirement', 'perform public.require_scope_of(''fragment'', p_fragment_id);'),
      ('decide_requirement', 'perform public.require_scope_of(''requirement_version'', p_revises_id), public.require_scope_of(''fragment'', p_fragment_id);'),
      ('mark_fragment_examined', 'perform public.require_scope_of(''fragment'', p_fragment_id);'),
      ('record_baseline_entry', 'perform public.require_scope_of(''document'', p_document_id);'),
      ('set_work_package', 'perform public.require_scope_of(p_table, p_row_id), public.require_scope_of(''work_package'', p_work_package_id) where p_table in (''comment'', ''submission'', ''deliverable'', ''requirement'');'),
      ('send_feedback', 'perform public.require_scope_of(p_subject_kind::text, p_subject_id);'),
      ('create_work_package', 'perform public.require_full_access(p_project_id);'),
      ('rename_work_package', 'perform public.require_full_access((select w.project_id from public.work_package w where w.id = p_work_package_id));'),
      ('record_precedence_order', 'perform public.require_full_access(p_project_id);'),
      ('save_reply_sheet_template', 'perform public.require_full_access(p_project_id);'),
      ('grant_role', 'perform public.require_full_access(p_project_id);'),
      ('revoke_role', 'perform public.require_full_access(p_project_id);'),
      ('create_sampled_audit', 'perform public.require_full_access(p_project_id);'),
      ('dashboard_counts', 'perform public.require_full_access(p_project_id);'),
      ('dashboard_items', 'perform public.require_full_access(p_project_id);')
    ) as x (name, stmt) on x.name = p.proname
    where n.nspname = 'public'
  loop
    v_def := pg_get_functiondef(f.oid);
    -- The current second-factor check, if any, is taken out and put back first.
    v_def := regexp_replace(v_def, '(\$function\$.*?\mbegin\M)\s*perform public\.require_aal2\(\);',
      '\1');
    v_def := regexp_replace(v_def, '(\$function\$.*?\mbegin\M)',
      E'\\1\n  perform public.require_aal2();\n  ' || replace(f.stmt, '\', '\\'));
    execute v_def;
    if not (select position(f.stmt in p.prosrc) > 0
              and p.prosrc ~ '\mbegin\s+perform public\.require_aal2\(\);\s+perform public\.require_'
            from pg_proc p where p.oid = f.oid) then
      raise exception 'could not put the scope check first in %', f.proname;
    end if;
  end loop;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosrc ~ 'perform public\.require_(scope_of|full_access)\(')
     <> 27 then
    raise exception 'a function to scope is missing';
  end if;
end;
$$;

-- Linking a piece to a work package an external account holds lets its party read it: the caller
-- confirms after seeing what the party will read (link_exposure, party_read_list), or the link is
-- refused (AR032). An import that links pieces (import_specification, the bulk intake) calls this
-- without confirmation, so it fails closed: such a piece is linked from the contract screen.
drop function public.link_document_work_package(uuid, uuid);
create function public.link_document_work_package(
  p_document_id uuid,
  p_work_package_id uuid,
  p_confirm_external boolean default false
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
begin
  perform public.require_aal2();
  v_project_id := (select d.project_id from public.document d where d.id = p_document_id);
  perform public.require_role(v_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_scope_of('document', p_document_id),
    public.require_scope_of('work_package', p_work_package_id);
  if not coalesce(p_confirm_external, false)
     and exists (select 1 from public.link_exposure(p_document_id, p_work_package_id)) then
    raise exception 'an external party will read this piece: confirm what it will read'
      using errcode = 'AR032';
  end if;
  -- The composite keys refuse a work package of another project.
  insert into public.document_work_package (project_id, document_id, work_package_id)
  values (v_project_id, p_document_id, p_work_package_id)
  on conflict do nothing;
end;
$$;

-- 7. Parties: reads and writes for the screens ------------------------------------------------------

/** The caller's party, its kind, and its work packages on a project (security invoker). */
create function public.my_access(p_project_id uuid)
returns table (party_id uuid, party_kind public.party_kind, scope_all boolean,
  work_package_ids uuid[])
language sql stable security invoker set search_path = '' as $$
  select m.party_id, y.kind, m.scope_all,
    array(select w.work_package_id from public.member_work_package w
      where w.project_id = m.project_id and w.user_id = m.user_id order by 1)
  from public.party_member m join public.party y on y.id = m.party_id
  where m.project_id = p_project_id and m.user_id = (select auth.uid()) and m.revoked_at is null;
$$;

/** The accounts of each party of a project, with their e-mail and work packages. */
create function public.party_members(p_project_id uuid)
returns table (party_id uuid, user_id uuid, email text, scope_all boolean,
  revoked_at timestamptz, work_package_ids uuid[])
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select m.party_id, m.user_id, u.email::text, m.scope_all, m.revoked_at,
    array(select w.work_package_id from public.member_work_package w
      where w.project_id = m.project_id and w.user_id = m.user_id order by 1)
  from public.party_member m join auth.users u on u.id = m.user_id
  where m.project_id = p_project_id
    and (public.is_member(p_project_id) or m.party_id = public.my_party(p_project_id))
  order by m.party_id, u.email;
$$;

/**
 * What an external party reads, item by item: with p_work_package_ids, what an account of the
 * party with that list would read; without, what its active accounts read together. Administrators
 * and change managers see it before they give access (the activation list).
 */
create function public.party_read_list(p_party_id uuid, p_work_package_ids uuid[] default null)
returns table (item text, id uuid, kind text, label text, work_package_ids uuid[])
language plpgsql stable security definer set search_path = '' as $$
declare
  v_party public.party;
  v_packages uuid[];
begin
  perform public.require_aal2();
  select y.* into v_party from public.party y where y.id = p_party_id;
  perform public.require_role(v_party.project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_full_access(v_party.project_id);
  if v_party.kind = 'internal' then
    raise exception 'the contractor''s party reads by account, not by list'
      using errcode = 'AR030';
  end if;
  v_packages := coalesce(p_work_package_ids, array(
    select w.work_package_id from public.member_work_package w
    join public.party_member m on m.project_id = w.project_id and m.user_id = w.user_id
    where m.party_id = p_party_id and m.revoked_at is null
  ));
  return query
  select 'document'::text, d.id, d.piece_kind::text, d.file_name,
    array(select l.work_package_id from public.document_work_package l
      where l.document_id = d.id and l.work_package_id = any (v_packages) order by 1)
  from public.document d
  where d.project_id = v_party.project_id
    and public.shareable_kind(d.type, d.piece_kind) and (
      (public.default_external_kind(d.type, d.piece_kind) and exists (
        select 1 from public.document_work_package l
        where l.document_id = d.id and l.work_package_id = any (v_packages)))
      or coalesce((select s.action = 'share' from public.document_share s
        where s.document_id = d.id and s.party_id = p_party_id order by s.seq desc limit 1), false)
    )
  union all
  select 'register_entry', e.id, e.kind::text, e.code || ' ' || e.title, array[e.work_package_id]
  from public.register_entry e
  where e.project_id = v_party.project_id and e.work_package_id = any (v_packages)
    and (select r.party_id from public.register_entry_party r
      where r.entry_id = e.id order by r.seq desc limit 1) = p_party_id
  order by 1, 3, 4;
end;
$$;

/** The external parties that would read a piece once linked to a work package, and do not yet. */
create function public.link_exposure(p_document_id uuid, p_work_package_id uuid)
returns table (party_id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select distinct y.id, y.name
  from public.document d
  join public.party_member m on m.project_id = d.project_id and m.revoked_at is null
  join public.party y on y.id = m.party_id and y.kind <> 'internal'
  join public.member_work_package w on w.project_id = m.project_id and w.user_id = m.user_id
    and w.work_package_id = p_work_package_id
  where d.id = p_document_id
    and public.has_role(d.project_id, array['administrator', 'change_manager']::public.project_role[])
    and public.default_external_kind(d.type, d.piece_kind)
    and not exists (select 1 from public.document_work_package l
      where l.document_id = d.id and l.work_package_id = p_work_package_id)
  order by 2;
$$;

-- The set of ids an account of the party with this list would read equals the confirmed set.
create function public.require_confirmed_list(p_party_id uuid, p_work_package_ids uuid[],
  p_confirmed_ids uuid[])
returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if p_confirmed_ids is null or exists (
    (select r.id from public.party_read_list(p_party_id, p_work_package_ids) r
     except select unnest(p_confirmed_ids))
    union all
    (select unnest(p_confirmed_ids)
     except select r.id from public.party_read_list(p_party_id, p_work_package_ids) r)
  ) then
    raise exception 'confirm the list of what this account will read, as it stands now'
      using errcode = 'AR032';
  end if;
end;
$$;

create function public.create_party(p_project_id uuid, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
  insert into public.party (project_id, kind, name, created_by)
  values (p_project_id, 'external_design_office', btrim(p_name), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.rename_party(p_party_id uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_party public.party;
begin
  perform public.require_aal2();
  select y.* into v_party from public.party y where y.id = p_party_id;
  perform public.require_role(v_party.project_id, array['administrator']::public.project_role[]);
  if v_party.kind = 'internal' then
    raise exception 'the contractor''s party keeps its label' using errcode = 'AR030';
  end if;
  update public.party set name = btrim(p_name) where id = p_party_id;
end;
$$;

-- Replaces an account's list of work packages (rows removed and added, each in the audit chain).
create function public.replace_work_packages(p_project_id uuid, p_user_id uuid,
  p_work_package_ids uuid[])
returns void
language sql security definer set search_path = '' as $$
  select public.require_aal2();
  delete from public.member_work_package w
  where w.project_id = p_project_id and w.user_id = p_user_id
    and w.work_package_id <> all (coalesce(p_work_package_ids, '{}'));
  insert into public.member_work_package (project_id, user_id, work_package_id, granted_by)
  select p_project_id, p_user_id, x, auth.uid()
  from unnest(coalesce(p_work_package_ids, '{}')) as x
  on conflict do nothing;
$$;

/**
 * Adds an account to a party. A null list: every work package (contractor's party only). For an
 * external party the list of what the account will read must be the one the caller confirmed.
 */
create function public.add_party_member(
  p_party_id uuid,
  p_email text,
  p_work_package_ids uuid[] default null,
  p_confirmed_ids uuid[] default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_party public.party;
  v_user_id uuid;
begin
  perform public.require_aal2();
  select y.* into v_party from public.party y where y.id = p_party_id;
  perform public.require_role(v_party.project_id, array['administrator']::public.project_role[]);
  select u.id into v_user_id from auth.users u where lower(u.email) = lower(btrim(p_email));
  if v_user_id is null then
    raise exception 'no account with this e-mail' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from public.party_member m
             where m.project_id = v_party.project_id and m.user_id = v_user_id) then
    raise exception 'this account already belongs to a party of this project'
      using errcode = 'AR030';
  end if;
  if v_party.kind <> 'internal' then
    if p_work_package_ids is null then
      raise exception 'an account of an external party has a list of work packages'
        using errcode = 'AR030';
    end if;
    perform public.require_confirmed_list(p_party_id, p_work_package_ids, p_confirmed_ids);
  end if;
  insert into public.party_member (project_id, user_id, party_id, scope_all, granted_by)
  values (v_party.project_id, v_user_id, p_party_id, p_work_package_ids is null, auth.uid());
  perform public.replace_work_packages(v_party.project_id, v_user_id, p_work_package_ids);
  return v_user_id;
end;
$$;

create function public.set_member_scope(
  p_project_id uuid,
  p_user_id uuid,
  p_work_package_ids uuid[],
  p_confirmed_ids uuid[] default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_member public.party_member;
  v_kind public.party_kind;
begin
  perform public.require_aal2();
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
  select m.* into v_member from public.party_member m
  where m.project_id = p_project_id and m.user_id = p_user_id;
  if v_member.user_id is null or v_member.revoked_at is not null then
    raise exception 'no active account of this project' using errcode = 'no_data_found';
  end if;
  select y.kind into v_kind from public.party y where y.id = v_member.party_id;
  if v_kind <> 'internal' then
    if p_work_package_ids is null then
      raise exception 'an account of an external party has a list of work packages'
        using errcode = 'AR030';
    end if;
    perform public.require_confirmed_list(v_member.party_id, p_work_package_ids, p_confirmed_ids);
  end if;
  update public.party_member set scope_all = p_work_package_ids is null
  where project_id = p_project_id and user_id = p_user_id
    and scope_all is distinct from (p_work_package_ids is null);
  perform public.replace_work_packages(p_project_id, p_user_id, p_work_package_ids);
end;
$$;

/** Ends an account's access to a project: its roles and work packages go in the same step. */
create function public.revoke_party_member(p_project_id uuid, p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
  if p_user_id = auth.uid() then
    raise exception 'an administrator does not revoke their own account'
      using errcode = 'insufficient_privilege';
  end if;
  update public.party_member set revoked_at = now()
  where project_id = p_project_id and user_id = p_user_id and revoked_at is null;
  if not found then
    raise exception 'no active account of this project' using errcode = 'no_data_found';
  end if;
  delete from public.project_member m where m.project_id = p_project_id and m.user_id = p_user_id;
  delete from public.member_work_package w
  where w.project_id = p_project_id and w.user_id = p_user_id;
end;
$$;

/** Gives a revoked account back its membership, with no role and no work package. */
create function public.restore_party_member(p_project_id uuid, p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
  update public.party_member set revoked_at = null
  where project_id = p_project_id and user_id = p_user_id and revoked_at is not null;
  if not found then
    raise exception 'no revoked account of this project' using errcode = 'no_data_found';
  end if;
end;
$$;

create function public.assign_register_entry(p_entry_id uuid, p_party_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project_id := (select e.project_id from public.register_entry e where e.id = p_entry_id);
  perform public.require_role(v_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_scope_of('register_entry', p_entry_id);
  insert into public.register_entry_party (project_id, entry_id, party_id, author_id)
  values (v_project_id, p_entry_id, p_party_id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.share_document(p_document_id uuid, p_party_id uuid,
  p_action public.share_action, p_reason text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project_id := (select d.project_id from public.document d where d.id = p_document_id);
  perform public.require_role(v_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_scope_of('document', p_document_id);
  insert into public.document_share (project_id, document_id, party_id, action, reason, author_id)
  values (v_project_id, p_document_id, p_party_id, p_action, nullif(btrim(p_reason), ''),
    auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 8. Grants --------------------------------------------------------------------------------------

revoke execute on function public.access_level, public.my_party, public.my_work_packages,
  public.is_external_account, public.in_scope, public.default_external_kind,
  public.shareable_kind, public.shared_with, public.can_read_document, public.can_read_entry,
  public.full_projects, public.readable_documents, public.can_read_intake, public.can_read_object,
  public.require_scope_of, public.require_full_access, public.party_member_rules,
  public.project_member_rules, public.refuse_external_grant, public.document_share_rules,
  public.register_entry_party_rules, public.link_document_work_package, public.my_access,
  public.party_members, public.party_read_list, public.link_exposure,
  public.require_confirmed_list, public.create_party, public.rename_party,
  public.replace_work_packages, public.add_party_member, public.set_member_scope,
  public.revoke_party_member, public.restore_party_member, public.assign_register_entry,
  public.share_document
  from public, anon, authenticated;
-- Predicates the policies call as the user, and the functions of the screens.
grant execute on function public.access_level, public.my_party, public.my_work_packages,
  public.is_external_account, public.in_scope, public.default_external_kind,
  public.shareable_kind, public.shared_with, public.can_read_document, public.can_read_entry,
  public.full_projects, public.readable_documents, public.can_read_intake, public.can_read_object,
  public.link_document_work_package, public.my_access, public.party_members,
  public.party_read_list, public.link_exposure, public.create_party, public.rename_party,
  public.add_party_member, public.set_member_scope, public.revoke_party_member,
  public.restore_party_member, public.assign_register_entry, public.share_document
  to authenticated;
