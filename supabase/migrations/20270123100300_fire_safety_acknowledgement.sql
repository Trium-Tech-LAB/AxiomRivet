-- Audit lot 3, part 4: one signed acknowledgement per revision for the fire safety checks on
-- which the tool states nothing (maintainer, 2026-12-08).
--
-- A fire safety rule nobody validated shows a possible gap, never a result that finds none. At
-- approval, such a result that found none blocked: the approver had to grant a derogation, check
-- by check, with a reason, on a result the screen does not show. The approver now signs once the
-- list of these checks: the signature says that the tool states nothing on them, and nothing else.
-- A possible gap, a result to run again and a result of a revised rule still block and still take
-- a reasoned derogation each.

-- 1. The checks of a revision on which the tool states nothing ------------------------------------
-- Frozen with a result that found no gap (or set aside as not applicable on top of one), under a
-- fire safety rule that is not validated, and blocked for that reason alone: not a result recorded
-- before its requirement was a fire safety one, not a result of a revised rule.
create function public.revision_unstated(p_revision_id uuid)
returns table (check_id uuid, result_id uuid)
language sql stable security definer set search_path = '' as $$
  select x.check_id, x.id
  from public.revision r
  cross join lateral jsonb_array_elements(r.content) c
  join public.check_result x on x.id = (c ->> 'result_id')::uuid
  left join lateral (
    select y.rule, y.rule_version, y.requirement_version_id from public.check_result y
    where y.check_id = x.check_id and y.seq < x.seq and y.state <> 'not_applicable'
    order by y.seq desc limit 1
  ) k on true
  where r.id = p_revision_id
    and not public.rule_superseded(x.rule, x.rule_version)
    and (
      ((c ->> 'state') = 'satisfied'
        and public.no_gap_hidden(x.rule, x.rule_version)
        and not public.result_outside_fire_safety(x.check_id, x.rule, x.requirement_version_id))
      or ((c ->> 'state') = 'not_applicable'
        and (c ->> 'computed_state') = 'satisfied'
        and k.rule is not null
        and public.no_gap_hidden(k.rule, k.rule_version)
        and not public.rule_superseded(k.rule, k.rule_version)
        and not public.result_outside_fire_safety(x.check_id, k.rule, k.requirement_version_id))
    );
$$;
revoke execute on function public.revision_unstated from public, anon, authenticated;

-- 2. The acknowledgement --------------------------------------------------------------------------
create table public.fire_safety_acknowledgement (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  revision_id uuid not null,
  -- The results the signature covers, sorted: the list the person read.
  result_ids uuid[] not null check (cardinality(result_ids) between 1 and 5000),
  author_id uuid not null references auth.users (id) on delete cascade,
  content_digest text not null,
  -- sha256 of author, revision, results and content digest.
  signature text not null check (signature ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  foreign key (revision_id, project_id) references public.revision (id, project_id)
);
create index fire_safety_acknowledgement_revision_idx
  on public.fire_safety_acknowledgement (revision_id);

create trigger fire_safety_acknowledgement_refuse_update before update
on public.fire_safety_acknowledgement for each row execute function public.refuse_update();
create trigger fire_safety_acknowledgement_refuse_delete before delete
on public.fire_safety_acknowledgement for each row execute function public.refuse_delete();
create trigger fire_safety_acknowledgement_refuse_truncate before truncate
on public.fire_safety_acknowledgement for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.fire_safety_acknowledgement
for each row execute function public.audit_row();

alter table public.fire_safety_acknowledgement enable row level security;
create policy second_factor on public.fire_safety_acknowledgement as restrictive for all
  to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- Read as a derogation is: our accounts, a limited one within its work packages.
create policy fire_safety_acknowledgement_select on public.fire_safety_acknowledgement for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and revision_id in (select r.id from public.revision r)));

revoke all on public.fire_safety_acknowledgement from anon, authenticated;
grant select on public.fire_safety_acknowledgement to authenticated;
revoke insert, update, delete, truncate on public.fire_safety_acknowledgement from service_role;
revoke all on sequence public.fire_safety_acknowledgement_seq_seq from anon, authenticated;

-- The results of a revision an acknowledgement covers today: signed, and still on the list.
create function public.revision_acknowledged(p_revision_id uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select u.result_id from public.revision_unstated(p_revision_id) u
  where exists (
    select 1 from public.fire_safety_acknowledgement a
    where a.revision_id = p_revision_id and u.result_id = any (a.result_ids));
$$;
revoke execute on function public.revision_acknowledged from public, anon, authenticated;

/**
 * Signs the list of the fire safety checks of a revision on which the tool states nothing. The
 * approver or the regulatory officer, at the approval stage, who neither produced nor checked the
 * revision: the separation a derogation asks for. The list signed is the one the person read: a
 * list that changed since is refused, to be read again.
 */
create function public.acknowledge_fire_safety(p_revision_id uuid, p_result_ids uuid[])
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_revision public.revision;
  v_stage public.workflow_stage;
  v_checker uuid;
  v_read uuid[];
  v_current uuid[];
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('revision', p_revision_id);
  select * into v_revision from public.revision r where r.id = p_revision_id;
  perform public.require_role(v_revision.project_id,
    array['approver', 'compliance_officer']::public.project_role[]);
  perform 1 from public.revision r where r.id = p_revision_id for update;
  select s.stage into v_stage from public.revision_stage s where s.revision_id = p_revision_id;
  if v_stage is distinct from 'approval' then
    raise exception 'revision % is not awaiting approval', p_revision_id using errcode = 'AR005';
  end if;
  select t.author_id into v_checker from public.revision_transition t
  where t.revision_id = p_revision_id and t.action = 'validate' order by t.seq desc limit 1;
  if auth.uid() = v_checker or auth.uid() in (select public.revision_authors(p_revision_id)) then
    raise exception 'a person who produced or checked this revision does not acknowledge its fire safety checks'
      using errcode = 'AR002';
  end if;
  select coalesce(array_agg(distinct i order by i), '{}') into v_read
  from unnest(p_result_ids) i where i is not null;
  select coalesce(array_agg(u.result_id order by u.result_id), '{}') into v_current
  from public.revision_unstated(p_revision_id) u
  where u.result_id not in (select public.revision_acknowledged(p_revision_id))
    -- A check a derogation already covers no longer blocks, and is not on the list to sign: one
    -- granted when such a result still blocked (before this migration) stands as it is.
    and not exists (
      select 1 from public.derogation d
      where d.revision_id = p_revision_id and d.result_id = u.result_id
    );
  if cardinality(v_current) = 0 or v_read is distinct from v_current then
    raise exception 'the fire safety checks of revision % to acknowledge are not the ones read: read the list again',
      p_revision_id using errcode = 'AR113';
  end if;
  insert into public.fire_safety_acknowledgement (project_id, revision_id, result_ids, author_id,
    content_digest, signature)
  values (v_revision.project_id, p_revision_id, v_current, auth.uid(), v_revision.content_digest,
    encode(sha256(convert_to(concat_ws('|', auth.uid(), p_revision_id,
      array_to_string(v_current, ','), v_revision.content_digest), 'UTF8')), 'hex'))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.acknowledge_fire_safety from public, anon;
grant execute on function public.acknowledge_fire_safety to authenticated;

-- 3. What blocks an approval ----------------------------------------------------------------------
-- As before, less the results an acknowledgement covers.
create or replace function public.blocking_results(p_revision_id uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select (c ->> 'result_id')::uuid
  from public.revision r
  -- Once for the revision, not once for each of its checks.
  cross join lateral (
    select coalesce(array_agg(i), '{}') as ids from public.revision_acknowledged(r.id) i
  ) acknowledged
  cross join lateral jsonb_array_elements(r.content) c
  left join public.check_result x on x.id = (c ->> 'result_id')::uuid
  left join lateral (
    select y.rule, y.rule_version, y.requirement_version_id from public.check_result y
    where y.check_id = x.check_id and y.seq < x.seq and y.state <> 'not_applicable'
    order by y.seq desc limit 1
  ) k on true
  where r.id = p_revision_id and public.reads_revision(r.id)
    and (
      c ->> 'result_id' is null
      or public.displayed_result_state(x.check_id, c ->> 'state', x.rule, x.rule_version,
          x.requirement_version_id)
        not in ('satisfied', 'not_applicable')
      or ((c ->> 'state') = 'not_applicable' and (
        (c ->> 'computed_state') <> 'satisfied'
        or public.no_gap_hidden(coalesce(k.rule, x.rule), k.rule_version)
        or public.result_outside_fire_safety(x.check_id, coalesce(k.rule, x.rule),
          k.requirement_version_id)
      ))
      -- Computed by a version of the rule that has since been revised, or set aside as not
      -- applicable on top of such a result.
      or public.rule_superseded(x.rule, x.rule_version)
      or ((c ->> 'state') = 'not_applicable' and public.rule_superseded(k.rule, k.rule_version))
    )
    and not exists (
      select 1 from public.derogation d
      where d.revision_id = r.id and d.result_id = (c ->> 'result_id')::uuid
    )
    and (c ->> 'result_id' is null
      or (c ->> 'result_id')::uuid <> all (acknowledged.ids));
$$;

-- 4. The checks of a revision, with what is left to acknowledge -----------------------------------
drop function public.revision_checks(uuid);
/**
 * The checks a revision froze at submission, each with its result as displayed today: the
 * revisions of a project the caller reads. `unstated`: a fire safety check on which the tool
 * states nothing, which an acknowledgement covers; `acknowledged`: one did.
 */
create function public.revision_checks(p_project_id uuid)
returns table (revision_id uuid, ordinal integer, check_id uuid, object text, result_id uuid,
  state text, assurance public.assurance_level, computed_state text,
  computed_assurance public.assurance_level, indicative boolean, computed_indicative boolean,
  unstated boolean, acknowledged boolean)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select r.id, c.ordinal::integer, (c.item ->> 'check_id')::uuid, c.item ->> 'object', x.id,
    s.displayed_state, s.assurance, s.displayed_computed_state, s.computed_assurance,
    coalesce(x.rule_version is not null
      and public.subject_status('rule', x.rule::text, x.rule_version) <> 'validated', false),
    coalesce(s.computed_indicative, false),
    x.id is not null and x.id = any (unstated.ids),
    x.id is not null and x.id = any (acknowledged.ids)
  from public.revision r
  -- Once for each revision, not once for each of its checks.
  cross join lateral (
    select coalesce(array_agg(u.result_id), '{}') as ids from public.revision_unstated(r.id) u
  ) unstated
  cross join lateral (
    select coalesce(array_agg(i), '{}') as ids from public.revision_acknowledged(r.id) i
  ) acknowledged
  cross join lateral jsonb_array_elements(r.content) with ordinality c (item, ordinal)
  left join public.check_result x on x.id = (c.item ->> 'result_id')::uuid
  left join lateral public.shown_result(x.id) s on true
  where r.project_id = p_project_id and public.reads_revision(r.id)
  order by r.seq, c.ordinal;
$$;
revoke execute on function public.revision_checks from public, anon;
grant execute on function public.revision_checks to authenticated;
