-- Step 20, expert review: hardening of the requirements register.

-- Finding 2: a new version may cite a fragment of a re-issued specification. The fragment moves
-- to each version; the requirement keeps the fragment it was first proposed from.
alter table public.requirement_version add column fragment_id uuid;
-- The backfill is the one rewrite of these rows, done by the migration itself.
alter table public.requirement_version disable trigger requirement_version_refuse_update;
update public.requirement_version v set fragment_id = r.fragment_id
from public.requirement r where r.id = v.requirement_id;
alter table public.requirement_version enable trigger requirement_version_refuse_update;
alter table public.requirement_version
  alter column fragment_id set not null,
  add foreign key (fragment_id, project_id) references public.fragment (id, project_id);

-- Finding 3: a citation must say something: at least ten letters or digits.
alter table public.requirement_version
  add constraint requirement_version_passage_substantive
    check (char_length(regexp_replace(passage, '[^[:alnum:]]', '', 'g')) >= 10),
  add constraint requirement_version_text_substantive
    check (char_length(regexp_replace(text, '[^[:alnum:]]', '', 'g')) >= 3);

-- Finding 1 (backstop): one row per validated version number.
create unique index requirement_version_number_idx
  on public.requirement_version (requirement_id, version) where version is not null;

create or replace function public.requirement_passage_in_fragment() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from public.fragment f
    where f.id = new.fragment_id and f.project_id = new.project_id
      and strpos(f.text, new.passage) > 0
  ) then
    raise exception 'requirement passage is not an exact substring of its fragment'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- Finding 1: the guard reads the validated state under a lock, so that a rejection committing
-- at the same time cannot slip between the read and the insert. A check row is never rewritten.
create or replace function public.check_requires_validated_requirement() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.requirement r where r.id = new.requirement_id for share;
  if public.validated_requirement_version(new.requirement_id) is null then
    raise exception 'requirement % is not validated', new.requirement_id
      using errcode = 'AR001';
  end if;
  return new;
end;
$$;
create trigger rule_check_refuse_update before update on public.rule_check
for each row execute function public.refuse_update();
create trigger rule_check_refuse_delete before delete on public.rule_check
for each row execute function public.refuse_delete();

-- Finding 7: no caller reads another project's validation state through this function.
revoke execute on function public.validated_requirement_version from authenticated;

-- Finding 5: what the examination of a fragment gave, so that a refusal stays visible.
alter table public.requirement_scan add column outcome text not null default 'no_requirement'
  check (outcome in ('no_requirement', 'proposed', 'citation', 'model_error'));

drop function public.mark_fragment_examined(uuid, text, text);
create function public.mark_fragment_examined(
  p_fragment_id uuid, p_model text, p_prompt_version text, p_outcome text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
begin
  select f.project_id into v_project_id from public.fragment f where f.id = p_fragment_id;
  if v_project_id is null or not public.owns_project(v_project_id) then
    raise exception 'fragment % not found', p_fragment_id using errcode = 'foreign_key_violation';
  end if;
  insert into public.requirement_scan (project_id, fragment_id, model, prompt_version, outcome)
  values (v_project_id, p_fragment_id, p_model, p_prompt_version, p_outcome)
  on conflict do nothing;
end;
$$;

drop function public.propose_requirement(
  uuid, text, text, public.assessment_origin, public.quantity_kind, public.comparator, text, text,
  text, text
);
create function public.propose_requirement(
  p_fragment_id uuid,
  p_text text,
  p_passage text,
  p_origin public.assessment_origin,
  p_quantity_kind public.quantity_kind default null,
  p_comparator public.comparator default null,
  p_threshold text default null,
  p_unit text default null,
  p_model text default null,
  p_prompt_version text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_requirement_id uuid;
  v_id uuid;
begin
  select f.project_id into v_project_id from public.fragment f where f.id = p_fragment_id;
  if v_project_id is null or not public.owns_project(v_project_id) then
    raise exception 'fragment % not found', p_fragment_id using errcode = 'foreign_key_violation';
  end if;
  insert into public.requirement (project_id, fragment_id, created_by)
  values (v_project_id, p_fragment_id, auth.uid())
  returning id into v_requirement_id;
  insert into public.requirement_version (
    project_id, requirement_id, fragment_id, status, text, passage, quantity_kind, comparator,
    threshold, unit, origin, model, prompt_version, author_id
  ) values (
    v_project_id, v_requirement_id, p_fragment_id, 'proposed', p_text, p_passage,
    p_quantity_kind, p_comparator, p_threshold, p_unit, p_origin, p_model, p_prompt_version,
    auth.uid()
  ) returning id into v_id;
  return v_id;
end;
$$;

-- Finding 6: a decision applies to the current row only (AR003 otherwise), and validating what is
-- already the current validated version inserts nothing.
drop function public.decide_requirement(
  uuid, public.requirement_status, text, text, public.quantity_kind, public.comparator, text, text
);
create function public.decide_requirement(
  p_revises_id uuid,
  p_status public.requirement_status,
  p_text text,
  p_passage text,
  p_quantity_kind public.quantity_kind default null,
  p_comparator public.comparator default null,
  p_threshold text default null,
  p_unit text default null,
  p_fragment_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_revised public.requirement_version;
  v_current uuid;
  v_version integer;
  v_id uuid;
begin
  select * into v_revised from public.requirement_version v where v.id = p_revises_id;
  if v_revised.id is null or not public.owns_project(v_revised.project_id) then
    raise exception 'requirement version % not found', p_revises_id
      using errcode = 'foreign_key_violation';
  end if;
  if p_status = 'proposed' then
    raise exception 'a decision validates or rejects' using errcode = 'invalid_parameter_value';
  end if;
  -- Serialises decisions on one requirement so that version numbers stay unique.
  perform 1 from public.requirement r where r.id = v_revised.requirement_id for update;
  select v.id into v_current from public.requirement_version v
  where v.requirement_id = v_revised.requirement_id order by v.seq desc limit 1;
  if v_current <> p_revises_id then
    raise exception 'requirement version % is no longer the current one', p_revises_id
      using errcode = 'AR003';
  end if;
  if p_status = 'validated' and v_revised.status = 'validated'
     and v_revised.text = p_text and v_revised.passage = p_passage
     and v_revised.fragment_id = coalesce(p_fragment_id, v_revised.fragment_id)
     and v_revised.quantity_kind is not distinct from p_quantity_kind
     and v_revised.comparator is not distinct from p_comparator
     and v_revised.threshold is not distinct from p_threshold
     and v_revised.unit is not distinct from p_unit then
    return v_revised.id;
  end if;
  if p_status = 'validated' then
    select coalesce(max(v.version), 0) + 1 into v_version
    from public.requirement_version v where v.requirement_id = v_revised.requirement_id;
  end if;
  insert into public.requirement_version (
    project_id, requirement_id, fragment_id, revises_id, status, version, text, passage,
    quantity_kind, comparator, threshold, unit, origin, author_id
  ) values (
    v_revised.project_id, v_revised.requirement_id,
    coalesce(p_fragment_id, v_revised.fragment_id), p_revises_id, p_status, v_version, p_text,
    p_passage, p_quantity_kind, p_comparator, p_threshold, p_unit, 'human', auth.uid()
  ) returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.propose_requirement, public.decide_requirement,
  public.mark_fragment_examined from public, anon;
grant execute on function public.propose_requirement, public.decide_requirement,
  public.mark_fragment_examined to authenticated;
