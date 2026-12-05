-- R18 (step 68 of docs/PLAN-v3.md, first half): precedence between a regulation, a standard and
-- the contract as signed. Change orders and the applicable edition are R36.
--
-- A person groups the requirements that set a value for the same quantity on the same object: at
-- most one from a piece of the contract, one or more from reference texts (R17). The database
-- proposes what applies (precedence_proposal), by the maintainer's rule (2026-12-04, "regulation
-- first, the CCTP wins where its value is stricter"):
--   - a regulation or a mandatory standard applies whatever the contract says;
--   - a voluntary standard applies only when a piece of the baseline in force cites its reference
--     (an exact substring of one of its fragments), through the first such piece in the order of
--     precedence; otherwise it is shown as not applicable;
--   - a contract requirement applies while its piece is in the baseline in force;
--   - among what applies, the more demanding value wins (lower maximum, higher minimum).
-- The rule decides only between validated requirements that all carry a value of the same
-- quantity, direction, unit (as written) and tolerance, from reference texts in force today;
-- otherwise a person records which applies and why. Nested bounds never contradict each other:
-- meeting the more demanding meets the other, so the order of the contract pieces adds nothing
-- beyond the citation it makes applicable.
-- Each decision is an inserted row, by a person, with the members as compared; a decision that
-- changes the value that applies turns to_revalidate the checks whose latest result used another
-- one (step 25). A proposal decided by a person, never a statement that works meet a regulation.
--
-- Read and written by accounts that read every work package (the citation search reads every
-- piece of the baseline). Error codes: 42501 refusal; 23514 a group or decision the rule refuses.

create type public.precedence_basis as enum ('rule', 'human');

create table public.precedence_group (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  -- The object and quantity, in the person's words.
  subject text not null check (char_length(btrim(subject)) between 1 and 500),
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (id, project_id)
);

create table public.precedence_member (
  group_id uuid not null,
  project_id uuid not null references public.project (id) on delete cascade,
  requirement_id uuid not null,
  primary key (group_id, requirement_id),
  foreign key (group_id, project_id) references public.precedence_group (id, project_id)
    on delete cascade,
  foreign key (requirement_id, project_id) references public.requirement (id, project_id)
);

create table public.precedence_decision (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  group_id uuid not null,
  applies_requirement_id uuid not null,
  applies_version_id uuid not null,
  basis public.precedence_basis not null,
  -- The proposal's code: why the rule chose, or why it left the choice to a person.
  reason_code text not null check (reason_code ~ '^[a-z_]{1,40}$'),
  -- The person's why, when the rule left the choice to them.
  reason text check (char_length(btrim(reason)) between 1 and 2000),
  -- The members as compared (precedence_proposal), so that a later change shows the decision stale.
  members jsonb not null check (jsonb_typeof(members) = 'array'),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (group_id, project_id) references public.precedence_group (id, project_id)
    on delete cascade,
  foreign key (group_id, applies_requirement_id)
    references public.precedence_member (group_id, requirement_id),
  foreign key (applies_version_id, project_id)
    references public.requirement_version (id, project_id),
  check ((basis = 'human') = (reason is not null))
);
create index precedence_decision_group_idx on public.precedence_decision (group_id, seq desc);

do $$
declare
  t text;
begin
  foreach t in array array['precedence_group', 'precedence_member', 'precedence_decision'] loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy second_factor on public.%I as restrictive for all to authenticated '
      'using ((select public.require_aal2())) with check ((select public.require_aal2()))', t);
    execute format('create policy %1$s_select on public.%1$s for select to authenticated '
      'using (project_id in (select public.full_projects()))', t);
  end loop;
end;
$$;

revoke all on public.precedence_group, public.precedence_member, public.precedence_decision
  from anon, authenticated;
revoke all on sequence public.precedence_group_seq_seq, public.precedence_decision_seq_seq
  from anon, authenticated;
grant select on public.precedence_group, public.precedence_member, public.precedence_decision
  to authenticated;
revoke insert, update, delete, truncate on public.precedence_group, public.precedence_member,
  public.precedence_decision from service_role;

-- 1. Helpers ---------------------------------------------------------------------------------------

/** A value as written (is_written_value) as a number: digit groups joined, decimal comma read. */
create function public.written_numeric(p_text text) returns numeric
language sql immutable strict set search_path = '' as $$
  select replace(regexp_replace(p_text, E'[ \u00A0\u202F]', '', 'g'), ',', '.')::numeric;
$$;

/**
 * Whether a text cites a reference exactly: the reference as a substring, not glued to a longer
 * code (FAB-STD-1 is not cited by FAB-STD-12 nor by FAB-STD-1-2).
 */
create function public.cites_reference(p_text text, p_reference text) returns boolean
language sql immutable strict set search_path = '' as $$
  select strpos(p_text, p_reference) > 0
    and p_text ~ ('(^|[^[:alnum:]_-])'
      || regexp_replace(p_reference, '([^[:alnum:][:space:]])', '\\\1', 'g')
      || '(?![-/]?[[:alnum:]])');
$$;

-- 2. The proposal ----------------------------------------------------------------------------------

/**
 * What applies in a group, member by member: its validated version, the kind of its source,
 * whether it applies at all, the fragment citing it (a voluntary standard), and the outcome, the
 * same on every row: `applies` marks the member the rule chooses, none when it leaves the choice
 * to a person; `reason_code` says why.
 */
create function public.precedence_proposal(p_group_id uuid)
returns table (
  requirement_id uuid, version_id uuid, piece_kind public.piece_kind, applicable boolean,
  citing_fragment_id uuid, applies boolean, reason_code text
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
      v.quantity_kind, v.comparator, public.written_numeric(v.threshold) as threshold,
      btrim(v.unit) as unit, coalesce(public.written_numeric(v.tolerance), 0) as tolerance,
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
    j.requirement_id is not distinct from o.applies, o.reason
  from judged j, outcome o
  order by j.requirement_id;
$$;

-- 3. Writes ----------------------------------------------------------------------------------------

/** A person groups the requirements that set a value for the same quantity on the same object. */
create function public.create_precedence_group(
  p_project_id uuid,
  p_subject text,
  p_requirement_ids uuid[]
) returns uuid
language plpgsql security definer set search_path = '' as $$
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
  -- The contract as signed (R36 adds change orders): one contract requirement at most, and at least
  -- one from a reference text.
  if exists (
    select 1 from public.requirement r join public.fragment f on f.id = r.fragment_id
    where r.id = any (v_ids) and f.phase not in ('contract', 'reference')
  ) then
    raise exception 'a precedence compares the contract as signed with reference texts'
      using errcode = 'check_violation';
  end if;
  if (select count(*) from public.requirement r join public.fragment f on f.id = r.fragment_id
      where r.id = any (v_ids) and f.phase = 'contract') > 1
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
$$;

/**
 * A person records what applies: the rule's choice when it decides (no other is accepted), else the
 * member they choose among those that apply, with their reason. The same decision on the same
 * members is not recorded twice.
 */
create function public.record_precedence(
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

  if v_rule is not null then
    if p_requirement_id is not null and p_requirement_id <> v_rule or p_reason is not null then
      raise exception 'the rule decides this precedence' using errcode = 'check_violation';
    end if;
    v_applies := v_rule;
  else
    if v_reason_code = 'none_applicable' then
      raise exception 'no requirement of this group applies' using errcode = 'check_violation';
    end if;
    if coalesce(char_length(btrim(p_reason)), 0) = 0 or not exists (
      select 1 from jsonb_array_elements(v_members) e
      where (e ->> 'requirement_id')::uuid = p_requirement_id and (e ->> 'applicable')::boolean
    ) then
      raise exception 'a person chooses a requirement that applies, and says why'
        using errcode = 'check_violation';
    end if;
    v_applies := p_requirement_id;
  end if;
  select (e ->> 'version_id')::uuid into v_version from jsonb_array_elements(v_members) e
  where (e ->> 'requirement_id')::uuid = v_applies;

  select d.* into v_latest from public.precedence_decision d
  where d.group_id = p_group_id order by d.seq desc limit 1;
  if v_latest.id is not null and v_latest.members = v_members
     and v_latest.applies_version_id = v_version
     and v_latest.reason is not distinct from nullif(btrim(p_reason), '') then
    return v_latest.id;
  end if;
  insert into public.precedence_decision (project_id, group_id, applies_requirement_id,
    applies_version_id, basis, reason_code, reason, members, decided_by)
  values (v_project, p_group_id, v_applies, v_version,
    case when v_rule is not null then 'rule' else 'human' end::public.precedence_basis,
    v_reason_code, nullif(btrim(p_reason), ''), v_members, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 4. Checks that used another value ---------------------------------------------------------------

do $$
declare
  v_causes text[];
begin
  -- Keeps every cause the constraint allows today (another step may have added some).
  select array_agg(distinct m[1]) into v_causes
  from pg_constraint c,
    regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''::text', 'g') m
  where c.conrelid = 'public.check_revalidation'::regclass
    and c.conname = 'check_revalidation_cause_check';
  alter table public.check_revalidation drop constraint check_revalidation_cause_check;
  execute format('alter table public.check_revalidation add constraint '
    'check_revalidation_cause_check check (cause = any (%L::text[]))',
    array_append(v_causes, 'precedence'));
end;
$$;

/**
 * A decision that changes the value that applies (or the first one) flags every check bound to a
 * member of the group whose latest result used another version than the one that applies now.
 */
create function public.flag_precedence_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select d.applies_version_id from public.precedence_decision d
      where d.group_id = new.group_id and d.seq < new.seq order by d.seq desc limit 1)
     is not distinct from new.applies_version_id then
    return new;
  end if;
  insert into public.check_revalidation (project_id, check_id, result_id, cause, cause_id, reason)
  select c.project_id, c.id, r.id, 'precedence', new.id,
    'precedence recorded: another requirement version applies'
  from public.precedence_member m
  join public.rule_check c on c.requirement_id = m.requirement_id
  join lateral (
    select x.* from public.check_result x where x.check_id = c.id
    order by x.seq desc limit 1
  ) r on true
  where m.group_id = new.group_id
    and r.requirement_version_id is not null
    and r.requirement_version_id <> new.applies_version_id;
  return new;
end;
$$;
create trigger precedence_decision_flags_checks after insert on public.precedence_decision
for each row execute function public.flag_precedence_change();

-- 5. Grants ----------------------------------------------------------------------------------------

revoke execute on function public.written_numeric, public.cites_reference,
  public.precedence_proposal, public.create_precedence_group, public.record_precedence,
  public.flag_precedence_change
  from public, anon, authenticated;
grant execute on function public.precedence_proposal, public.create_precedence_group,
  public.record_precedence to authenticated;
