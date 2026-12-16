-- R141 (docs/ROADMAP.md, "Validated memory of the job", maintainer, 2026-12-16): the decisions
-- and actions of site meetings, as a register of their own.
--
-- A site decision is what a site meeting decided or asked someone to do, read from that meeting's
-- minutes: a document of type `site_minutes` whose meeting date a person confirmed at import
-- (`document.meeting_on`, immutable). A decision is placed at its meeting date, never at its
-- import date (R43 design decision); minutes without a meeting date are not read.
--
-- The model may propose a decision from one fragment of the minutes; only a person validates,
-- corrects or rejects it (invariant 3), or records one directly. Every row is inserted, never
-- updated (invariant 6): a correction is a new version with its full set of citations, the latest
-- version is authoritative and the earlier ones stay readable.
--
-- One decision, one meeting: the minutes are named on the decision itself and every citation of
-- every version is an exact passage (invariant 2) of a fragment of those minutes. So a decision is
-- read entirely or not at all, and its meeting date is one date.
--
-- Two axes, never merged: the review of the content (`proposed`, `validated`, `rejected`) and the
-- follow-up recorded by people on a validated decision (`open`, `done`, `cancelled`; `done` for an
-- action only, a decision stays in force until cancelled), with a due date for an action, entered
-- by a person (the model writes none: a written deadline stays in the quoted passage).
--
-- Read access: an external account reads nothing of the register (as the interface register,
-- R38). An internal account reads a decision of a project it reads in full, or, where it is
-- limited, a decision whose minutes it reads. Writes go through the functions below, for the
-- roles that keep the interface register (change manager, approver).
--
-- Error codes: 42501 refusal (role, scope, unknown or unreadable row, one answer for all);
-- AR261 a site decision rule (undated or other minutes, stale revision, status or due date on a
-- non-validated decision, `done` or a due date on a decision that is not an action).

-- 1. Types and tables ----------------------------------------------------------------------------

create type public.site_decision_kind as enum ('decision', 'action');
create type public.site_decision_review as enum ('proposed', 'validated', 'rejected');
create type public.site_decision_state as enum ('open', 'done', 'cancelled');

create table public.site_decision (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  -- The minutes of the meeting that took the decision.
  document_id uuid not null,
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  unique (id, project_id)
);
create index site_decision_project_idx on public.site_decision (project_id);
create index site_decision_document_idx on public.site_decision (document_id);

create table public.site_decision_version (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  item_id uuid not null,
  -- The version this one validates, corrects or rejects.
  revises_id uuid,
  review public.site_decision_review not null,
  kind public.site_decision_kind not null,
  text text not null check (char_length(btrim(text)) between 1 and 1000
    and text !~ '[[:cntrl:]]'),
  -- The work package the decision concerns, if one.
  work_package_id uuid,
  origin public.assessment_origin not null,
  model text check (char_length(model) between 1 and 200),
  prompt_version text check (prompt_version ~ '^[a-z]+-[0-9]{1,6}$'),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  -- The text's vectors, for the memory beside the assistant (R140): the French one folded as the
  -- fragments' (20270211103300), the English one as theirs.
  search tsvector generated always as (public.search_vector_french(text)) stored,
  search_english tsvector generated always as (to_tsvector('english'::regconfig, text)) stored,
  foreign key (item_id, project_id) references public.site_decision (id, project_id)
    on delete cascade,
  foreign key (revises_id, project_id) references public.site_decision_version (id, project_id),
  foreign key (work_package_id, project_id) references public.work_package (id, project_id),
  check ((origin = 'llm') = (model is not null and prompt_version is not null)),
  -- The model proposes, a person decides (invariant 3).
  check (origin = 'human' or review = 'proposed'),
  unique (id, project_id)
);
create index site_decision_version_item_idx on public.site_decision_version (item_id, seq desc);
create index site_decision_version_search_idx on public.site_decision_version using gin (search);
create index site_decision_version_search_english_idx on public.site_decision_version
  using gin (search_english);

create table public.site_decision_citation (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  version_id uuid not null,
  -- Set by the trigger below from the version and the fragment.
  item_id uuid not null,
  document_id uuid not null,
  fragment_id uuid not null,
  -- Exact substring of the fragment (trigger below), as for every citation (invariant 2).
  passage text not null check (btrim(passage) <> '' and char_length(passage) <= 4000),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (version_id, project_id) references public.site_decision_version (id, project_id)
    on delete cascade,
  foreign key (item_id, project_id) references public.site_decision (id, project_id)
    on delete cascade,
  foreign key (fragment_id, project_id) references public.fragment (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade
);
create index site_decision_citation_version_idx on public.site_decision_citation (version_id);

create table public.site_decision_due (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  item_id uuid not null,
  -- Null: the date is withdrawn.
  due_on date,
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (item_id, project_id) references public.site_decision (id, project_id)
    on delete cascade
);
create index site_decision_due_item_idx on public.site_decision_due (item_id, seq desc);

create table public.site_decision_status (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  item_id uuid not null,
  -- The validated version the status was recorded on.
  version_id uuid not null,
  status public.site_decision_state not null,
  reason text check (char_length(btrim(reason)) between 1 and 2000),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (item_id, project_id) references public.site_decision (id, project_id)
    on delete cascade,
  foreign key (version_id, project_id) references public.site_decision_version (id, project_id)
    on delete cascade,
  check (status <> 'cancelled' or reason is not null)
);
create index site_decision_status_item_idx on public.site_decision_status (item_id, seq desc);

-- Fragments of minutes the model has examined for a prompt version, so that a run does not ask
-- twice. `too_long`: a fragment longer than the model is sent (minutes imported before the
-- fragment cap of 20270211103400 may hold one), counted on the screen and never read.
create table public.site_decision_scan (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  document_id uuid not null,
  fragment_id uuid not null,
  model text not null check (char_length(model) between 1 and 200),
  prompt_version text not null check (prompt_version ~ '^[a-z]+-[0-9]{1,6}$'),
  outcome text not null
    check (outcome in ('no_item', 'proposed', 'refused', 'model_error', 'too_long')),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  unique (fragment_id, prompt_version)
);
create index site_decision_scan_project_idx on public.site_decision_scan (project_id);

-- 2. Every table: a signed-in person's insert-only rows, audited, second factor -------------------

do $$
declare
  t text;
begin
  foreach t in array array['site_decision', 'site_decision_version', 'site_decision_citation',
    'site_decision_due', 'site_decision_status', 'site_decision_scan']
  loop
    execute format('create trigger %1$s_person before insert on public.%1$s
      for each row execute function public.require_person_act()', t);
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
    execute format('alter table public.%1$s enable row level security', t);
    execute format('create policy second_factor on public.%1$s as restrictive for all
      to authenticated using ((select public.require_aal2()))
      with check ((select public.require_aal2()))', t);
    -- An API session reads only the projects its token names (R119).
    execute format('create policy api_projects on public.%1$s as restrictive for all
      using ((select not public.is_api_session()) or public.api_reaches(project_id))
      with check ((select not public.is_api_session()) or public.api_reaches(project_id))', t);
    execute format('revoke all on public.%1$s from anon, authenticated', t);
    execute format('grant select on public.%1$s to authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%1$s from service_role', t);
  end loop;
end;
$$;

-- 3. Source rules ---------------------------------------------------------------------------------

/** Minutes a decision may come from: a document of the project of type `site_minutes`, dated. */
create function public.require_dated_minutes(p_project_id uuid, p_document_id uuid)
returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.document d
      where d.id = p_document_id and d.project_id = p_project_id and d.type = 'site_minutes'
        and d.meeting_on is not null) then
    raise exception 'a site decision comes from dated site meeting minutes' using errcode = 'AR261';
  end if;
end;
$$;

create function public.site_decision_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_dated_minutes(new.project_id, new.document_id);
  return new;
end;
$$;
create trigger site_decision_rules before insert on public.site_decision
for each row execute function public.site_decision_rules();

/**
 * A citation: its item and document are those of its version and fragment; the fragment belongs
 * to the minutes of its decision; its passage is an exact substring of the fragment.
 */
create function public.site_decision_citation_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_item uuid;
  v_minutes uuid;
  v_fragment public.fragment;
begin
  select v.item_id, i.document_id into v_item, v_minutes
  from public.site_decision_version v join public.site_decision i on i.id = v.item_id
  where v.id = new.version_id and v.project_id = new.project_id;
  select * into v_fragment from public.fragment f
  where f.id = new.fragment_id and f.project_id = new.project_id;
  if v_item is null or v_fragment.id is null then
    raise exception 'citation of an unknown version or fragment' using errcode = 'AR261';
  end if;
  if v_fragment.document_id <> v_minutes then
    raise exception 'a site decision cites the minutes of its own meeting' using errcode = 'AR261';
  end if;
  new.item_id := v_item;
  new.document_id := v_fragment.document_id;
  if strpos(v_fragment.text, new.passage) = 0 then
    raise exception 'site decision citation is not an exact substring of its fragment'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger site_decision_citation_rules before insert on public.site_decision_citation
for each row execute function public.site_decision_citation_rules();

/** A scan is of a fragment of dated minutes of the project. */
create function public.site_decision_scan_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.fragment f
      where f.id = new.fragment_id and f.project_id = new.project_id
        and f.document_id = new.document_id) then
    raise exception 'scan of an unknown fragment' using errcode = 'AR261';
  end if;
  perform public.require_dated_minutes(new.project_id, new.document_id);
  return new;
end;
$$;
create trigger site_decision_scan_rules before insert on public.site_decision_scan
for each row execute function public.site_decision_scan_rules();

-- 4. Who reads what ------------------------------------------------------------------------------

/**
 * The decisions the caller reads: every decision of a project it reads in full; in a project
 * where it is limited, a decision whose minutes it reads. An external account reads none.
 */
create function public.readable_site_decisions() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select i.id from public.site_decision i
  where i.project_id in (select public.full_projects())
  union all
  select i.id from public.site_decision i
  where i.project_id in (select public.limited_projects())
    and i.document_id in (select public.readable_documents());
$$;

create policy site_decision_select on public.site_decision for select to authenticated
  using (id in (select public.readable_site_decisions()));
create policy site_decision_version_select on public.site_decision_version for select
  to authenticated using (item_id in (select public.readable_site_decisions()));
create policy site_decision_citation_select on public.site_decision_citation for select
  to authenticated using (item_id in (select public.readable_site_decisions()));
create policy site_decision_due_select on public.site_decision_due for select to authenticated
  using (item_id in (select public.readable_site_decisions()));
create policy site_decision_status_select on public.site_decision_status for select
  to authenticated using (item_id in (select public.readable_site_decisions()));
create policy site_decision_scan_select on public.site_decision_scan for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())));

-- Latest rows, read under the policies above.
create view public.site_decision_current with (security_invoker = true) as
select distinct on (v.item_id) v.id, v.seq, v.project_id, v.item_id, v.revises_id, v.review,
  v.kind, v.text, v.work_package_id, v.origin, v.model, v.prompt_version, v.decided_by,
  v.decided_at
from public.site_decision_version v
order by v.item_id, v.seq desc;

create view public.site_decision_due_current with (security_invoker = true) as
select distinct on (d.item_id) d.*
from public.site_decision_due d
order by d.item_id, d.seq desc;

create view public.site_decision_status_current with (security_invoker = true) as
select distinct on (s.item_id) s.*
from public.site_decision_status s
order by s.item_id, s.seq desc;

revoke all on public.site_decision_current, public.site_decision_due_current,
  public.site_decision_status_current from anon, authenticated;
grant select on public.site_decision_current, public.site_decision_due_current,
  public.site_decision_status_current to authenticated;

-- 5. Writes --------------------------------------------------------------------------------------

/** The common checks of a write on a project: second factor, internal account, a writing role. */
create function public.require_site_decision_writer(p_project_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if p_project_id is null or coalesce(public.access_level(p_project_id), 'external') = 'external'
  then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
  perform public.require_role(p_project_id,
    array['change_manager', 'approver']::public.project_role[]);
end;
$$;

/** A work package named on a decision is one of the project's, within the caller's scope. */
create function public.require_site_decision_package(p_project_id uuid, p_work_package_id uuid)
returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_work_package_id is null then
    return;
  end if;
  if not exists (select 1 from public.work_package w
      where w.id = p_work_package_id and w.project_id = p_project_id)
    or not public.in_scope(p_project_id, p_work_package_id) then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

/**
 * Writes the citations of a version. Each fragment must be of the project and of a document the
 * caller reads (checked before the passage, with the same answer as an unknown fragment, so that a
 * passage test is never an oracle on a piece the caller does not read); the trigger then requires
 * the decision's own minutes and an exact passage.
 */
create function public.write_site_decision_citations(
  p_project_id uuid, p_version_id uuid, p_citations jsonb
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_citation jsonb;
  v_fragment uuid;
  v_document uuid;
  v_count integer := 0;
begin
  if p_citations is null then
    return 0;
  end if;
  if jsonb_typeof(p_citations) <> 'array' or jsonb_array_length(p_citations) > 20 then
    raise exception 'citations are an array of at most 20' using errcode = 'invalid_parameter_value';
  end if;
  for v_citation in select * from jsonb_array_elements(p_citations) loop
    begin
      v_fragment := (v_citation ->> 'fragment_id')::uuid;
    exception when invalid_text_representation then
      v_fragment := null;
    end;
    v_document := null;
    select f.document_id into v_document from public.fragment f
    where f.id = v_fragment and f.project_id = p_project_id;
    if v_document is null or not public.can_read_document(v_document) then
      raise exception 'not found' using errcode = 'insufficient_privilege';
    end if;
    insert into public.site_decision_citation (project_id, version_id, item_id, document_id,
      fragment_id, passage, decided_by)
    values (p_project_id, p_version_id, (select v.item_id from public.site_decision_version v
        where v.id = p_version_id), v_document, v_fragment, v_citation ->> 'passage', auth.uid());
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

/**
 * A model's proposal from one fragment of dated minutes: a new decision, its first version
 * (`proposed`) and the one citation into that fragment. The model never validates.
 */
create function public.propose_site_decision(
  p_fragment_id uuid,
  p_kind public.site_decision_kind,
  p_text text,
  p_passage text,
  p_model text,
  p_prompt_version text,
  p_work_package_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_document uuid;
  v_item uuid;
  v_version uuid;
begin
  perform public.require_aal2();
  select f.project_id, f.document_id into v_project, v_document
  from public.fragment f where f.id = p_fragment_id;
  perform public.require_site_decision_writer(v_project);
  if not public.can_read_document(v_document) then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
  perform public.require_dated_minutes(v_project, v_document);
  perform public.require_site_decision_package(v_project, p_work_package_id);
  -- A proposal quotes a passage that says something, not a word or two of the minutes.
  if char_length(btrim(coalesce(p_passage, ''))) < 10 then
    raise exception 'a proposal quotes at least ten characters' using errcode = 'check_violation';
  end if;
  insert into public.site_decision (project_id, document_id, decided_by)
  values (v_project, v_document, auth.uid())
  returning id into v_item;
  insert into public.site_decision_version (project_id, item_id, review, kind, text,
    work_package_id, origin, model, prompt_version, decided_by)
  values (v_project, v_item, 'proposed', p_kind, p_text, p_work_package_id, 'llm', p_model,
    p_prompt_version, auth.uid())
  returning id into v_version;
  insert into public.site_decision_citation (project_id, version_id, item_id, document_id,
    fragment_id, passage, decided_by)
  values (v_project, v_version, v_item, v_document, p_fragment_id, p_passage, auth.uid());
  return v_version;
end;
$$;

/**
 * A person's decision on the latest version of a decision: validate it (possibly corrected) or
 * reject it. The new version carries its full set of citations, all in the decision's minutes.
 */
create function public.decide_site_decision(
  p_revises_id uuid,
  p_review public.site_decision_review,
  p_kind public.site_decision_kind,
  p_text text,
  p_citations jsonb,
  p_work_package_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_revised public.site_decision_version;
  v_document uuid;
  v_version uuid;
  v_count integer;
begin
  perform public.require_aal2();
  select * into v_revised from public.site_decision_version v where v.id = p_revises_id;
  perform public.require_site_decision_writer(v_revised.project_id);
  -- Serialises decisions on one item so that "latest" stays well defined.
  select i.document_id into v_document from public.site_decision i
  where i.id = v_revised.item_id for update;
  if not public.can_read_document(v_document) then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
  perform public.require_site_decision_package(v_revised.project_id, v_revised.work_package_id);
  perform public.require_site_decision_package(v_revised.project_id, p_work_package_id);
  if p_review is null or p_review = 'proposed' then
    raise exception 'a decision validates or rejects' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.site_decision_version v
      where v.item_id = v_revised.item_id and v.seq > v_revised.seq) then
    raise exception 'the decision has a later version' using errcode = 'AR261';
  end if;
  -- A correction cannot turn an action already done or dated into a decision: `done` and a due
  -- date are for an action only (the follow-up would no longer fit the kind).
  if p_kind = 'decision' and (
      exists (select 1 from public.site_decision_status_current s
        where s.item_id = v_revised.item_id and s.status = 'done')
      or exists (select 1 from public.site_decision_due_current d
        where d.item_id = v_revised.item_id and d.due_on is not null)) then
    raise exception 'an action done or with a due date stays an action' using errcode = 'AR261';
  end if;
  insert into public.site_decision_version (project_id, item_id, revises_id, review, kind, text,
    work_package_id, origin, decided_by)
  values (v_revised.project_id, v_revised.item_id, v_revised.id, p_review, p_kind, p_text,
    p_work_package_id, 'human', auth.uid())
  returning id into v_version;
  v_count := public.write_site_decision_citations(v_revised.project_id, v_version, p_citations);
  if p_review = 'validated' and v_count = 0 then
    raise exception 'a validated decision cites at least one passage' using errcode = 'AR261';
  end if;
  return v_version;
end;
$$;

/** A person records a decision directly from minutes: validated, with at least one citation. */
create function public.create_site_decision(
  p_document_id uuid,
  p_kind public.site_decision_kind,
  p_text text,
  p_citations jsonb,
  p_work_package_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_item uuid;
  v_version uuid;
begin
  perform public.require_aal2();
  select d.project_id into v_project from public.document d where d.id = p_document_id;
  perform public.require_site_decision_writer(v_project);
  if not public.can_read_document(p_document_id) then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
  perform public.require_dated_minutes(v_project, p_document_id);
  perform public.require_site_decision_package(v_project, p_work_package_id);
  insert into public.site_decision (project_id, document_id, decided_by)
  values (v_project, p_document_id, auth.uid())
  returning id into v_item;
  insert into public.site_decision_version (project_id, item_id, review, kind, text,
    work_package_id, origin, decided_by)
  values (v_project, v_item, 'validated', p_kind, p_text, p_work_package_id, 'human', auth.uid())
  returning id into v_version;
  if public.write_site_decision_citations(v_project, v_version, p_citations) = 0 then
    raise exception 'a validated decision cites at least one passage' using errcode = 'AR261';
  end if;
  return v_version;
end;
$$;

/** The latest version of a decision the caller may follow up: readable, validated. */
create function public.validated_site_decision_version(p_item_id uuid)
returns public.site_decision_version
language plpgsql stable security definer set search_path = '' as $$
declare
  v public.site_decision_version;
  v_document uuid;
begin
  select * into v from public.site_decision_version x
  where x.item_id = p_item_id order by x.seq desc limit 1;
  perform public.require_site_decision_writer(v.project_id);
  select i.document_id into v_document from public.site_decision i where i.id = p_item_id;
  if not public.can_read_document(v_document) then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
  perform public.require_site_decision_package(v.project_id, v.work_package_id);
  if v.review <> 'validated' then
    raise exception 'only a validated decision takes a status or a due date'
      using errcode = 'AR261';
  end if;
  return v;
end;
$$;

create function public.set_site_decision_status(
  p_item_id uuid, p_status public.site_decision_state, p_reason text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v public.site_decision_version;
  v_id uuid;
begin
  perform public.require_aal2();
  -- Locked before the version is read, so that a status names the version it was recorded on.
  -- The writer's rights first, so that no one locks a decision they may not touch.
  perform public.require_site_decision_writer(
    (select i.project_id from public.site_decision i where i.id = p_item_id));
  perform 1 from public.site_decision i where i.id = p_item_id for update;
  v := public.validated_site_decision_version(p_item_id);
  if p_status = 'done' and v.kind <> 'action' then
    raise exception 'only an action is done; a decision stays in force until cancelled'
      using errcode = 'AR261';
  end if;
  insert into public.site_decision_status (project_id, item_id, version_id, status, reason,
    decided_by)
  values (v.project_id, p_item_id, v.id, p_status, nullif(btrim(p_reason), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.set_site_decision_due(p_item_id uuid, p_due_on date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v public.site_decision_version;
  v_id uuid;
begin
  perform public.require_aal2();
  -- The writer's rights first, so that no one locks a decision they may not touch.
  perform public.require_site_decision_writer(
    (select i.project_id from public.site_decision i where i.id = p_item_id));
  perform 1 from public.site_decision i where i.id = p_item_id for update;
  v := public.validated_site_decision_version(p_item_id);
  if v.kind <> 'action' then
    raise exception 'only an action takes a due date' using errcode = 'AR261';
  end if;
  insert into public.site_decision_due (project_id, item_id, due_on, decided_by)
  values (v.project_id, p_item_id, p_due_on, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.mark_site_decision_examined(
  p_fragment_id uuid, p_model text, p_prompt_version text, p_outcome text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_document uuid;
begin
  perform public.require_aal2();
  select f.project_id, f.document_id into v_project, v_document
  from public.fragment f where f.id = p_fragment_id;
  perform public.require_site_decision_writer(v_project);
  if not public.can_read_document(v_document) then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.site_decision_scan (project_id, document_id, fragment_id, model,
    prompt_version, outcome, decided_by)
  values (v_project, v_document, p_fragment_id, p_model, p_prompt_version, p_outcome, auth.uid())
  on conflict (fragment_id, prompt_version) do nothing;
end;
$$;

revoke execute on function public.require_dated_minutes, public.site_decision_rules,
  public.site_decision_citation_rules, public.site_decision_scan_rules,
  public.readable_site_decisions, public.require_site_decision_writer,
  public.require_site_decision_package, public.write_site_decision_citations,
  public.propose_site_decision, public.decide_site_decision, public.create_site_decision,
  public.validated_site_decision_version, public.set_site_decision_status,
  public.set_site_decision_due, public.mark_site_decision_examined
  from public, anon, authenticated, service_role;
grant execute on function public.readable_site_decisions, public.propose_site_decision,
  public.decide_site_decision, public.create_site_decision, public.set_site_decision_status,
  public.set_site_decision_due, public.mark_site_decision_examined to authenticated;

-- 6. Not validated: feedback and the sampled audit (R5a, R5b) -------------------------------------

insert into public.validation_subject (kind, key, version, enabled) values
  ('feature', 'site_decision_proposal', 1, true);

do $$
declare
  v_def text;
  v_else constant text := E'    else\n      raise exception ';
  v_end constant text :=
    'and k.created_at >= p_period_start and k.created_at < p_period_end;';
begin
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if position('''site_decision_version''' in v_def) = 0 then
    if position(v_else || '''no scope rule' in v_def) = 0 then
      raise exception 'require_scope_of: expected its else branch';
    end if;
    execute replace(v_def, v_else || '''no scope rule', E'    when \'site_decision_version\' then\n'
      || E'      select x.project_id, x.item_id in (select public.readable_site_decisions())\n'
      || E'      into v_project, v_ok\n'
      || E'      from public.site_decision_version x\n'
      || E'      where x.id = p_id;\n'
      || v_else || '''no scope rule');
  end if;

  v_def := pg_get_functiondef('public.send_feedback(public.result_kind, uuid, '
    'public.feedback_category, text)'::regprocedure);
  if position('''site_decision_version''' in v_def) = 0 then
    if position(v_else || '''result not found' in v_def) = 0 then
      raise exception 'send_feedback: expected its else branch';
    end if;
    execute replace(v_def, v_else || '''result not found',
      E'    when \'site_decision_version\' then\n'
      || E'      select x.project_id, \'site_decision_proposal\', '
      || E'public.prompt_number(x.prompt_version)\n'
      || E'      into v_project, v_key, v_version\n'
      || E'      from public.site_decision_version x\n'
      || E'      where x.id = p_subject_id and x.origin = \'llm\';\n'
      || v_else || '''result not found');
  end if;

  -- The model's proposals of site decisions join the population of the sampled audit, each one a
  -- finding (a possible decision), as the interface proposals are.
  v_def := pg_get_functiondef('public.audit_population(uuid, timestamptz, timestamptz)'
    ::regprocedure);
  if position('''site_decision_version''' in v_def) = 0 then
    if (length(v_def) - length(replace(v_def, v_end, ''))) / length(v_end) <> 1 then
      raise exception 'audit_population: expected its last branch once';
    end if;
    execute replace(v_def, v_end, left(v_end, -1) || E'\n  union all\n'
      || E'  select \'site_decision_version\'::public.result_kind, v.id, s.kind, s.key, '
      || E's.version,\n'
      || E'    \'finding\'::public.audit_stratum\n'
      || E'  from public.site_decision_version v\n'
      || E'  join public.validation_subject s on s.kind = \'feature\' '
      || E'and s.key = \'site_decision_proposal\'\n'
      || E'    and s.version = public.prompt_number(v.prompt_version) and s.enabled\n'
      || E'  where v.project_id = p_project_id and v.origin = \'llm\'\n'
      || E'    and v.decided_at >= p_period_start and v.decided_at < p_period_end;');
  end if;
end;
$$;
