-- R18: the proposal reuses written_value_number (20261204100500) instead of a copy of it, and
-- returns each member's document, so that a screen shows the reference and edition of a source
-- whose fragment it does not read (a standard's, outside licensed_text).

drop function public.precedence_proposal(uuid);
drop function public.written_numeric(text);

/**
 * What applies in a group, member by member: its validated version, the kind of its source,
 * whether it applies at all, the fragment citing it (a voluntary standard), and the outcome, the
 * same on every row: `applies` marks the member the rule chooses, none when it leaves the choice
 * to a person; `reason_code` says why.
 */
create function public.precedence_proposal(p_group_id uuid)
returns table (
  requirement_id uuid, version_id uuid, piece_kind public.piece_kind, applicable boolean,
  citing_fragment_id uuid, applies boolean, reason_code text, document_id uuid
)
language sql stable security definer set search_path = '' as $$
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
      (d.in_force_on is null or d.in_force_on <= current_date)
        and (d.withdrawn_on is null or d.withdrawn_on > current_date) as in_force,
      v.quantity_kind, v.comparator, public.written_value_number(v.threshold) as threshold,
      btrim(v.unit) as unit, coalesce(public.written_value_number(v.tolerance), 0) as tolerance,
      -- A voluntary standard: the first fragment citing it, in the order of precedence of the
      -- pieces of the baseline in force.
      case when d.piece_kind = 'voluntary_standard' then (
        select f.id from baseline b
        join ranks k on k.document_id = b.document_id
        join public.fragment f on f.document_id = b.document_id and f.phase = 'contract'
        where public.cites_reference(f.text, d.reference_code)
        order by k.rank nulls last, b.imported_at, b.document_id, f.ordinal
        limit 1) end as citing_fragment_id
    from grp
    join public.precedence_member m on m.group_id = grp.id
    join public.requirement r on r.id = m.requirement_id
    left join public.fragment f on f.id = r.fragment_id
    left join public.reference_clause c on c.id = r.clause_id
    join public.document d on d.id = coalesce(f.document_id, c.document_id)
    left join public.requirement_version v
      on v.id = public.validated_requirement_version(m.requirement_id)
  ),
  judged as (
    select x.*, x.version_id is not null and case
      when x.phase = 'contract' then x.document_id in (select b.document_id from baseline b)
      when x.piece_kind = 'voluntary_standard' then x.citing_fragment_id is not null
      else x.phase = 'reference' end as applicable
    from member x
  ),
  a as (select * from judged where applicable),
  -- Why the rule cannot decide, if it cannot.
  blocked as (
    select case
      when not exists (select 1 from a) then 'none_applicable'
      when (select count(*) from a) = 1 then 'only_applicable'
      when exists (select 1 from a where a.phase = 'reference' and not a.in_force)
        then 'edition_not_in_force'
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
          then 1 when a.phase = 'contract' then 2 else 3 end,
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
$$;

revoke execute on function public.precedence_proposal from public, anon, authenticated;
grant execute on function public.precedence_proposal to authenticated;
