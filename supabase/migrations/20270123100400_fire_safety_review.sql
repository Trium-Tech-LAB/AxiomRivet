-- Audit lot 3, after the adversarial review of its trust boundary.
--
-- 1. The digest of a revision's content told the assurance level the screen no longer shows.
-- 2. A result recorded before its requirement was reworded into a fire safety one stayed shown.
-- 3. A smoke control check could be set up under the general fire safety version of its rule.
-- 4. Lifting the mark of a fire safety requirement was left to a role, not kept from the person
--    who set up or ran its checks, and took no reason.
-- 5. A check set up while its requirement read as a fire safety one kept that rule for ever.
-- 6. Two indexes for the reading at display.

-- 1. The digest of a content --------------------------------------------------------------------
-- The digest covered the state and the assurance level of each result, stored and computed. Every
-- other field of the content is read by a member, so a member rebuilt the content with each
-- candidate and compared. These four fields add nothing to the digest: `result_id` names a row
-- that is never rewritten, and the result computed under a decision of not applicable is the
-- latest one before it. They leave the digest. A revision submitted before this migration keeps
-- the digest it was signed with: its freshness is read against the earlier form.
create function public.content_for_digest(p_content jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(
    e.item - 'state' - 'assurance' - 'computed_state' - 'computed_assurance' order by e.ordinal),
    '[]')
  from jsonb_array_elements(p_content) with ordinality e (item, ordinal);
$$;
revoke execute on function public.content_for_digest from public, anon, authenticated;

create function public.content_digest(p_content jsonb) returns text
language sql immutable set search_path = '' as $$
  select public.snapshot_digest(public.content_for_digest(p_content));
$$;
revoke execute on function public.content_digest from public, anon, authenticated;

-- Whether the content of a deliverable is still the one a revision froze.
create function public.revision_fresh(p_revision public.revision) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_revision.content_digest in (
    public.content_digest(c.content),
    -- A revision submitted before the digest left the states out.
    public.snapshot_digest(c.content))
  from (select public.deliverable_content(p_revision.deliverable_id) as content offset 0) c;
$$;
revoke execute on function public.revision_fresh from public, anon, authenticated;

create or replace function public.require_fresh(p_revision public.revision, p_seen_digest text)
returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_seen_digest is distinct from p_revision.content_digest
     or not public.revision_fresh(p_revision) then
    raise exception 'revision % is stale: its content changed since it was submitted', p_revision.id
      using errcode = 'AR003';
  end if;
end;
$$;

create or replace function public.deliverable_digest(p_deliverable_id uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_project_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('deliverable', p_deliverable_id);
  select d.project_id into v_project_id from public.deliverable d where d.id = p_deliverable_id;
  if v_project_id is null or not public.is_member(v_project_id) then
    raise exception 'deliverable % not found', p_deliverable_id
      using errcode = 'insufficient_privilege';
  end if;
  return public.content_digest(public.deliverable_content(p_deliverable_id));
end;
$$;

-- The revisions of a project the caller reads whose deliverable changed since: the screen no
-- longer compares digests itself, which have two forms.
create function public.stale_revisions(p_project_id uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select r.id from public.revision r
  where r.project_id = p_project_id and public.reads_revision(r.id)
    and not public.revision_fresh(r);
$$;
revoke execute on function public.stale_revisions from public, anon;
grant execute on function public.stale_revisions to authenticated;

do $$
declare
  v_definition text := pg_get_functiondef('public.submit_revision(uuid, text)'::regprocedure);
  v_old constant text := 'v_digest := public.snapshot_digest(v_content);';
begin
  if position(v_old in v_definition) = 0 then
    raise exception 'submit_revision no longer holds the expression this migration replaces';
  end if;
  execute replace(v_definition, v_old, 'v_digest := public.content_digest(v_content);');
end;
$$;

-- 2. The terms of the version in force ----------------------------------------------------------
-- The terms were read on the version a result was computed on alone: a requirement reworded
-- into a fire safety one left its earlier result shown. They are read on that version and on
-- the validated version in force: either makes it a fire safety one.
create or replace function public.fire_safety_reason(p_requirement_id uuid,
  p_version_id uuid default null)
returns text
language sql stable security definer set search_path = '' as $$
  select case
    when exists (
      select 1 from public.requirement r
      join public.work_package w on w.id = r.work_package_id
      where r.id = p_requirement_id and w.trade in ('smoke_control', 'sprinkler', 'low_current'))
      then 'package'
    when m.fire_safety then 'person'
    when m.fire_safety is false then null
    when exists (
      select 1 from public.requirement_version v
      where v.requirement_id = p_requirement_id
        and (v.id = p_version_id
          or v.id = public.validated_requirement_version(p_requirement_id))
        and public.names_fire_safety(v.text || ' ' || coalesce(v.passage, '')))
      then 'term'
  end
  from (select 1) one
  left join lateral (
    select x.fire_safety from public.requirement_fire_safety x
    where x.requirement_id = p_requirement_id order by x.seq desc limit 1
  ) m on true;
$$;

-- 3 and 5. The rule of a check, read again each time --------------------------------------------
-- The rule a general fire safety version stands for; any other rule as it is.
create function public.general_rule(p_rule public.check_rule) returns public.check_rule
language sql immutable set search_path = '' as $$
  select case when p_rule::text like 'fire\_safety\_%'
    then public.engine_rule(p_rule)::public.check_rule else p_rule end;
$$;
revoke execute on function public.general_rule from public, anon, authenticated;

-- The rule a check of this deliverable and requirement runs under. A rule of fire safety by
-- itself (smoke control, emergency lighting, fire detection, sprinkler) stays. A general rule,
-- named as such or by its fire safety version, is read again: the smoke control rule on a smoke
-- control check where one exists, else the fire safety version on a fire safety check, else the
-- general rule. So a smoke control check never runs under the general fire safety version, whose
-- validation is another practitioner's, and a check whose requirement is no longer a fire
-- safety one records its next result under the general rule.
create or replace function public.fire_safety_rule_for(p_rule public.check_rule,
  p_deliverable_id uuid, p_requirement_id uuid, p_version_id uuid)
returns public.check_rule
language sql stable security definer set search_path = '' as $$
  select case
    when public.is_fire_safety_rule(g.rule) then g.rule
    when public.check_is_smoke(p_deliverable_id, p_requirement_id)
      then coalesce(public.smoke_alias(g.rule), public.fire_safety_alias(g.rule))
    when public.check_fire_safety(p_deliverable_id, p_requirement_id, p_version_id) is not null
      then public.fire_safety_alias(g.rule)
    else g.rule
  end
  from (select public.general_rule(p_rule) as rule offset 0) g;
$$;

create or replace function public.rule_check_fire_safety_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- One lock per requirement, as the other guards take it, then the rows that decide, locked
  -- against a concurrent move.
  perform pg_advisory_xact_lock(726177, hashtext(new.requirement_id::text));
  if public.is_fire_safety_rule(public.general_rule(new.rule)) then
    return new;
  end if;
  perform 1 from public.deliverable d where d.id = new.deliverable_id for share;
  perform 1 from public.requirement r where r.id = new.requirement_id for share;
  new.rule := public.fire_safety_rule_for(new.rule, new.deliverable_id, new.requirement_id, null);
  if new.rule is null then
    raise exception 'this rule has no fire safety version' using errcode = 'AR041';
  end if;
  return new;
end;
$$;

create or replace function public.check_result_fire_safety_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_check public.rule_check;
begin
  if new.state not in ('satisfied', 'violated', 'not_verifiable')
     or public.is_fire_safety_rule(public.general_rule(new.rule)) then
    return new;
  end if;
  select c.* into v_check from public.rule_check c where c.id = new.check_id;
  new.rule := public.fire_safety_rule_for(new.rule, v_check.deliverable_id,
    v_check.requirement_id, new.requirement_version_id);
  if new.rule is null then
    raise exception 'this rule has no fire safety version' using errcode = 'AR041';
  end if;
  return new;
end;
$$;

-- A result stands for its check only under the rule that check runs under now. One recorded under
-- a general rule on a check that is a fire safety one now was already read as outside; so is one
-- recorded under the general fire safety version on a check that is a smoke control one now
-- (its deliverable or its requirement moved into such a package): the two are validated apart,
-- and the first being validated says nothing of the second (automated review). It is displayed
-- as a fire safety result nobody validated and is to run again, like the others.
create or replace function public.result_outside_fire_safety(p_check_id uuid,
  p_rule public.check_rule, p_version_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select case
    -- A rule of fire safety by itself stays the rule of its check.
    when public.is_fire_safety_rule(public.general_rule(p_rule)) then false
    else coalesce((
      select case
        when public.check_is_smoke(c.deliverable_id, c.requirement_id)
          then coalesce(public.smoke_alias(public.general_rule(p_rule)),
            public.fire_safety_alias(public.general_rule(p_rule))) is distinct from p_rule
        when public.check_fire_safety(c.deliverable_id, c.requirement_id, p_version_id)
            is not null
          then public.fire_safety_alias(public.general_rule(p_rule)) is distinct from p_rule
        else false
      end
      from public.rule_check c where c.id = p_check_id), false)
  end;
$$;

-- 4. Lifting a mark ------------------------------------------------------------------------------
-- A lift is what may show results that find no gap: saying a requirement is not a fire safety
-- one, or giving one a person marked back to the reading of its terms. It takes a reason, and it
-- is not for the account that set up or ran a check of the requirement: the separation a
-- derogation asks for.
alter table public.requirement_fire_safety
  add column reason text check (reason is null or char_length(btrim(reason)) between 1 and 2000);

drop function public.set_requirement_fire_safety(uuid, boolean);
create function public.set_requirement_fire_safety(p_requirement_id uuid, p_fire_safety boolean,
  p_reason text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_requirement public.requirement;
  v_marked boolean;
  v_lift boolean;
  v_id uuid;
begin
  perform public.require_aal2();
  select r.* into v_requirement from public.requirement r where r.id = p_requirement_id;
  if v_requirement.id is null or public.access_level(v_requirement.project_id) is null
     or public.access_level(v_requirement.project_id) = 'external' then
    raise exception 'requirement % not found', p_requirement_id
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_scope_of('requirement', p_requirement_id);
  perform public.lock_project_access(v_requirement.project_id);
  -- The lock the guards of a check take: a mark and a check set up at once follow each other.
  perform pg_advisory_xact_lock(726177, hashtext(p_requirement_id::text));
  select x.fire_safety into v_marked from public.requirement_fire_safety x
  where x.requirement_id = p_requirement_id order by x.seq desc limit 1;
  v_lift := p_fire_safety is false or (p_fire_safety is null and v_marked is true);
  perform public.require_role(v_requirement.project_id, case
    when v_lift then array['change_manager', 'checker', 'approver']
    else array['producer', 'change_manager', 'checker', 'approver']
  end::public.project_role[]);
  if p_fire_safety is not true and public.fire_safety_reason(p_requirement_id) = 'package' then
    raise exception 'a requirement of a fire safety work package is a fire safety requirement'
      using errcode = 'check_violation';
  end if;
  if v_lift then
    if nullif(btrim(p_reason), '') is null then
      raise exception 'saying that a requirement is not a fire safety one takes a reason'
        using errcode = 'check_violation';
    end if;
    if exists (select 1 from public.rule_check c
               where c.requirement_id = p_requirement_id and c.created_by = auth.uid())
       or exists (select 1 from public.check_result x
                  join public.rule_check c on c.id = x.check_id
                  where c.requirement_id = p_requirement_id and x.actor_id = auth.uid()) then
      raise exception 'a person who set up or ran a check of this requirement does not say it is not a fire safety one'
        using errcode = 'AR002';
    end if;
  end if;
  insert into public.requirement_fire_safety (project_id, requirement_id, fire_safety, author_id,
    reason)
  values (v_requirement.project_id, p_requirement_id, p_fire_safety, auth.uid(),
    case when v_lift then btrim(p_reason) end)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.set_requirement_fire_safety from public, anon;
grant execute on function public.set_requirement_fire_safety to authenticated;

-- 6. Indexes --------------------------------------------------------------------------------------
-- The checks of a requirement and of a deliverable are read for each result displayed.
create index rule_check_requirement_idx on public.rule_check (requirement_id);
create index rule_check_deliverable_idx on public.rule_check (deliverable_id);
