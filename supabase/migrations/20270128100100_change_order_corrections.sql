-- Audit lot 5, change-order side (J15, J16) and the kind added for J1.
--
-- J15. A change order withdraws a requirement: a version of status `withdrawn`, decided by a
--   person from a passage of an accepted change order (decide_requirement, as an amendment). While
--   that change order is in force the requirement has no validated version, so no check runs on
--   it and the results it gave are to revalidate; the earlier versions stay readable.
-- J16. Which version applies: among the change orders in force, the one whose effective date is
--   the latest, not the one recorded last; a change order in force replaces the value of the
--   piece it amends (R36), so a later correction of the reading does not undo it. The precedence
--   proposal reads the order of precedence between the pieces of the contract.
--
-- Error codes: unchanged (AR045 a change order not accepted; 23514 a withdrawal that cites no
-- change order).

-- 1. The new piece kind is technical: a design office reads it by default, as it reads a
-- technical note (R11).
create or replace function public.default_external_kind(p_type public.document_type, p_kind public.piece_kind)
returns boolean
language sql immutable set search_path = '' as $$
  select p_type = 'specification'
    and p_kind in ('cctp', 'drawing', 'technical_note', 'schedule', 'equipment_schedule');
$$;

-- 2. `withdrawn` is a decision on a requirement only, and only by a change order.
alter table public.requirement_version
  add constraint requirement_version_withdrawn_by_change_order
    check (status <> 'withdrawn' or cause = 'change_order');
alter table public.check_input
  add constraint check_input_never_withdrawn check (status <> 'withdrawn');
alter table public.note_item
  add constraint note_item_never_withdrawn check (status <> 'withdrawn');

-- A withdrawal cites a passage of an accepted change order, as an amendment does.
create or replace function public.requirement_passage_in_fragment()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_fragment public.fragment;
begin
  if new.fragment_id is null then
    new.cause := 'reading';
    new.change_order_id := null;
    if not exists (
      select 1 from public.requirement r
      where r.id = new.requirement_id and r.clause_id = new.clause_id
    ) then
      raise exception 'a requirement typed from a clause keeps its clause'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;
  select * into v_fragment from public.fragment f
  where f.id = new.fragment_id and f.project_id = new.project_id;
  if v_fragment.phase = 'change_order' then
    new.cause := 'change_order';
    new.change_order_id := v_fragment.document_id;
  else
    new.cause := 'reading';
    new.change_order_id := null;
  end if;
  if v_fragment.id is null
     or v_fragment.phase not in ('contract', 'change_order', 'reference')
     or strpos(v_fragment.text, new.passage) = 0
     or (new.cause = 'reading' and v_fragment.document_id is distinct from (
        select o.document_id from public.requirement r
        join public.fragment o on o.id = r.fragment_id
        where r.id = new.requirement_id))
  then
    raise exception 'requirement passage is not an exact substring of a fragment of its document'
      using errcode = 'check_violation';
  end if;
  if new.cause = 'change_order' and not exists (
    select 1 from public.requirement r
    join public.fragment o on o.id = r.fragment_id
    where r.id = new.requirement_id and o.phase in ('contract', 'change_order')
  ) then
    raise exception 'a change order amends a requirement of the contract, not of a reference text'
      using errcode = 'check_violation';
  end if;
  if not public.fragment_held(new.fragment_id) then
    raise exception 'reference_only: a passage of a standard is not held'
      using errcode = 'AR070';
  end if;
  if new.status = 'withdrawn' and new.cause <> 'change_order' then
    raise exception 'only a change order withdraws a requirement: cite its passage'
      using errcode = 'check_violation';
  end if;
  if new.cause = 'change_order' and new.status in ('validated', 'withdrawn')
     and (public.change_order_status_at(new.change_order_id, now())).status
       is distinct from 'accepted' then
    raise exception 'a requirement is amended or withdrawn only by an accepted change order'
      using errcode = 'AR045';
  end if;
  return new;
end;
$$;

-- The checks of a withdrawn requirement are to revalidate, with the reason said.
create or replace function public.flag_requirement_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'proposed' then
    return new;
  end if;
  insert into public.check_revalidation (project_id, check_id, result_id, cause, cause_id, reason)
  select c.project_id, c.id, r.id,
    case new.cause when 'change_order' then 'change_order' else 'requirement_version' end,
    new.id,
    case
      when new.cause = 'change_order' and new.status = 'validated' then
        format('requirement version %s validated, amended by change order %s', new.version,
          (select o.number from public.change_order o where o.document_id = new.change_order_id))
      when new.cause = 'change_order' and new.status = 'withdrawn' then
        format('requirement withdrawn by change order %s',
          (select o.number from public.change_order o where o.document_id = new.change_order_id))
      when new.cause = 'change_order' then
        format('amendment by change order %s rejected',
          (select o.number from public.change_order o where o.document_id = new.change_order_id))
      when new.status = 'validated' then format('requirement version %s validated', new.version)
      else 'requirement rejected'
    end
  from public.rule_check c
  join lateral (
    select x.* from public.check_result x where x.check_id = c.id
    order by x.seq desc limit 1
  ) r on true
  where c.requirement_id = new.requirement_id
    and r.requirement_version_id is not null
    -- A version of a change order changes what applies only while that change order is in
    -- force: one effective later is caught at read when its date comes (result_stale).
    -- The same holds for a correction of the reading while a change order in force amends the
    -- requirement: what applies has not changed, nothing is to run again.
    and r.requirement_version_id is distinct from
      public.validated_requirement_version(new.requirement_id);
  return new;
end;
$$;

/**
 * The decision on a requirement that applies at X, as recorded at T (R35, audit J16).
 *
 * Candidates: the latest decided version of its reading, and, for each change order in force at X
 * as recorded at T, that change order's latest decided version when it validates or withdraws
 * (a change order whose latest version was rejected contributes nothing: the amendment was not
 * kept; one not yet effective, withdrawn or refused amends nothing).
 *
 * A change order in force replaces the reading from its effective date; between two change
 * orders in force, the one effective last applies, and on the same date the decision recorded
 * last. Before this migration the version recorded last applied, so that a change order entered
 * late but effective earlier replaced a later one, and a correction of the reading undid an
 * amendment in force.
 *
 * Security invoker: a person who does not read a change order reads the requirement as if it
 * were not in force.
 */
create or replace function public.requirement_version_applicable(
  p_requirement_id uuid,
  p_effective_on date default (now() at time zone 'utc')::date,
  p_recorded_at timestamptz default now()
) returns uuid
language sql stable security invoker set search_path = '' as $$
  select c.id from (
    (select v.id, v.seq, null::date as effective_on, false as amends
     from public.requirement_version v
     where v.requirement_id = p_requirement_id and v.cause = 'reading'
       and v.status <> 'proposed' and v.created_at <= p_recorded_at
     order by v.seq desc limit 1)
    union all
    (select v.id, v.seq, s.effective_on, true
     from public.requirement_version v
     cross join lateral public.change_order_status_at(v.change_order_id, p_recorded_at) s
     where v.requirement_id = p_requirement_id and v.cause = 'change_order'
       and v.status in ('validated', 'withdrawn') and v.created_at <= p_recorded_at
       and s.status = 'accepted' and s.effective_on <= p_effective_on
       and not exists (
         select 1 from public.requirement_version w
         where w.requirement_id = v.requirement_id and w.change_order_id = v.change_order_id
           and w.status <> 'proposed' and w.created_at <= p_recorded_at and w.seq > v.seq))
  ) c
  order by c.amends desc, c.effective_on desc nulls last, c.seq desc limit 1;
$$;

-- A group may hold several requirements of the signed pieces, with or without reference texts.
create or replace function public.create_precedence_group(p_project_id uuid, p_subject text, p_requirement_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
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
  -- The contract (R36, audit J16) and reference texts. Several requirements of the signed pieces
  -- may be grouped, with or without a reference text: between them the order of precedence
  -- decides. A requirement a change order introduced is still grouped alone on the contract side:
  -- a change order is not compared with the piece it amends, it replaces its value.
  if exists (
    select 1 from public.requirement r join public.fragment f on f.id = r.fragment_id
    where r.id = any (v_ids) and f.phase not in ('contract', 'change_order', 'reference')
  ) then
    raise exception 'a precedence compares the contract and its change orders with reference texts'
      using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.requirement r join public.fragment f on f.id = r.fragment_id
      where r.id = any (v_ids) and f.phase = 'change_order')
     and (select count(*) from public.requirement r join public.fragment f on f.id = r.fragment_id
      where r.id = any (v_ids) and f.phase in ('contract', 'change_order')) > 1 then
    raise exception
      'a requirement a change order introduced is not compared with another contract requirement'
      using errcode = 'check_violation';
  end if;
  insert into public.precedence_group (project_id, subject, created_by)
  values (p_project_id, btrim(p_subject), auth.uid())
  returning id into v_id;
  insert into public.precedence_member (group_id, project_id, requirement_id)
  select v_id, p_project_id, u from unnest(v_ids) u;
  return v_id;
end;
$$;

-- The proposal reads the order of precedence between the pieces of the contract.
create or replace function public.precedence_proposal(p_group_id uuid)
returns table (requirement_id uuid, version_id uuid, piece_kind piece_kind, applicable boolean, citing_fragment_id uuid, applies boolean, reason_code text, document_id uuid)
language sql
stable security definer
set search_path = ''
as $$
  select public.require_aal2();
  with grp as (
    select g.id, g.project_id from public.precedence_group g
    where g.id = p_group_id and g.project_id in (select public.full_projects())
  ),
  baseline as (
    select b.document_id, b.effective_on, d.piece_kind, d.imported_at
    from grp, public.baseline_in_force(grp.project_id) b
    join public.document d on d.id = b.document_id
  ),
  editions as (
    select ep.* from grp, public.edition_proposal(grp.project_id) ep
  ),
  ranks as (
    -- The order of precedence in force; a piece it does not rank comes after those it ranks.
    -- A piece the order names by itself takes that rank, before the rank of its kind.
    select b.document_id, (
      select k.rank from public.precedence_rank k
      where k.order_id = (select o.id from public.precedence_order o, grp
          where o.project_id = grp.project_id order by o.seq desc limit 1)
        and k.piece_kind = b.piece_kind and (k.document_id is null or k.document_id = b.document_id)
      order by (k.document_id is not null) desc, k.rank limit 1
    ) as rank
    from baseline b
  ),
  member as (
    select m.requirement_id, v.id as version_id, d.piece_kind, d.phase, d.id as document_id,
      -- A recorded edition is the one compared, in force or withdrawn since (R36); until a
      -- person records one, an edition in force today.
      case when e.recorded_id is not null then e.recorded_document_id = d.id
        else (d.in_force_on is null or d.in_force_on <= (now() at time zone 'utc')::date)
          and (d.withdrawn_on is null or d.withdrawn_on > (now() at time zone 'utc')::date)
      end as in_force,
      e.recorded_id is not null and e.recorded_document_id <> d.id as other_edition,
      coalesce(e.recorded_stale, false) as edition_stale,
      -- The rank of the piece the requirement was read in, in the order of precedence in force:
      -- a change order that amends it keeps the rank of the piece it amends.
      case when f.phase in ('contract', 'change_order') then (
        select k.rank from public.precedence_rank k
        join public.document od on od.id = f.document_id
        where k.order_id = (select o.id from public.precedence_order o
            where o.project_id = grp.project_id order by o.seq desc limit 1)
          and k.piece_kind = od.piece_kind
          and (k.document_id is null or k.document_id = od.id)
        order by (k.document_id is not null) desc, k.rank limit 1) end as piece_rank,
      case when f.phase in ('contract', 'change_order') then f.document_id end
        as origin_document_id,
      v.quantity_kind, v.comparator, public.written_value_number(v.threshold) as threshold,
      btrim(v.unit) as unit, coalesce(public.written_value_number(v.tolerance), 0) as tolerance,
      -- A voluntary standard: the first fragment citing it in the earliest piece of the baseline
      -- in force, as for its edition (edition_proposal).
      case when d.piece_kind = 'voluntary_standard' then (
        select f.id from baseline b
        join ranks k on k.document_id = b.document_id
        join public.fragment f on f.document_id = b.document_id
          and f.phase in ('contract', 'change_order')
        where public.cites_reference(f.text, d.reference_code)
        order by b.effective_on nulls last, k.rank nulls last, b.imported_at, b.document_id,
          f.ordinal
        limit 1) end as citing_fragment_id
    from grp
    join public.precedence_member m on m.group_id = grp.id
    join public.requirement r on r.id = m.requirement_id
    left join public.requirement_version v
      on v.id = public.validated_requirement_version(m.requirement_id)
    -- The piece of the version that applies: the change order that amended a contract
    -- requirement, if in force. A requirement of a reference text stays on its text.
    left join public.fragment vf on vf.id = v.fragment_id
    left join public.fragment f on f.id = r.fragment_id
    left join public.reference_clause c on c.id = r.clause_id
    join public.document d on d.id = coalesce(
      case when f.phase in ('contract', 'change_order') then vf.document_id end,
      f.document_id, c.document_id)
    left join editions e on d.phase = 'reference' and e.reference_code = d.reference_code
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
  -- The contract side (audit J16, rule of R36): between pieces of the contract, the one the
  -- order of precedence ranks first applies, whatever its value; "the more demanding applies"
  -- holds only between pieces of the same rank. A piece the order does not rank comes after
  -- those it ranks. Without an order that ranks any of them, a person decides between pieces.
  top as (
    select min(j.piece_rank) as rank, count(*) as members,
      count(distinct j.origin_document_id) as pieces
    from judged j where j.applicable and j.phase in ('contract', 'change_order')
  ),
  a as (
    select j.* from judged j, top
    where j.applicable and (j.phase not in ('contract', 'change_order')
      or top.rank is null or j.piece_rank = top.rank)
  ),
  -- Why the rule cannot decide, if it cannot.
  blocked as (
    select case
      when exists (select 1 from judged j where j.phase = 'reference' and j.edition_stale)
        then 'edition_changed'
      when not exists (select 1 from a) then 'none_applicable'
      when exists (select 1 from a where a.phase = 'reference' and not a.in_force)
        then 'edition_not_in_force'
      when (select top.rank is null and top.pieces > 1 from top) then 'no_precedence_order'
      when (select count(*) from a) = 1 then
        case when (select top.members from top) > 1 then 'higher_rank' else 'only_applicable' end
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
        when blocked.reason in ('only_applicable', 'higher_rank')
          then (select a.requirement_id from a)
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
$$;

/**
 * The requirements whose latest decision is not the one that applies today: a change order in
 * force amends or withdraws them, and their reading was decided again since. The register lists
 * the latest decision of each requirement; it shows beside it the decision that applies.
 * Security invoker: each reader gets the rows it reads.
 */
create function public.requirements_applying_another(p_project_id uuid)
returns table (requirement_id uuid, version_id uuid)
language sql stable set search_path = '' as $$
  select r.id, a.id
  from public.requirement r
  cross join lateral (select public.requirement_version_applicable(r.id) as id) a
  where r.project_id = p_project_id
    and exists (select 1 from public.requirement_version v
      where v.requirement_id = r.id and v.cause = 'change_order')
    and a.id is not null
    and a.id <> (select v.id from public.requirement_version v
      where v.requirement_id = r.id order by v.seq desc limit 1);
$$;
revoke execute on function public.requirements_applying_another from public, anon;
grant execute on function public.requirements_applying_another to authenticated;

-- J1. The classification prompt names the new kind and tells it from the works planning
-- (src/lib/intake/prompt.ts "classify-2"): a new version of the feature, not validated until a
-- person's recorded review, like every new version. The catalog is insert-only: version 1 keeps
-- its row and the results it produced stay sampled.
insert into public.validation_subject (kind, key, version, enabled, rule) values
  ('feature', 'piece_classification', 2, true, null);
