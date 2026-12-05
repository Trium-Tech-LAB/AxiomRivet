-- R36 (step 68 second half and step 67 "applicable edition" of docs/PLAN-v3.md, amended by
-- docs/ROADMAP.md): precedence on the change-order side, and the edition of a standard that
-- applies.
--
-- Rule (maintainer, 2026-12-04, answers T2 and A3): a contract value stays the stricter one only
-- between pieces of the same rank at the same date. A change order accepted and in force replaces
-- the value of the piece it amends from its effective date, even when less demanding: it is a new
-- version of the same requirement (R35), so "the more demanding applies" is never applied between
-- a piece and the change order that amends it. A requirement a change order introduces is on the
-- contract side, like the signed pieces. A regulation, or a standard made mandatory, still
-- applies whatever the contract or its change orders say.
--
-- Applicable edition: a voluntary standard applies through the contract piece that cites it, at
-- the edition in force on that piece's effective date; a regulation or a mandatory standard at
-- the edition in force today. The database proposes it with its basis; a person records which
-- edition applies (insert-only). Once recorded, that edition is the one compared, even if it has
-- been withdrawn since, and another edition of the same reference does not apply. Until a person
-- records one, the rule of R18 holds (an edition in force today), and the screen says the edition
-- is not validated. Which date a contract makes applicable for its type (private works under
-- NF P 03-001, public works under the CCAG) is a person's decision: the proposal says what it
-- used.

-- 1. The edition a person records --------------------------------------------------------------

create type public.edition_basis as enum ('cited_piece_date', 'in_force_today', 'human');

create table public.reference_edition (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  reference_code text not null check (char_length(btrim(reference_code)) between 1 and 100),
  document_id uuid not null,
  basis public.edition_basis not null,
  -- The piece whose effective date set a voluntary standard's edition, and that date.
  basis_document_id uuid,
  basis_on date,
  reason text check (char_length(btrim(reason)) between 1 and 2000),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id),
  foreign key (basis_document_id, project_id) references public.document (id, project_id),
  check ((basis = 'human') = (reason is not null)),
  check ((basis = 'cited_piece_date') = (basis_document_id is not null and basis_on is not null))
);
create index reference_edition_code_idx
  on public.reference_edition (project_id, reference_code, seq desc);

create trigger reference_edition_refuse_update before update on public.reference_edition
  for each row execute function public.refuse_update();
create trigger reference_edition_refuse_delete before delete on public.reference_edition
  for each row execute function public.refuse_delete();
create trigger reference_edition_refuse_truncate before truncate on public.reference_edition
  for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.reference_edition
  for each row execute function public.audit_row();
alter table public.reference_edition enable row level security;
create policy second_factor on public.reference_edition as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- Read like the precedence: by accounts that read every work package.
create policy reference_edition_select on public.reference_edition for select to authenticated
  using (project_id in (select public.full_projects()));
revoke all on public.reference_edition from anon, authenticated;
revoke all on sequence public.reference_edition_seq_seq from anon, authenticated;
grant select on public.reference_edition to authenticated;
revoke insert, update, delete, truncate on public.reference_edition from service_role;

/** The latest edition a person recorded for a reference of a project, if any. */
create function public.recorded_edition(p_project_id uuid, p_reference_code text)
returns public.reference_edition
language sql stable security definer set search_path = '' as $$
  select e.* from public.reference_edition e
  where e.project_id = p_project_id and e.reference_code = p_reference_code
  order by e.seq desc limit 1;
$$;
revoke execute on function public.recorded_edition from public, anon, authenticated;

/** The edition of a reference in force on a date: the latest edition date among those in force. */
create function public.edition_on_date(p_project_id uuid, p_reference_code text, p_on date)
returns uuid
language sql stable security definer set search_path = '' as $$
  select d.id from public.document d
  where d.project_id = p_project_id and d.phase = 'reference'
    and d.reference_code = p_reference_code
    and (d.in_force_on is null or d.in_force_on <= p_on)
    and (d.withdrawn_on is null or d.withdrawn_on > p_on)
  order by d.edition_on desc nulls last, d.imported_at desc, d.id
  limit 1;
$$;
revoke execute on function public.edition_on_date from public, anon, authenticated;

/**
 * For each reference of a project: the edition the database proposes and its basis, and the
 * edition a person recorded. A voluntary standard: the edition in force on the effective date of
 * the first piece of the baseline in force citing it (in the order of precedence of the pieces),
 * none when no piece cites it; a regulation or a mandatory standard: the edition in force today.
 */
create function public.edition_proposal(p_project_id uuid)
returns table (
  reference_code text, piece_kind public.piece_kind, proposed_document_id uuid,
  basis text, basis_document_id uuid, basis_on date, recorded_id uuid,
  recorded_document_id uuid
)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  with refs as (
    -- The kind of a reference is its latest edition's.
    select distinct on (d.reference_code) d.reference_code, d.piece_kind
    from public.document d
    where d.project_id = p_project_id and d.phase = 'reference'
      and d.reference_code is not null
      and p_project_id in (select public.full_projects())
    order by d.reference_code, d.edition_on desc nulls last, d.imported_at desc
  ),
  baseline as (
    select b.document_id, b.effective_on, d.piece_kind, d.imported_at
    from public.baseline_in_force(p_project_id) b
    join public.document d on d.id = b.document_id
  ),
  ranks as (
    select b.document_id, (
      select min(k.rank) from public.precedence_rank k
      where k.order_id = (select o.id from public.precedence_order o
          where o.project_id = p_project_id order by o.seq desc limit 1)
        and k.piece_kind = b.piece_kind and (k.document_id is null or k.document_id = b.document_id)
    ) as rank
    from baseline b
  ),
  cited as (
    select r.reference_code, (
      select array[b.document_id::text, b.effective_on::text] from baseline b
      join ranks k on k.document_id = b.document_id
      join public.fragment f on f.document_id = b.document_id
        and f.phase in ('contract', 'change_order')
      where public.cites_reference(f.text, r.reference_code)
      order by k.rank nulls last, b.imported_at, b.document_id, f.ordinal
      limit 1) as piece
    from refs r where r.piece_kind = 'voluntary_standard'
  ),
  proposed as (
    select r.reference_code, r.piece_kind,
      case when r.piece_kind = 'voluntary_standard' then
        case when c.piece is null then 'not_cited' else 'cited_piece_date' end
        else 'in_force_today' end as basis,
      (c.piece)[1]::uuid as basis_document_id,
      case when r.piece_kind = 'voluntary_standard' then (c.piece)[2]::date
        else (now() at time zone 'utc')::date end as on_date
    from refs r left join cited c on c.reference_code = r.reference_code
  )
  select p.reference_code, p.piece_kind,
    case when p.basis <> 'not_cited'
      then public.edition_on_date(p_project_id, p.reference_code, p.on_date) end,
    p.basis, p.basis_document_id,
    case when p.basis = 'cited_piece_date' then p.on_date end,
    e.id, e.document_id
  from proposed p
  left join lateral (
    select (public.recorded_edition(p_project_id, p.reference_code)).*
  ) e on true
  order by p.reference_code;
$$;
revoke execute on function public.edition_proposal from public, anon;
grant execute on function public.edition_proposal to authenticated;

/**
 * A person records the edition of a reference that applies: the proposal, with its basis, or
 * another edition of the same reference with their reason. The same edition on the same basis is
 * not recorded twice.
 */
create function public.record_reference_edition(
  p_project_id uuid,
  p_reference_code text,
  p_document_id uuid,
  p_reason text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_proposal record;
  v_latest public.reference_edition;
  v_basis public.edition_basis;
  v_id uuid;
begin
  perform public.require_aal2();
  if not public.has_role(p_project_id,
      array['change_manager', 'approver', 'compliance_officer']::public.project_role[]) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  perform public.require_full_access(p_project_id);
  perform public.lock_project_access(p_project_id);
  if not exists (
    select 1 from public.document d
    where d.id = p_document_id and d.project_id = p_project_id and d.phase = 'reference'
      and d.reference_code = p_reference_code
  ) then
    raise exception 'an edition is a reference text of that reference in the project'
      using errcode = 'check_violation';
  end if;
  select * into v_proposal from public.edition_proposal(p_project_id) p
  where p.reference_code = p_reference_code;
  if v_reason is null then
    if v_proposal.proposed_document_id is distinct from p_document_id then
      raise exception 'a person who chooses another edition than the proposal says why'
        using errcode = 'check_violation';
    end if;
    v_basis := v_proposal.basis::public.edition_basis;
  else
    v_basis := 'human';
  end if;
  v_latest := public.recorded_edition(p_project_id, p_reference_code);
  if v_latest.id is not null and v_latest.document_id = p_document_id
     and v_latest.basis = v_basis and v_latest.reason is not distinct from v_reason
     and v_latest.basis_document_id is not distinct from v_proposal.basis_document_id
     and v_latest.basis_on is not distinct from v_proposal.basis_on then
    return v_latest.id;
  end if;
  insert into public.reference_edition (project_id, reference_code, document_id, basis,
    basis_document_id, basis_on, reason, decided_by)
  values (p_project_id, p_reference_code, p_document_id, v_basis,
    case when v_basis = 'cited_piece_date' then v_proposal.basis_document_id end,
    case when v_basis = 'cited_piece_date' then v_proposal.basis_on end,
    v_reason, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.record_reference_edition from public, anon;
grant execute on function public.record_reference_edition to authenticated;

-- 2. Groups: the contract side includes change orders -------------------------------------------

/**
 * A person groups the requirements that set a value for the same quantity on the same object: at
 * most one from the contract side (a signed piece or a change order), at least one from a
 * reference text.
 */
create or replace function public.create_precedence_group(p_project_id uuid, p_subject text, p_requirement_ids uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ids uuid[] := array(select distinct u from unnest(p_requirement_ids) u where u is not null);
  v_id uuid;
begin
  perform public.require_aal2();
  if not public.has_role(p_project_id,
      array['change_manager', 'approver', 'compliance_officer']::public.project_role[]) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  perform public.require_full_access(p_project_id);
  if cardinality(v_ids) < 2 then
    raise exception 'a precedence groups two requirements or more'
      using errcode = 'invalid_parameter_value';
  end if;
  if (select count(*) from public.requirement r
      where r.id = any (v_ids) and r.project_id = p_project_id) <> cardinality(v_ids) then
    raise exception 'requirement not found' using errcode = 'insufficient_privilege';
  end if;
  -- The contract with its change orders (R36): one contract requirement at most, signed or
  -- introduced by a change order, and at least one from a reference text.
  if exists (
    select 1 from public.requirement r join public.fragment f on f.id = r.fragment_id
    where r.id = any (v_ids) and f.phase not in ('contract', 'change_order', 'reference')
  ) then
    raise exception 'a precedence compares the contract and its change orders with reference texts'
      using errcode = 'check_violation';
  end if;
  if (select count(*) from public.requirement r join public.fragment f on f.id = r.fragment_id
      where r.id = any (v_ids) and f.phase in ('contract', 'change_order')) > 1
     or not exists (select 1 from public.requirement r left join public.fragment f
       on f.id = r.fragment_id
       where r.id = any (v_ids) and (r.clause_id is not null or f.phase = 'reference')) then
    raise exception 'a precedence groups at most one contract requirement with reference texts'
      using errcode = 'check_violation';
  end if;
  insert into public.precedence_group (project_id, subject, created_by)
  values (p_project_id, btrim(p_subject), auth.uid())
  returning id into v_id;
  insert into public.precedence_member (group_id, project_id, requirement_id)
  select v_id, p_project_id, u from unnest(v_ids) u;
  return v_id;
end;
$function$;

-- 3. The proposal: the version that applies, its piece, and the edition recorded ----------------

/**
 * As R18, with: the version that applies (R35), compared from the piece it cites (a change order
 * in force amends the contract side); a voluntary standard cited by a change order in force;
 * the recorded edition of a reference compared, another edition of it not applicable.
 */
create or replace function public.precedence_proposal(p_group_id uuid)
 RETURNS TABLE(requirement_id uuid, version_id uuid, piece_kind piece_kind, applicable boolean, citing_fragment_id uuid, applies boolean, reason_code text, document_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.require_aal2();
  with grp as (
    select g.id, g.project_id from public.precedence_group g
    where g.id = p_group_id and g.project_id in (select public.full_projects())
  ),
  baseline as (
    select b.document_id, d.piece_kind, d.imported_at
    from grp, public.baseline_in_force(grp.project_id) b
    join public.document d on d.id = b.document_id
  ),
  ranks as (
    -- The order of precedence in force; a piece it does not rank comes after those it ranks.
    select b.document_id, (
      select min(k.rank) from public.precedence_rank k
      where k.order_id = (select o.id from public.precedence_order o, grp
          where o.project_id = grp.project_id order by o.seq desc limit 1)
        and k.piece_kind = b.piece_kind and (k.document_id is null or k.document_id = b.document_id)
    ) as rank
    from baseline b
  ),
  member as (
    select m.requirement_id, v.id as version_id, d.piece_kind, d.phase, d.id as document_id,
      -- A recorded edition is the one compared, in force or withdrawn since (R36); until a
      -- person records one, an edition in force today.
      case when e.id is not null then e.document_id = d.id
        else (d.in_force_on is null or d.in_force_on <= (now() at time zone 'utc')::date)
          and (d.withdrawn_on is null or d.withdrawn_on > (now() at time zone 'utc')::date)
      end as in_force,
      e.id is not null and e.document_id <> d.id as other_edition,
      v.quantity_kind, v.comparator, public.written_value_number(v.threshold) as threshold,
      btrim(v.unit) as unit, coalesce(public.written_value_number(v.tolerance), 0) as tolerance,
      -- A voluntary standard: the first fragment citing it, in the order of precedence of the
      -- pieces of the baseline in force.
      case when d.piece_kind = 'voluntary_standard' then (
        select f.id from baseline b
        join ranks k on k.document_id = b.document_id
        join public.fragment f on f.document_id = b.document_id
          and f.phase in ('contract', 'change_order')
        where public.cites_reference(f.text, d.reference_code)
        order by k.rank nulls last, b.imported_at, b.document_id, f.ordinal
        limit 1) end as citing_fragment_id
    from grp
    join public.precedence_member m on m.group_id = grp.id
    join public.requirement r on r.id = m.requirement_id
    left join public.requirement_version v
      on v.id = public.validated_requirement_version(m.requirement_id)
    -- The piece of the version that applies: the change order that amended it, if in force.
    left join public.fragment vf on vf.id = v.fragment_id
    left join public.fragment f on f.id = r.fragment_id
    left join public.reference_clause c on c.id = r.clause_id
    join public.document d on d.id = coalesce(vf.document_id, f.document_id, c.document_id)
    left join lateral (
      select (public.recorded_edition(grp.project_id, d.reference_code)).*
    ) e on d.phase = 'reference'
  ),
  judged as (
    select x.*, x.version_id is not null and case
      when x.phase in ('contract', 'change_order')
        then x.document_id in (select b.document_id from baseline b)
      when x.other_edition then false
      when x.piece_kind = 'voluntary_standard' then x.citing_fragment_id is not null
      else x.phase = 'reference' end as applicable
    from member x
  ),
  a as (select * from judged where applicable),
  -- Why the rule cannot decide, if it cannot.
  blocked as (
    select case
      when not exists (select 1 from a) then 'none_applicable'
      when exists (select 1 from a where a.phase = 'reference' and not a.in_force)
        then 'edition_not_in_force'
      when (select count(*) from a) = 1 then 'only_applicable'
      when exists (select 1 from a where a.quantity_kind is null) then 'not_quantified'
      when (select count(distinct a.quantity_kind) from a) > 1 then 'different_quantity'
      when (select count(distinct a.comparator in ('le', 'lt')) from a) > 1
        then 'different_direction'
      when (select count(distinct a.unit) from a) > 1 then 'different_unit'
      when (select count(distinct a.tolerance) from a) > 1 then 'different_tolerance'
    end as reason
  ),
  -- The more demanding: the lower maximum or the higher minimum, a strict comparator before a wide
  -- one at the same value; on equal values, regulation first, then the contract.
  ranked as (
    select a.requirement_id,
      case when a.comparator in ('le', 'lt') then a.threshold else -a.threshold end as bound,
      a.comparator in ('lt', 'gt') as strict,
      row_number() over (order by
        case when a.comparator in ('le', 'lt') then a.threshold else -a.threshold end,
        (a.comparator in ('lt', 'gt')) desc,
        case when a.piece_kind = 'regulation' then 0 when a.piece_kind = 'mandatory_standard'
          then 1 when a.phase in ('contract', 'change_order') then 2 else 3 end,
        a.requirement_id) as n
    from a
  ),
  outcome as (
    select case
        when blocked.reason = 'only_applicable' then (select a.requirement_id from a)
        when blocked.reason is null then (select r.requirement_id from ranked r where r.n = 1)
      end as applies,
      coalesce(blocked.reason, (
        select case when r1.bound = r2.bound and r1.strict = r2.strict then 'equal_values'
          else 'more_demanding' end
        from ranked r1 join ranked r2 on r2.n = 2 where r1.n = 1)) as reason
    from blocked
  )
  select j.requirement_id, j.version_id, j.piece_kind, j.applicable, j.citing_fragment_id,
    j.requirement_id is not distinct from o.applies, o.reason, j.document_id
  from judged j, outcome o
  order by j.requirement_id;
$function$;
