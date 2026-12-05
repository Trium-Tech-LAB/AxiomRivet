-- R38 (docs/ROADMAP.md; step 48 of docs/PLAN-v3.md): the interface register.
--
-- An interface item is what two work packages owe each other at one place: its subject, the two
-- work packages, what each side provides, the object or location, and citations into the
-- contract pieces and change orders in force. The model may propose an item from a fragment that
-- names another work package; only a person validates, corrects or rejects it. Every row is
-- inserted, never updated: a correction is a new version with its full set of citations, the
-- latest version is authoritative and the earlier ones stay readable.
--
-- Two axes, never merged: the review of the item's content (`proposed`, `validated`,
-- `rejected`) and the status of the interface recorded by people (`to_agree`, `agreed`, `done`,
-- `disputed`), which names the validated version it was recorded on.
--
-- A citation may say which work package the cited passage puts in charge of the item
-- (`assigns_work_package_id`). A passage assigns a package only when its piece binds that package:
-- the piece is linked to it, or the piece is linked to none (a piece common to the contract, such
-- as a general CCTP, may say "at the charge of package X"). From validated items only, and only
-- from citations of pieces in force today, the register flags:
--   gap      no cited passage assigns the item to a work package;
--   overlap  cited passages assign it to both of its work packages.
-- A flag is a question to settle, never a ruling, and the screen never states that an item has no
-- gap (a missing flag is not a finding).
--
-- Read access: an external account reads nothing of the register (an item cites pieces of other
-- packages, and pieces an external party never reads). An internal account limited to some work
-- packages reads an item when one of the two sides of its latest version is in its scope, and a
-- citation only when it also reads the cited piece; the flags come from a definer function over
-- every citation, so that a hidden citation never changes a flag.
--
-- Error codes: 42501 refusal (role, scope, unknown or unreadable row, one answer for all);
-- AR100 an interface rule (sides, assignment, status on a non-validated item, stale revision).

-- 1. Types and tables ----------------------------------------------------------------------------

create type public.interface_review as enum ('proposed', 'validated', 'rejected');
create type public.interface_state as enum ('to_agree', 'agreed', 'done', 'disputed');
-- Where a due date comes from (decision D5). R40 adds the calibrated sources.
create type public.interface_due_source as enum ('entered');

create table public.interface_item (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  unique (id, project_id)
);
create index interface_item_project_idx on public.interface_item (project_id);

create table public.interface_item_version (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  item_id uuid not null,
  -- The version this one validates, corrects or rejects.
  revises_id uuid,
  review public.interface_review not null,
  subject text not null check (char_length(btrim(subject)) between 1 and 500
    and subject !~ '[[:cntrl:]]'),
  location text check (char_length(btrim(location)) between 1 and 500
    and location !~ '[[:cntrl:]]'),
  side_a_work_package_id uuid not null,
  side_b_work_package_id uuid not null,
  provides_a text check (char_length(btrim(provides_a)) between 1 and 1000),
  provides_b text check (char_length(btrim(provides_b)) between 1 and 1000),
  origin public.assessment_origin not null,
  model text check (char_length(model) between 1 and 200),
  prompt_version text check (prompt_version ~ '^[a-z]+-[0-9]{1,6}$'),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (item_id, project_id) references public.interface_item (id, project_id)
    on delete cascade,
  foreign key (revises_id, project_id) references public.interface_item_version (id, project_id),
  foreign key (side_a_work_package_id, project_id)
    references public.work_package (id, project_id),
  foreign key (side_b_work_package_id, project_id)
    references public.work_package (id, project_id),
  check (side_a_work_package_id <> side_b_work_package_id),
  check ((origin = 'llm') = (model is not null and prompt_version is not null)),
  -- The model proposes, a person decides (invariant 3).
  check (origin = 'human' or review = 'proposed'),
  unique (id, project_id)
);
create index interface_item_version_item_idx on public.interface_item_version (item_id, seq desc);

create table public.interface_citation (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  version_id uuid not null,
  -- Copied from the version and the fragment by the trigger below, for the read policies.
  item_id uuid not null,
  document_id uuid not null,
  fragment_id uuid not null,
  -- Exact substring of the fragment (trigger below), as for every citation (invariant 2).
  passage text not null check (btrim(passage) <> '' and char_length(passage) <= 4000),
  -- The work package the passage puts in charge of the item; null: it only mentions the item.
  assigns_work_package_id uuid,
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (version_id, project_id) references public.interface_item_version (id, project_id)
    on delete cascade,
  foreign key (item_id, project_id) references public.interface_item (id, project_id)
    on delete cascade,
  foreign key (fragment_id, project_id) references public.fragment (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  foreign key (assigns_work_package_id, project_id)
    references public.work_package (id, project_id)
);
create index interface_citation_version_idx on public.interface_citation (version_id);

create table public.interface_due (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  item_id uuid not null,
  -- Null: the date is withdrawn.
  due_on date,
  source public.interface_due_source not null,
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (item_id, project_id) references public.interface_item (id, project_id)
    on delete cascade
);
create index interface_due_item_idx on public.interface_due (item_id, seq desc);

create table public.interface_status (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  item_id uuid not null,
  -- The validated version the status was recorded on: "agreed" on sides that were later
  -- corrected says so.
  version_id uuid not null,
  status public.interface_state not null,
  reason text check (char_length(btrim(reason)) between 1 and 2000),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (item_id, project_id) references public.interface_item (id, project_id)
    on delete cascade,
  foreign key (version_id, project_id) references public.interface_item_version (id, project_id)
    on delete cascade,
  check (status <> 'disputed' or reason is not null)
);
create index interface_status_item_idx on public.interface_status (item_id, seq desc);

-- A remark, a register entry or a change order linked to an item; the latest row of a pair wins.
create table public.interface_link (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  item_id uuid not null,
  comment_id uuid,
  entry_id uuid,
  change_order_id uuid,
  linked boolean not null,
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (item_id, project_id) references public.interface_item (id, project_id)
    on delete cascade,
  foreign key (comment_id, project_id) references public.comment (id, project_id)
    on delete cascade,
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (change_order_id, project_id)
    references public.change_order (document_id, project_id) on delete cascade,
  check (num_nonnulls(comment_id, entry_id, change_order_id) = 1)
);
create index interface_link_item_idx on public.interface_link (item_id, seq desc);

-- Fragments the model has examined for a prompt version, so that a run does not ask twice.
create table public.interface_scan (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  document_id uuid not null,
  fragment_id uuid not null,
  model text not null check (char_length(model) between 1 and 200),
  prompt_version text not null check (prompt_version ~ '^[a-z]+-[0-9]{1,6}$'),
  outcome text not null check (outcome in ('no_item', 'proposed', 'refused', 'model_error')),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  unique (fragment_id, prompt_version)
);

-- 2. Every table: a signed-in person's insert-only rows, audited, second factor -------------------

do $$
declare
  t text;
begin
  foreach t in array array['interface_item', 'interface_item_version', 'interface_citation',
    'interface_due', 'interface_status', 'interface_link', 'interface_scan']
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
    execute format('revoke all on public.%1$s from anon, authenticated', t);
    execute format('grant select on public.%1$s to authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%1$s from service_role', t);
  end loop;
end;
$$;

-- 3. Citation rules ------------------------------------------------------------------------------

/**
 * A citation: its item and document are those of its version and fragment; its passage is an
 * exact substring of the fragment; it assigns, if anything, one of the two sides of its version,
 * and only a package its piece binds (linked to it, or common to the contract).
 */
create function public.interface_citation_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_version public.interface_item_version;
  v_fragment public.fragment;
begin
  select * into v_version from public.interface_item_version v
  where v.id = new.version_id and v.project_id = new.project_id;
  select * into v_fragment from public.fragment f
  where f.id = new.fragment_id and f.project_id = new.project_id;
  if v_version.id is null or v_fragment.id is null then
    raise exception 'citation of an unknown version or fragment' using errcode = 'AR100';
  end if;
  new.item_id := v_version.item_id;
  new.document_id := v_fragment.document_id;
  if strpos(v_fragment.text, new.passage) = 0 then
    raise exception 'interface citation is not an exact substring of its fragment'
      using errcode = 'check_violation';
  end if;
  if new.assigns_work_package_id is not null then
    if new.assigns_work_package_id not in (v_version.side_a_work_package_id,
        v_version.side_b_work_package_id) then
      raise exception 'a citation assigns one of the two sides of its item' using errcode = 'AR100';
    end if;
    if exists (select 1 from public.document_work_package l
        where l.document_id = v_fragment.document_id)
      and not exists (select 1 from public.document_work_package l
        where l.document_id = v_fragment.document_id
          and l.work_package_id = new.assigns_work_package_id) then
      raise exception 'a piece assigns only a work package it binds' using errcode = 'AR100';
    end if;
  end if;
  return new;
end;
$$;
create trigger interface_citation_rules before insert on public.interface_citation
for each row execute function public.interface_citation_rules();
-- A citation cites the contract or a change order in force (R35).
create trigger interface_citation_contract_source before insert on public.interface_citation
for each row execute function public.contract_source_only('fragment_id');

-- 4. Who reads what ------------------------------------------------------------------------------

/**
 * The items the caller reads: every item of a project it reads in full; in a project where it is
 * limited, an item one of whose sides (latest version) is in its scope. An external account reads
 * none.
 */
create function public.readable_interface_items() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select i.id from public.interface_item i
  where i.project_id in (select public.full_projects())
  union all
  select i.id from public.interface_item i
  join lateral (
    select v.side_a_work_package_id as a, v.side_b_work_package_id as b
    from public.interface_item_version v where v.item_id = i.id order by v.seq desc limit 1
  ) v on true
  where i.project_id in (select public.limited_projects())
    and (v.a = any (public.my_work_packages(i.project_id))
      or v.b = any (public.my_work_packages(i.project_id)));
$$;

create policy interface_item_select on public.interface_item for select to authenticated
  using (id in (select public.readable_interface_items()));
-- An earlier version is read only by an account that reads one of its own sides.
create policy interface_item_version_select on public.interface_item_version for select
  to authenticated using (item_id in (select public.readable_interface_items())
    and (project_id in (select public.full_projects())
      or side_a_work_package_id = any (public.my_work_packages(project_id))
      or side_b_work_package_id = any (public.my_work_packages(project_id))));
create policy interface_citation_select on public.interface_citation for select to authenticated
  using (item_id in (select public.readable_interface_items())
    and (project_id in (select public.full_projects())
      or document_id in (select public.readable_documents())));
create policy interface_due_select on public.interface_due for select to authenticated
  using (item_id in (select public.readable_interface_items()));
create policy interface_status_select on public.interface_status for select to authenticated
  using (item_id in (select public.readable_interface_items()));
-- The linked row must itself be readable (its own policies apply in the subqueries).
create policy interface_link_select on public.interface_link for select to authenticated
  using (item_id in (select public.readable_interface_items())
    and (comment_id is null or exists (select 1 from public.comment c where c.id = comment_id))
    and (entry_id is null
      or exists (select 1 from public.register_entry e where e.id = entry_id))
    and (change_order_id is null
      or exists (select 1 from public.document d where d.id = change_order_id)));
create policy interface_scan_select on public.interface_scan for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())));

-- Latest rows, read under the policies above.
create view public.interface_item_current with (security_invoker = true) as
select distinct on (v.item_id) v.*
from public.interface_item_version v
order by v.item_id, v.seq desc;

create view public.interface_due_current with (security_invoker = true) as
select distinct on (d.item_id) d.*
from public.interface_due d
order by d.item_id, d.seq desc;

create view public.interface_status_current with (security_invoker = true) as
select distinct on (s.item_id) s.*
from public.interface_status s
order by s.item_id, s.seq desc;

create view public.interface_link_current with (security_invoker = true) as
select distinct on (l.item_id, l.comment_id, l.entry_id, l.change_order_id) l.*
from public.interface_link l
order by l.item_id, l.comment_id, l.entry_id, l.change_order_id, l.seq desc;

revoke all on public.interface_item_current, public.interface_due_current,
  public.interface_status_current, public.interface_link_current from anon, authenticated;
grant select on public.interface_item_current, public.interface_due_current,
  public.interface_status_current, public.interface_link_current to authenticated;

-- 5. Flags ---------------------------------------------------------------------------------------

/**
 * Gap and overlap of the validated items of a project the caller reads, computed over every
 * citation of their latest version whose piece is in force today, whether or not the caller reads
 * that piece: a hidden citation never changes a flag. A citation is returned with its passage only
 * when the caller reads its piece; the others are counted in `hidden`.
 */
create function public.interface_flags(p_project_id uuid)
returns table (
  item_id uuid, flag text, assigned uuid[], uncited_sides text[], citations jsonb, hidden integer,
  stale integer
)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  with items as (
    select v.* from (
      select distinct on (x.item_id) x.* from public.interface_item_version x
      where x.project_id = p_project_id
      order by x.item_id, x.seq desc
    ) v
    where v.review = 'validated'
      and v.item_id in (select public.readable_interface_items())
  ),
  in_force as (
    select b.document_id from public.baseline_in_force(p_project_id) b
  ),
  all_cited as (
    select i.item_id, i.side_a_work_package_id as a, i.side_b_work_package_id as b, c.id,
      c.document_id, c.fragment_id, c.passage, c.assigns_work_package_id as assigns,
      public.can_read_document(c.document_id) as readable,
      c.document_id in (select document_id from in_force) as in_force,
      coalesce(array(select l.work_package_id from public.document_work_package l
        where l.document_id = c.document_id), '{}') as packages
    from items i
    join public.interface_citation c on c.version_id = i.id
  ),
  cited as (
    select * from all_cited where in_force
  ),
  per_item as (
    select i.item_id,
      coalesce(array(select distinct c.assigns from cited c
        where c.item_id = i.item_id and c.assigns is not null), '{}') as assigned,
      array_remove(array[
        case when not exists (select 1 from cited c where c.item_id = i.item_id
          and i.side_a_work_package_id = any (c.packages)) then 'a' end,
        case when not exists (select 1 from cited c where c.item_id = i.item_id
          and i.side_b_work_package_id = any (c.packages)) then 'b' end
      ], null) as uncited_sides,
      coalesce((select jsonb_agg(jsonb_build_object(
          'id', c.id, 'documentId', c.document_id, 'fragmentId', c.fragment_id,
          'passage', c.passage, 'assigns', c.assigns,
          'side', case when c.a = any (c.packages) then 'a'
            when c.b = any (c.packages) then 'b'
            when cardinality(c.packages) = 0 then 'common' else 'other' end)
          order by c.id)
        from cited c where c.item_id = i.item_id and c.readable), '[]'::jsonb) as citations,
      (select count(*)::integer from cited c where c.item_id = i.item_id and not c.readable)
        as hidden,
      (select count(*)::integer from all_cited c where c.item_id = i.item_id and not c.in_force)
        as stale,
      exists (select 1 from cited c where c.item_id = i.item_id) as any_in_force
    from items i
  )
  -- An item whose every cited piece left the baseline says nothing on who holds the work: it is
  -- flagged 'stale' (cite again), never 'gap'.
  select p.item_id,
    case when not p.any_in_force then 'stale'
      when cardinality(p.assigned) = 0 then 'gap' else 'overlap' end,
    p.assigned, p.uncited_sides, p.citations, p.hidden, p.stale
  from per_item p
  where not p.any_in_force or cardinality(p.assigned) <> 1
  order by p.item_id;
$$;

-- 6. Writes --------------------------------------------------------------------------------------

/** The common checks of a write on a project: second factor, internal account, a writing role. */
create function public.require_interface_writer(p_project_id uuid) returns void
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

/**
 * Writes the citations of a version. Each cited piece must be read by the caller (checked before
 * the passage, with the same answer as an unknown fragment, so that a passage test is never an
 * oracle on a piece the caller does not read).
 */
create function public.write_interface_citations(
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
    select f.document_id into v_document from public.fragment f
    where f.id = v_fragment and f.project_id = p_project_id;
    if v_document is null or not public.can_read_document(v_document) then
      raise exception 'not found' using errcode = 'insufficient_privilege';
    end if;
    -- item_id and document_id are set again by interface_citation_rules from the version and
    -- the fragment.
    insert into public.interface_citation (project_id, version_id, item_id, document_id,
      fragment_id, passage, assigns_work_package_id, decided_by)
    values (p_project_id, p_version_id, (select v.item_id from public.interface_item_version v
        where v.id = p_version_id), v_document, v_fragment,
      v_citation ->> 'passage', nullif(v_citation ->> 'assigns', '')::uuid, auth.uid());
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

/** Both sides are work packages of the project within the caller's scope. */
create function public.require_interface_sides(p_project_id uuid, p_a uuid, p_b uuid)
returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.work_package w where w.id = p_a and w.project_id = p_project_id)
    or not exists (select 1 from public.work_package w
      where w.id = p_b and w.project_id = p_project_id)
    or not public.in_scope(p_project_id, p_a) or not public.in_scope(p_project_id, p_b) then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
  if p_a = p_b then
    raise exception 'an interface joins two different work packages' using errcode = 'AR100';
  end if;
end;
$$;

/**
 * A model's proposal from one fragment: a new item, its first version (`proposed`) and the one
 * citation into that fragment. Side A is a package the fragment's piece is linked to (any package
 * when the piece is common). The model never validates: that is decide_interface_item's.
 */
create function public.propose_interface_item(
  p_fragment_id uuid,
  p_subject text,
  p_side_a uuid,
  p_side_b uuid,
  p_passage text,
  p_model text,
  p_prompt_version text,
  p_location text default null,
  p_provides_a text default null,
  p_provides_b text default null,
  p_assigns uuid default null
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
  perform public.require_interface_writer(v_project);
  if not public.can_read_document(v_document) then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
  perform public.require_interface_sides(v_project, p_side_a, p_side_b);
  if exists (select 1 from public.document_work_package l where l.document_id = v_document)
    and not exists (select 1 from public.document_work_package l
      where l.document_id = v_document and l.work_package_id = p_side_a) then
    raise exception 'side A is a work package of the cited piece' using errcode = 'AR100';
  end if;
  insert into public.interface_item (project_id, decided_by) values (v_project, auth.uid())
  returning id into v_item;
  insert into public.interface_item_version (project_id, item_id, review, subject, location,
    side_a_work_package_id, side_b_work_package_id, provides_a, provides_b, origin, model,
    prompt_version, decided_by)
  values (v_project, v_item, 'proposed', p_subject, p_location, p_side_a, p_side_b, p_provides_a,
    p_provides_b, 'llm', p_model, p_prompt_version, auth.uid())
  returning id into v_version;
  insert into public.interface_citation (project_id, version_id, item_id, document_id,
    fragment_id, passage, assigns_work_package_id, decided_by)
  values (v_project, v_version, v_item, v_document, p_fragment_id, p_passage, p_assigns,
    auth.uid());
  return v_version;
end;
$$;

/**
 * A person's decision on the latest version of an item: validate it (possibly corrected) or
 * reject it. The new version carries its full set of citations. The caller must have both sides,
 * old and new, in its scope and read every piece the revised version cites, so that a correction
 * never drops a citation it could not see.
 */
create function public.decide_interface_item(
  p_revises_id uuid,
  p_review public.interface_review,
  p_subject text,
  p_side_a uuid,
  p_side_b uuid,
  p_citations jsonb,
  p_location text default null,
  p_provides_a text default null,
  p_provides_b text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_revised public.interface_item_version;
  v_version uuid;
  v_count integer;
begin
  perform public.require_aal2();
  select * into v_revised from public.interface_item_version v where v.id = p_revises_id;
  perform public.require_interface_writer(v_revised.project_id);
  -- Serialises decisions on one item so that "latest" stays well defined.
  perform 1 from public.interface_item i where i.id = v_revised.item_id for update;
  perform public.require_interface_sides(v_revised.project_id,
    v_revised.side_a_work_package_id, v_revised.side_b_work_package_id);
  perform public.require_interface_sides(v_revised.project_id, p_side_a, p_side_b);
  if exists (select 1 from public.interface_citation c
      where c.version_id = v_revised.id and not public.can_read_document(c.document_id)) then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
  if p_review is null or p_review = 'proposed' then
    raise exception 'a decision validates or rejects' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.interface_item_version v
      where v.item_id = v_revised.item_id and v.seq > v_revised.seq) then
    raise exception 'the item has a later version' using errcode = 'AR100';
  end if;
  insert into public.interface_item_version (project_id, item_id, revises_id, review, subject,
    location, side_a_work_package_id, side_b_work_package_id, provides_a, provides_b, origin,
    decided_by)
  values (v_revised.project_id, v_revised.item_id, v_revised.id, p_review, p_subject,
    p_location, p_side_a, p_side_b, p_provides_a, p_provides_b, 'human', auth.uid())
  returning id into v_version;
  v_count := public.write_interface_citations(v_revised.project_id, v_version, p_citations);
  if p_review = 'validated' and v_count = 0 then
    raise exception 'a validated item cites at least one passage' using errcode = 'AR100';
  end if;
  return v_version;
end;
$$;

/** A person records an item directly: validated, with at least one citation. */
create function public.create_interface_item(
  p_project_id uuid,
  p_subject text,
  p_side_a uuid,
  p_side_b uuid,
  p_citations jsonb,
  p_location text default null,
  p_provides_a text default null,
  p_provides_b text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_item uuid;
  v_version uuid;
begin
  perform public.require_aal2();
  perform public.require_interface_writer(p_project_id);
  perform public.require_interface_sides(p_project_id, p_side_a, p_side_b);
  insert into public.interface_item (project_id, decided_by) values (p_project_id, auth.uid())
  returning id into v_item;
  insert into public.interface_item_version (project_id, item_id, review, subject, location,
    side_a_work_package_id, side_b_work_package_id, provides_a, provides_b, origin, decided_by)
  values (p_project_id, v_item, 'validated', p_subject, p_location, p_side_a, p_side_b,
    p_provides_a, p_provides_b, 'human', auth.uid())
  returning id into v_version;
  if public.write_interface_citations(p_project_id, v_version, p_citations) = 0 then
    raise exception 'a validated item cites at least one passage' using errcode = 'AR100';
  end if;
  return v_version;
end;
$$;

/** The latest version of an item the caller may act on: one side in its scope, validated. */
create function public.validated_interface_version(p_item_id uuid) returns public.interface_item_version
language plpgsql stable security definer set search_path = '' as $$
declare
  v public.interface_item_version;
begin
  select * into v from public.interface_item_version x
  where x.item_id = p_item_id order by x.seq desc limit 1;
  perform public.require_interface_writer(v.project_id);
  if not (public.in_scope(v.project_id, v.side_a_work_package_id)
      or public.in_scope(v.project_id, v.side_b_work_package_id)) then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
  if v.review <> 'validated' then
    raise exception 'only a validated item takes a status, a due date or a link'
      using errcode = 'AR100';
  end if;
  return v;
end;
$$;

create function public.set_interface_status(
  p_item_id uuid, p_status public.interface_state, p_reason text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v public.interface_item_version;
  v_id uuid;
begin
  perform public.require_aal2();
  -- Locked before the version is read, so that a status names the version it was recorded on.
  perform 1 from public.interface_item i where i.id = p_item_id for update;
  v := public.validated_interface_version(p_item_id);
  insert into public.interface_status (project_id, item_id, version_id, status, reason, decided_by)
  values (v.project_id, p_item_id, v.id, p_status, nullif(btrim(p_reason), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.set_interface_due(p_item_id uuid, p_due_on date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v public.interface_item_version;
  v_id uuid;
begin
  perform public.require_aal2();
  v := public.validated_interface_version(p_item_id);
  insert into public.interface_due (project_id, item_id, due_on, source, decided_by)
  values (v.project_id, p_item_id, p_due_on, 'entered', auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** Links (or unlinks) a remark, a register entry or a change order the caller reads. */
create function public.link_interface_item(
  p_item_id uuid, p_target_kind text, p_target_id uuid, p_linked boolean default true
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v public.interface_item_version;
  v_id uuid;
begin
  perform public.require_aal2();
  v := public.validated_interface_version(p_item_id);
  case p_target_kind
    when 'comment' then
      perform public.require_scope_of('comment', p_target_id);
    when 'register_entry' then
      perform public.require_scope_of('register_entry', p_target_id);
    when 'change_order' then
      if not exists (select 1 from public.change_order c
          where c.document_id = p_target_id and c.project_id = v.project_id)
        or not public.can_read_document(p_target_id) then
        raise exception 'not found' using errcode = 'insufficient_privilege';
      end if;
    else
      raise exception 'unknown link kind' using errcode = 'invalid_parameter_value';
  end case;
  insert into public.interface_link (project_id, item_id, comment_id, entry_id, change_order_id,
    linked, decided_by)
  values (v.project_id, p_item_id,
    case when p_target_kind = 'comment' then p_target_id end,
    case when p_target_kind = 'register_entry' then p_target_id end,
    case when p_target_kind = 'change_order' then p_target_id end,
    coalesce(p_linked, true), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.mark_interface_examined(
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
  perform public.require_interface_writer(v_project);
  if not public.can_read_document(v_document) then
    raise exception 'not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.interface_scan (project_id, document_id, fragment_id, model, prompt_version,
    outcome, decided_by)
  values (v_project, v_document, p_fragment_id, p_model, p_prompt_version, p_outcome, auth.uid())
  on conflict (fragment_id, prompt_version) do nothing;
end;
$$;

revoke execute on function public.interface_citation_rules, public.readable_interface_items,
  public.interface_flags, public.require_interface_writer, public.write_interface_citations,
  public.require_interface_sides, public.propose_interface_item, public.decide_interface_item,
  public.create_interface_item, public.validated_interface_version, public.set_interface_status,
  public.set_interface_due, public.link_interface_item, public.mark_interface_examined
  from public, anon;
grant execute on function public.readable_interface_items, public.interface_flags,
  public.propose_interface_item, public.decide_interface_item, public.create_interface_item,
  public.set_interface_status, public.set_interface_due, public.link_interface_item,
  public.mark_interface_examined to authenticated;

-- 7. Not validated: feedback and the sampled audit (R5a, R5b) -------------------------------------

insert into public.validation_subject (kind, key, version, enabled) values
  ('feature', 'interface_proposal', 1, true);

do $$
declare
  v_def text;
  v_else constant text := E'    else\n      raise exception ';
begin
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if position('''interface_item_version''' in v_def) = 0 then
    if position(v_else || '''no scope rule' in v_def) = 0 then
      raise exception 'require_scope_of: expected its else branch';
    end if;
    execute replace(v_def, v_else || '''no scope rule', E'    when \'interface_item_version\' then\n'
      || E'      select x.project_id, x.item_id in (select public.readable_interface_items())\n'
      || E'      into v_project, v_ok\n'
      || E'      from public.interface_item_version x\n'
      || E'      where x.id = p_id;\n'
      || v_else || '''no scope rule');
  end if;

  v_def := pg_get_functiondef('public.send_feedback(public.result_kind, uuid, '
    'public.feedback_category, text)'::regprocedure);
  if position('''interface_item_version''' in v_def) = 0 then
    if position(v_else || '''result not found' in v_def) = 0 then
      raise exception 'send_feedback: expected its else branch';
    end if;
    execute replace(v_def, v_else || '''result not found',
      E'    when \'interface_item_version\' then\n'
      || E'      select x.project_id, \'interface_proposal\', '
      || E'public.prompt_number(x.prompt_version)\n'
      || E'      into v_project, v_key, v_version\n'
      || E'      from public.interface_item_version x\n'
      || E'      where x.id = p_subject_id and x.origin = \'llm\';\n'
      || v_else || '''result not found');
  end if;
end;
$$;

-- Same body as 20261215100100, plus the model's interface proposals: each one is a finding (a
-- possible interface), as requirement proposals are.
create or replace function public.audit_population(
  p_project_id uuid, p_period_start timestamptz, p_period_end timestamptz
) returns table (
  result_kind public.result_kind, result_id uuid, subject_kind public.subject_kind,
  subject_key text, subject_version integer, stratum public.audit_stratum
)
language sql stable security definer set search_path = '' as $$
  select 'check_result'::public.result_kind, r.id, s.kind, s.key, s.version,
    case public.displayed_check_state(r.state::text, r.rule, r.rule_version)
      when 'violated' then 'finding' when 'possible_gap' then 'finding'
      when 'satisfied' then 'no_gap' when 'not_shown_fire_safety' then 'no_gap'
      else 'other'
    end::public.audit_stratum
  from public.check_result r
  join public.validation_subject s on s.rule = r.rule and s.version = r.rule_version and s.enabled
  where r.project_id = p_project_id
    and r.created_at >= p_period_start and r.created_at < p_period_end
  union all
  select 'assessment'::public.result_kind, a.id, s.kind, s.key, s.version,
    case a.contract_status
      when 'in_scope' then 'no_gap' when 'undetermined' then 'other' else 'finding'
    end::public.audit_stratum
  from public.assessment a
  join public.validation_subject s on s.kind = 'feature' and s.key = 'assessment'
    and s.version = public.prompt_number(a.prompt_version) and s.enabled
  where a.project_id = p_project_id and a.origin = 'llm'
    and a.created_at >= p_period_start and a.created_at < p_period_end
  union all
  select 'requirement_version'::public.result_kind, v.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.requirement_version v
  join public.validation_subject s on s.kind = 'feature' and s.key = 'requirement_proposal'
    and s.version = public.prompt_number(v.prompt_version) and s.enabled
  where v.project_id = p_project_id and v.origin = 'llm'
    and v.created_at >= p_period_start and v.created_at < p_period_end
  union all
  select 'intake_file'::public.result_kind, i.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.intake_file i
  join public.validation_subject s on s.kind = 'feature' and s.key = 'piece_classification'
    and s.version = public.prompt_number(i.prompt_version) and s.enabled
  where i.project_id = p_project_id and i.origin = 'model'
    and i.created_at >= p_period_start and i.created_at < p_period_end
  union all
  select 'datasheet_row'::public.result_kind, x.id, s.kind, s.key, s.version,
    case when x.flag = 'within' then 'no_gap' when x.flag = 'to_compare' then 'other'
      else 'finding' end::public.audit_stratum
  from public.datasheet_row x
  join public.datasheet_comparison c on c.id = x.comparison_id
  join public.validation_subject s on s.kind = 'feature' and s.key = 'datasheet_comparison'
    and s.version = public.prompt_number(c.prompt_version) and s.enabled
  where x.project_id = p_project_id
    and c.created_at >= p_period_start and c.created_at < p_period_end
  union all
  select 'interface_item_version'::public.result_kind, v.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.interface_item_version v
  join public.validation_subject s on s.kind = 'feature' and s.key = 'interface_proposal'
    and s.version = public.prompt_number(v.prompt_version) and s.enabled
  where v.project_id = p_project_id and v.origin = 'llm'
    and v.decided_at >= p_period_start and v.decided_at < p_period_end;
$$;
