-- R18, fixes from the adversarial review of the precedence.
--
-- M1  A recorded decision goes stale when the proposal's reason changes, whatever its basis (the
--     screen compares the reason code too): an edition coming into force reopens a person's choice.
-- S2  An edition not in force is left to a person even when it is the only text that applies.
-- S3  A citation is the reference not followed by a further part of a longer code (".3", "_x"),
--     and a no-break space inside a reference matches a space.
-- S4  A person may decide otherwise than the rule, with their reason (basis `human`; the reason
--     code keeps what the rule proposed): a citation that is not one, or a text that does not
--     cover the object, is not final.
-- S5  A check run on a requirement that another one prevails over, after the decision, is
--     to_revalidate at once: re-running it does not clear what the decision changed.

-- S3 ----------------------------------------------------------------------------------------------

create or replace function public.cites_reference(p_text text, p_reference text) returns boolean
language sql immutable strict set search_path = '' as $$
  with n as (
    select translate(p_text, E'\u00A0\u202F', '  ') as text,
      translate(p_reference, E'\u00A0\u202F', '  ') as reference
  )
  select strpos(n.text, n.reference) > 0
    and n.text ~ ('(^|[^[:alnum:]_-])'
      || regexp_replace(n.reference, '([^[:alnum:][:space:]])', '\\\1', 'g')
      || '(?![_[:alnum:]]|[-/.][[:alnum:]])')
  from n;
$$;

-- S2 ----------------------------------------------------------------------------------------------

/**
 * What applies in a group, member by member: its validated version, the kind of its source,
 * whether it applies at all, the fragment citing it (a voluntary standard), and the outcome, the
 * same on every row: `applies` marks the member the rule chooses, none when it leaves the choice
 * to a person; `reason_code` says why.
 */
create or replace function public.precedence_proposal(p_group_id uuid)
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

-- S4 ----------------------------------------------------------------------------------------------

/**
 * A person records what applies: the rule's choice without a reason, or, with their reason, the
 * member they choose among those that apply (the only way where the rule leaves the choice to
 * them, and an override where it does not). The same decision on the same members is not
 * recorded twice.
 */
create or replace function public.record_precedence(
  p_group_id uuid,
  p_requirement_id uuid default null,
  p_reason text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_members jsonb;
  v_reason_code text;
  v_rule uuid;
  v_reason text := nullif(btrim(p_reason), '');
  v_applies uuid;
  v_version uuid;
  v_latest public.precedence_decision;
  v_id uuid;
begin
  perform public.require_aal2();
  select g.project_id into v_project from public.precedence_group g where g.id = p_group_id;
  if v_project is null or not public.has_role(v_project,
      array['change_manager', 'approver', 'compliance_officer']::public.project_role[]) then
    raise exception 'precedence group % not found', p_group_id
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_full_access(v_project);
  -- Serialises decisions on one group.
  perform 1 from public.precedence_group g where g.id = p_group_id for update;
  select jsonb_agg(jsonb_build_object('requirement_id', p.requirement_id,
      'version_id', p.version_id, 'piece_kind', p.piece_kind, 'applicable', p.applicable,
      'citing_fragment_id', p.citing_fragment_id) order by p.requirement_id),
    min(p.reason_code), (array_agg(p.requirement_id) filter (where p.applies))[1]
  into v_members, v_reason_code, v_rule
  from public.precedence_proposal(p_group_id) p;

  if v_reason is null then
    if v_rule is null or p_requirement_id is distinct from coalesce(p_requirement_id, v_rule) then
      raise exception 'a person who chooses what applies says why'
        using errcode = 'check_violation';
    end if;
    v_applies := v_rule;
  else
    if not exists (
      select 1 from jsonb_array_elements(v_members) e
      where (e ->> 'requirement_id')::uuid = p_requirement_id and (e ->> 'applicable')::boolean
    ) then
      raise exception 'a person chooses a requirement that applies'
        using errcode = 'check_violation';
    end if;
    v_applies := p_requirement_id;
  end if;
  select (e ->> 'version_id')::uuid into v_version from jsonb_array_elements(v_members) e
  where (e ->> 'requirement_id')::uuid = v_applies;

  select d.* into v_latest from public.precedence_decision d
  where d.group_id = p_group_id order by d.seq desc limit 1;
  if v_latest.id is not null and v_latest.members = v_members
     and v_latest.reason_code = v_reason_code and v_latest.applies_version_id = v_version
     and v_latest.reason is not distinct from v_reason then
    return v_latest.id;
  end if;
  insert into public.precedence_decision (project_id, group_id, applies_requirement_id,
    applies_version_id, basis, reason_code, reason, members, decided_by)
  values (v_project, p_group_id, v_applies, v_version,
    case when v_reason is null then 'rule' else 'human' end::public.precedence_basis,
    v_reason_code, v_reason, v_members, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- S5 ----------------------------------------------------------------------------------------------

/**
 * A result computed on a requirement that the latest decision of one of its groups sets aside
 * (another requirement applies) is flagged as it is inserted.
 */
create function public.flag_result_set_aside() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.check_revalidation (project_id, check_id, result_id, cause, cause_id, reason)
  select new.project_id, new.check_id, new.id, 'precedence', d.id,
    'precedence recorded: another requirement applies'
  from public.rule_check c
  join public.precedence_member m on m.requirement_id = c.requirement_id
  join lateral (
    select x.* from public.precedence_decision x where x.group_id = m.group_id
    order by x.seq desc limit 1
  ) d on true
  where c.id = new.check_id and new.requirement_version_id is not null
    and d.applies_requirement_id <> c.requirement_id
  order by d.seq desc
  limit 1;
  return new;
end;
$$;
create trigger check_result_flags_set_aside after insert on public.check_result
for each row execute function public.flag_result_set_aside();
revoke execute on function public.flag_result_set_aside from public, anon, authenticated;
