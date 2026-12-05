-- R35 (step 45 of docs/PLAN-v3.md): change orders and the baseline in force at a date.
--
-- A change order is a piece of kind `change_order` (phase `change_order`), with a number and a
-- status that people record as inserted rows: draft, submitted, accepted (with an effective date),
-- refused, withdrawn. No amount (decision D3). The baseline in force at X, as recorded at T, is
-- the contract baseline plus the change orders whose latest status recorded by T is `accepted`
-- with an effective date on or before X (decision D1).
--
-- A requirement version citing a fragment of a change order is amended by it: its cause is
-- `change_order`, derived from the fragment, never given by the caller. It applies only while
-- its change order is in force; a validated one is recorded only on an accepted change order.
-- Validating it, or a later status of its change order (a withdrawal, a corrected effective
-- date), turns the checks that used another value `to_revalidate` with cause `change_order`.
-- Nothing already recorded is rewritten.

-- A change order's piece carries its number as label, shown wherever it is cited.
do $$
declare
  v_name text;
begin
  select conname into strict v_name from pg_constraint
  where conrelid = 'public.document'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) like '%piece_kind = ''other''::%piece_kind_label IS NOT NULL%';
  execute format('alter table public.document drop constraint %I', v_name);
end;
$$;
-- `other` needs its label; only `other` and `change_order` carry one. A change-order piece
-- without a label can exist only from before R35 (nothing imported one, nothing forbade it):
-- register_change_order refuses it, so it never becomes a change order.
alter table public.document add constraint document_piece_kind_label_of_kind
  check ((piece_kind <> 'other' or piece_kind_label is not null)
    and (piece_kind_label is null or piece_kind in ('other', 'change_order')));

create type public.change_order_status as enum (
  'draft', 'submitted', 'accepted', 'refused', 'withdrawn'
);
create type public.requirement_cause as enum ('reading', 'change_order');

-- 1. The change order, one per change-order document ----------------------------------------------

create table public.change_order (
  document_id uuid primary key,
  project_id uuid not null references public.project (id) on delete cascade,
  phase public.fragment_phase not null default 'change_order' check (phase = 'change_order'),
  number text not null check (char_length(btrim(number)) between 1 and 100),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id, phase)
    references public.document (id, project_id, phase) on delete cascade,
  unique (project_id, number),
  unique (document_id, project_id)
);

create table public.change_order_status_entry (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  status public.change_order_status not null,
  -- Valid time X: from when an accepted change order binds. Only `accepted` carries one.
  effective_on date,
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  -- Transaction time T and its author, set by the trigger below, never by the caller.
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  recorded_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.change_order (document_id, project_id)
    on delete cascade,
  check ((status = 'accepted') = (effective_on is not null))
);
create index change_order_status_entry_document_idx
  on public.change_order_status_entry (document_id, seq desc);

create function public.change_order_status_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- The wall clock at insert, after the project lock taken by the recording function: rows
  -- committed in seq order carry increasing times, so a read as of T sees a consistent prefix.
  new.recorded_at := clock_timestamp();
  new.author_id := auth.uid();
  return new;
end;
$$;
create trigger change_order_status_stamp before insert on public.change_order_status_entry
for each row execute function public.change_order_status_stamp();
revoke execute on function public.change_order_status_stamp from public, anon, authenticated;

-- A remark flagged possibly outside the contract, linked by a person to the change order it led
-- to; a later row with linked = false unlinks it. The latest row per pair is current.
create table public.change_order_remark (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  comment_id uuid not null,
  document_id uuid not null,
  linked boolean not null,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (comment_id, project_id) references public.comment (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.change_order (document_id, project_id)
    on delete cascade
);
create index change_order_remark_pair_idx
  on public.change_order_remark (comment_id, document_id, seq desc);

do $$
declare
  v_table text;
begin
  foreach v_table in array array['change_order', 'change_order_status_entry',
    'change_order_remark']
  loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$I '
      'for each row execute function public.refuse_update()', v_table);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$I '
      'for each row execute function public.refuse_delete()', v_table);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$I '
      'for each statement execute function public.refuse_truncate()', v_table);
    execute format('create trigger audit after insert on public.%I '
      'for each row execute function public.audit_row()', v_table);
    execute format('alter table public.%I enable row level security', v_table);
    execute format('create policy second_factor on public.%I as restrictive for all '
      'to authenticated using ((select public.require_aal2())) '
      'with check ((select public.require_aal2()))', v_table);
    execute format('revoke all on public.%I from anon, authenticated', v_table);
    execute format('grant select on public.%I to authenticated', v_table);
    execute format('revoke insert, update, delete, truncate on public.%I from service_role',
      v_table);
  end loop;
end;
$$;
revoke all on sequence public.change_order_status_entry_seq_seq from anon, authenticated;
revoke all on sequence public.change_order_remark_seq_seq from anon, authenticated;

-- Our accounts, within the documents they read; an external party reads none of it (it reads a
-- change order only as a piece shared with it, without its statuses).
create policy change_order_select on public.change_order for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())));
create policy change_order_status_entry_select on public.change_order_status_entry for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())));
create policy change_order_remark_select on public.change_order_remark for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())
      and comment_id in (select c.id from public.comment c)));

-- 2. Reading at a date ----------------------------------------------------------------------------

/**
 * The latest status of a change order recorded by T (seq orders the rows of one document).
 * Security invoker, like the two functions below: a person reads only the statuses of the change
 * orders they read; called from a security definer function, it reads them all.
 */
create function public.change_order_status_at(p_document_id uuid, p_recorded_at timestamptz)
returns public.change_order_status_entry
language sql stable security invoker set search_path = '' as $$
  select s.* from public.change_order_status_entry s
  where s.document_id = p_document_id and s.recorded_at <= p_recorded_at
  order by s.seq desc limit 1;
$$;

/** In force at X as recorded at T: accepted by T, effective on or before X. */
create function public.change_order_in_force(
  p_document_id uuid, p_effective_on date, p_recorded_at timestamptz
) returns boolean
language sql stable security invoker set search_path = '' as $$
  select coalesce(s.status = 'accepted' and s.effective_on <= p_effective_on, false)
  from (select (public.change_order_status_at(p_document_id, p_recorded_at)).*) s;
$$;
revoke execute on function public.change_order_status_at, public.change_order_in_force
  from public, anon;
grant execute on function public.change_order_status_at, public.change_order_in_force
  to authenticated;

/**
 * The pieces in the baseline at effective date X, as recorded at T: per contract document the
 * latest baseline row recorded by T, kept if it is in the baseline from X or earlier; and per
 * change order its latest status recorded by T, kept if accepted with an effective date on or
 * before X. Same signature as R6; `entry_id` is the baseline row, or the status row of a change
 * order.
 */
create or replace function public.baseline_in_force(
  p_project_id uuid,
  p_effective_on date default (now() at time zone 'utc')::date,
  p_recorded_at timestamptz default now()
) returns table (
  document_id uuid, piece_kind public.piece_kind, effective_on date, entry_id uuid
)
language sql stable security invoker set search_path = '' as $$
  select x.document_id, x.piece_kind, x.effective_on, x.entry_id from (
    select d.id as document_id, d.piece_kind, e.effective_on, e.id as entry_id, d.imported_at
    from public.document d
    join lateral (
      select b.id, b.in_baseline, b.effective_on from public.baseline_entry b
      where b.document_id = d.id and b.recorded_at <= p_recorded_at
      order by b.seq desc limit 1
    ) e on true
    where d.project_id = p_project_id and e.in_baseline and e.effective_on <= p_effective_on
    union all
    select d.id, d.piece_kind, s.effective_on, s.id, d.imported_at
    from public.change_order c
    join public.document d on d.id = c.document_id
    join lateral (
      select t.id, t.status, t.effective_on from public.change_order_status_entry t
      where t.document_id = c.document_id and t.recorded_at <= p_recorded_at
      order by t.seq desc limit 1
    ) s on true
    where c.project_id = p_project_id and s.status = 'accepted'
      and s.effective_on <= p_effective_on
  ) x
  order by x.effective_on, x.imported_at;
$$;

-- 3. Import and statuses --------------------------------------------------------------------------

/**
 * Imports a change order: the document (phase change_order), its fragments and its number, linked
 * to its work packages. No status: a person records the first one. Security invoker, like
 * import_specification: the insert policies decide who imports, the link function checks roles.
 */
create function public.import_change_order(
  p_project_id uuid,
  p_file_name text,
  p_sha256 text,
  p_storage_path text,
  p_fragments jsonb,
  p_number text,
  p_work_package_ids uuid[] default '{}',
  p_language public.document_language default 'french'
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_document_id uuid;
  v_work_package_id uuid;
begin
  -- register_change_order checks the role; a refusal there rolls the whole import back.
  -- The number is also the piece's label, so every citation of the change order shows it.
  insert into public.document (project_id, type, file_name, sha256, storage_path, piece_kind,
    piece_kind_label, phase, language)
  values (p_project_id, 'specification', p_file_name, p_sha256, p_storage_path, 'change_order',
    btrim(p_number), 'change_order', coalesce(p_language, 'french'))
  returning id into v_document_id;
  insert into public.fragment (project_id, document_id, ordinal, section_path, article, page, text,
    phase, sheet, row_number, cell)
  select p_project_id, v_document_id, f.ordinal, coalesce(f.section_path, '{}'), f.article,
    f.page, f.text, 'change_order', f.sheet, f.row_number, f.cell
  from jsonb_to_recordset(p_fragments) as f(ordinal integer, section_path text[], article text,
    page integer, text text, sheet text, row_number integer, cell text);
  perform public.register_change_order(v_document_id, p_number);
  foreach v_work_package_id in array coalesce(p_work_package_ids, '{}') loop
    perform public.link_document_work_package(v_document_id, v_work_package_id);
  end loop;
  return v_document_id;
end;
$$;

/** The number of a change-order document; the roles that decide the baseline. */
create function public.register_change_order(p_document_id uuid, p_number text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_label text;
begin
  perform public.require_aal2();
  select d.project_id, d.piece_kind_label into v_project_id, v_label from public.document d
  where d.id = p_document_id and d.phase = 'change_order';
  if v_project_id is null or v_label is distinct from btrim(p_number) then
    raise exception 'only a change-order document gets a number, its own'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.require_scope_of('document', p_document_id);
  perform public.require_role(v_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  if public.access_level(v_project_id) is distinct from 'full' then
    raise exception 'a change order is registered by an account of every work package'
      using errcode = 'insufficient_privilege';
  end if;
  insert into public.change_order (document_id, project_id, number)
  values (p_document_id, v_project_id, btrim(p_number));
exception
  when unique_violation then
    raise exception 'change order number % is already used in this project', btrim(p_number)
      using errcode = 'AR045';
end;
$$;

/**
 * Records a status of a change order, with its reason, and for `accepted` its effective date.
 * Transitions: none -> draft or submitted; draft -> submitted or withdrawn; submitted ->
 * accepted, refused or withdrawn; accepted -> accepted (a corrected effective date) or withdrawn;
 * refused and withdrawn are final. A person of ours who reads every work package, with the role
 * that decides the baseline; never the model.
 */
create function public.record_change_order_status(
  p_document_id uuid,
  p_status public.change_order_status,
  p_reason text,
  p_effective_on date default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_previous public.change_order_status;
  v_id uuid;
begin
  perform public.require_aal2();
  select c.project_id into v_project_id from public.change_order c
  where c.document_id = p_document_id;
  if v_project_id is null then
    raise exception 'change order % not found', p_document_id
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_scope_of('document', p_document_id);
  perform public.require_role(v_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  if public.access_level(v_project_id) is distinct from 'full' then
    raise exception 'a change order is decided by an account of every work package'
      using errcode = 'insufficient_privilege';
  end if;
  perform public.lock_project_access(v_project_id);
  -- Serialises the statuses of one change order.
  perform 1 from public.change_order c where c.document_id = p_document_id for update;
  select s.status into v_previous from public.change_order_status_entry s
  where s.document_id = p_document_id order by s.seq desc limit 1;
  -- Written as a case so that a missing previous status never yields null (null would pass).
  if p_status is null or not (case coalesce(v_previous::text, 'none')
    when 'none' then p_status in ('draft', 'submitted')
    when 'draft' then p_status in ('submitted', 'withdrawn')
    when 'submitted' then p_status in ('accepted', 'refused', 'withdrawn')
    when 'accepted' then p_status in ('accepted', 'withdrawn')
    else false
  end) then
    raise exception 'a change order goes from % to % only through its statuses',
      coalesce(v_previous::text, 'none'), p_status using errcode = 'AR045';
  end if;
  if (p_status = 'accepted') <> (p_effective_on is not null) then
    raise exception 'an accepted change order, and only it, has an effective date'
      using errcode = 'invalid_parameter_value';
  end if;
  insert into public.change_order_status_entry (project_id, document_id, status, effective_on,
    reason)
  values (v_project_id, p_document_id, p_status, p_effective_on, btrim(p_reason))
  returning id into v_id;
  return v_id;
end;
$$;

/** Links (or unlinks) a remark a person assessed as possibly outside the contract. */
create function public.link_change_order_remark(
  p_comment_id uuid, p_document_id uuid, p_linked boolean default true
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select c.project_id into v_project_id from public.change_order c
  where c.document_id = p_document_id;
  if v_project_id is null then
    raise exception 'change order % not found', p_document_id
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_scope_of('document', p_document_id);
  perform public.require_scope_of('comment', p_comment_id);
  perform public.require_role(v_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  if public.access_level(v_project_id) = 'external' then
    raise exception 'an external party links no remark' using errcode = 'insufficient_privilege';
  end if;
  if p_linked and not exists (
    select 1 from public.current_assessment a
    where a.comment_id = p_comment_id and a.project_id = v_project_id
      and a.contract_status = 'potentially_out_of_scope' and a.origin = 'human'
      and a.status = 'validated'
  ) then
    raise exception 'only a remark a person validated as possibly outside the contract is linked'
      using errcode = 'AR045';
  end if;
  insert into public.change_order_remark (project_id, comment_id, document_id, linked)
  values (v_project_id, p_comment_id, p_document_id, p_linked)
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.import_change_order, public.register_change_order,
  public.record_change_order_status, public.link_change_order_remark from public, anon;
grant execute on function public.import_change_order, public.register_change_order,
  public.record_change_order_status, public.link_change_order_remark to authenticated;

-- 4. Requirements amended by a change order -------------------------------------------------------

alter table public.requirement_version
  add column cause public.requirement_cause not null default 'reading',
  add column change_order_id uuid,
  add foreign key (change_order_id, project_id)
    references public.change_order (document_id, project_id),
  add constraint requirement_version_cause_check
    check ((cause = 'change_order') = (change_order_id is not null));

create or replace view public.current_requirement with (security_invoker = true) as
select distinct on (v.requirement_id) v.*
from public.requirement_version v
order by v.requirement_id, v.seq desc;

/**
 * The passage of a version is an exact substring of its fragment. A fragment of a change order
 * makes the version one of that change order (cause and change order derived here, whatever the
 * caller sent); any other fragment is of the requirement's own document, as before. A validated
 * version of a change order needs that change order accepted now.
 */
create or replace function public.requirement_passage_in_fragment() returns trigger
language plpgsql set search_path = '' as $$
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
  if not public.fragment_held(new.fragment_id) then
    raise exception 'reference_only: a passage of a standard is not held'
      using errcode = 'AR070';
  end if;
  if new.cause = 'change_order' and new.status = 'validated'
     and (public.change_order_status_at(new.change_order_id, now())).status
       is distinct from 'accepted' then
    raise exception 'a requirement is amended only by an accepted change order'
      using errcode = 'AR045';
  end if;
  return new;
end;
$$;

/**
 * The decision on a requirement that applies at X, as recorded at T: the latest version that is
 * not `proposed`, among the versions of its reading and, for each change order in force at X as
 * recorded at T, that change order's latest decided version when it validates. A change order
 * whose latest version was rejected contributes nothing (the amendment was not kept); one not
 * yet effective, withdrawn or refused amends nothing. The one definition of "which version
 * applies": the check snapshot, the decisions view, the check states and the order alerts all
 * read it. Security invoker: a person who does not read a change order reads the requirement as
 * if it were not in force.
 */
create function public.requirement_version_applicable(
  p_requirement_id uuid,
  p_effective_on date default (now() at time zone 'utc')::date,
  p_recorded_at timestamptz default now()
) returns uuid
language sql stable security invoker set search_path = '' as $$
  select v.id from public.requirement_version v
  where v.requirement_id = p_requirement_id and v.status <> 'proposed'
    and v.created_at <= p_recorded_at
    and (v.cause = 'reading'
      or (v.status = 'validated'
        and public.change_order_in_force(v.change_order_id, p_effective_on, p_recorded_at)
        and not exists (
          select 1 from public.requirement_version w
          where w.requirement_id = v.requirement_id and w.change_order_id = v.change_order_id
            and w.status <> 'proposed' and w.created_at <= p_recorded_at and w.seq > v.seq)))
  order by v.seq desc limit 1;
$$;
revoke execute on function public.requirement_version_applicable from public, anon;
grant execute on function public.requirement_version_applicable to authenticated;

/** The version a check uses today, if the decision that applies validates the requirement. */
create or replace function public.validated_requirement_version(p_requirement_id uuid)
returns uuid
language sql stable security definer set search_path = '' as $$
  select v.id from public.requirement_version v
  where v.id = public.requirement_version_applicable(p_requirement_id)
    and v.status = 'validated';
$$;
revoke execute on function public.validated_requirement_version from public, anon, authenticated;

/**
 * The latest decision on each requirement, as it applies today (R35): a version amended by a
 * change order shows only while that change order is in force. Two columns added at the end.
 */
create or replace view public.requirement_decision with (security_invoker = true) as
select v.id, v.seq, v.project_id, v.requirement_id, v.revises_id, v.status, v.version, v.text,
  v.passage, v.quantity_kind, v.comparator, v.threshold, v.unit, v.origin, v.model,
  v.prompt_version, v.author_id, v.created_at, v.fragment_id, v.tolerance, v.clause_id, v.cause,
  v.change_order_id
from (select distinct r.requirement_id from public.requirement_version r) q
join public.requirement_version v
  on v.id = public.requirement_version_applicable(q.requirement_id);

/**
 * A result is stale when a revalidation was recorded on it by T, or when the version it used is
 * no longer the one that applies at T: a change order whose effective date has since arrived,
 * or one withdrawn. Derived at read, so no event is needed when a date passes.
 */
create function public.result_stale(p_result_id uuid, p_as_of timestamptz default now())
returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (
      select 1 from public.check_revalidation x
      where x.result_id = p_result_id and x.created_at <= p_as_of)
    or coalesce((
      select r.requirement_version_id is distinct from public.requirement_version_applicable(
          c.requirement_id, (p_as_of at time zone 'utc')::date, p_as_of)
      from public.check_result r
      join public.rule_check c on c.id = r.check_id
      where r.id = p_result_id and r.requirement_version_id is not null), false);
$$;
revoke execute on function public.result_stale from public, anon;
grant execute on function public.result_stale to authenticated;

-- 5. Checks to revalidate -------------------------------------------------------------------------

do $$
declare
  v_causes text[];
begin
  -- Keeps every cause allowed today, whichever form Postgres prints the list in (ARRAY[...] or
  -- '{...}'::text[]); stops if it reads fewer than the four causes known before this step.
  select array_agg(distinct m[1]) into v_causes
  from pg_constraint c,
    regexp_matches(substring(pg_get_constraintdef(c.oid) from 'ANY \((.*)\)'), '([a-z_]+)', 'g') m
  where c.conrelid = 'public.check_revalidation'::regclass
    and c.conname = 'check_revalidation_cause_check'
    and m[1] not in ('array', 'text');
  if coalesce(array_length(v_causes, 1), 0) < 4 then
    raise exception 'could not read the causes of check_revalidation: %', v_causes;
  end if;
  alter table public.check_revalidation drop constraint check_revalidation_cause_check;
  execute format('alter table public.check_revalidation add constraint '
    'check_revalidation_cause_check check (cause = any (%L::text[]))',
    array_append(v_causes, 'change_order'));
end;
$$;

-- A decision on a requirement flags the checks whose latest result used another version; the
-- cause says whether a change order made it.
create or replace function public.flag_requirement_change() returns trigger
language plpgsql security definer set search_path = '' as $$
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
    and r.requirement_version_id is distinct from case new.cause
      when 'change_order' then public.validated_requirement_version(new.requirement_id)
      else new.id end;
  return new;
end;
$$;

-- A later status of a change order (accepted, a corrected effective date, a withdrawal) changes
-- which value applies: flags every check of a requirement it amends whose latest result used
-- another version than the one that applies now.
create function public.flag_change_order_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.check_revalidation (project_id, check_id, result_id, cause, cause_id, reason)
  select c.project_id, c.id, r.id, 'change_order', new.id,
    format('change order %s %s', (select o.number from public.change_order o
      where o.document_id = new.document_id), new.status)
  from public.rule_check c
  join lateral (
    select x.* from public.check_result x where x.check_id = c.id
    order by x.seq desc limit 1
  ) r on true
  where c.project_id = new.project_id
    and r.requirement_version_id is not null
    and exists (select 1 from public.requirement_version v
      where v.requirement_id = c.requirement_id and v.change_order_id = new.document_id
        and v.status = 'validated')
    and r.requirement_version_id is distinct from
      public.validated_requirement_version(c.requirement_id);
  return new;
end;
$$;
create trigger change_order_status_flags_checks after insert on public.change_order_status_entry
for each row execute function public.flag_change_order_status();
revoke execute on function public.flag_change_order_status from public, anon, authenticated;

-- 6. Retroactive change ---------------------------------------------------------------------------

/**
 * Decisions recorded on a baseline now known to have been different: for the day of the
 * decision (UTC), the change order was in force or not as recorded then, and the reverse as
 * recorded now (accepted later with an earlier effective date, a corrected date, a withdrawal).
 * Listed, never rewritten: check results, requirement decisions, human
 * assessments and workflow transitions of the project. Security invoker: each reader sees the
 * rows its policies give it.
 */
create function public.change_order_retroactive(p_document_id uuid)
returns table (kind text, id uuid, recorded_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  -- A decision recorded at t was made on a baseline where this change order was in force at
  -- X = t as recorded at T = t; it is listed when what is now recorded says otherwise for the
  -- same X (a later acceptance with an earlier effective date, a corrected date, a withdrawal).
  select x.kind, x.id, x.recorded_at from (
    select 'check_result'::text as kind, r.id, r.created_at as recorded_at, r.project_id
    from public.check_result r
    union all
    select 'requirement_version', v.id, v.created_at, v.project_id
    from public.requirement_version v where v.status <> 'proposed'
    union all
    select 'assessment', a.id, a.created_at, a.project_id
    from public.assessment a where a.origin = 'human'
    union all
    select 'revision_transition', t.id, t.created_at, t.project_id
    from public.revision_transition t
  ) x
  join public.change_order c on c.document_id = p_document_id and c.project_id = x.project_id
  where public.change_order_in_force(p_document_id, (x.recorded_at at time zone 'utc')::date,
      x.recorded_at)
    is distinct from public.change_order_in_force(p_document_id,
      (x.recorded_at at time zone 'utc')::date, now())
  order by 3, 1;
$$;
revoke execute on function public.change_order_retroactive from public, anon;
grant execute on function public.change_order_retroactive to authenticated;

-- 7. Orders: an accepted change order joins "inputs changed since the order" ---------------------

/**
 * "Inputs changed since the order": each piece of a package the caller reads that has a later
 * revision, and, for our full accounts only, each change order whose being in force today has
 * changed since the order was sent (accepted, corrected or withdrawn after it), whose work
 * packages meet the order's entries (a change order with no work package is common).
 * An external party is not told of a change order it may not read.
 */
create or replace function public.order_input_changes(p_project_id uuid)
returns table (order_id uuid, document_id uuid, file_name text, revised_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select x.order_id, x.document_id, x.file_name, x.revised_at from (
    select p.order_id, p.document_id, p.file_name, r.created_at as revised_at, o.seq
    from public.party_order_piece p
    join public.party_order o on o.id = p.order_id
    join public.piece_revision r on r.document_id = p.document_id
    cross join lateral (select public.access_level(p_project_id) as level) l
    where p.project_id = p_project_id
      and (l.level = 'full'
        or (l.level = 'external' and o.party_id = public.my_party(p_project_id)))
    union all
    select o.id, d.id, d.file_name, s.recorded_at, o.seq
    from public.party_order o
    join public.change_order c on c.project_id = o.project_id
    join public.document d on d.id = c.document_id
    -- In force today as now recorded, but not as recorded when the order was sent (or the
    -- reverse: withdrawn since); dated by the latest status recorded after the order.
    join lateral (
      select t.recorded_at from public.change_order_status_entry t
      where t.document_id = c.document_id and t.recorded_at > o.created_at
      order by t.seq desc limit 1
    ) s on public.change_order_in_force(c.document_id, (now() at time zone 'utc')::date, now())
      is distinct from public.change_order_in_force(c.document_id,
        (now() at time zone 'utc')::date, o.created_at)
    where o.project_id = p_project_id and public.access_level(p_project_id) = 'full'
      and (not exists (select 1 from public.document_work_package w
          where w.document_id = c.document_id)
        or exists (select 1 from public.document_work_package w
          join public.party_order_entry e on e.order_id = o.id
          join public.register_entry r on r.id = e.entry_id
          where w.document_id = c.document_id and w.work_package_id = r.work_package_id))
  ) x
  order by x.seq, x.file_name;
$$;

-- 8. What applies, derived at read ----------------------------------------------------------------

/** A check is to revalidate when its result is stale (R35): an event, or a date that came. */
create or replace function public.checks_as_of(p_project_id uuid, p_as_of timestamp with time zone DEFAULT now())
 RETURNS TABLE(check_id uuid, deliverable_id uuid, object_label text, rule check_rule, result_id uuid, state text, assurance assurance_level, value_num text, value_den text, value_decimal text, unit text, requirement_version_id uuid, result_at timestamp with time zone, revalidation_reason text, rule_version integer, indicative boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select c.id, c.deliverable_id, c.object_label, c.rule, r.id,
    case when v.id is not null or t.stale then 'to_revalidate' else d.displayed_state end,
    r.assurance,
    case when d.masked then null else r.value_num end,
    case when d.masked then null else r.value_den end,
    case when d.masked then null else r.value_decimal end,
    case when d.masked then null else r.unit end,
    r.requirement_version_id, r.created_at,
    coalesce(v.reason, case when t.stale then 'requirement version in force changed' end),
    r.rule_version,
    r.rule_version is not null
      and public.subject_status('rule', r.rule::text, r.rule_version) <> 'validated'
  from public.rule_check c
  left join lateral (
    select x.* from public.check_result x
    where x.check_id = c.id and x.created_at <= p_as_of order by x.seq desc limit 1
  ) r on true
  left join lateral (
    select y.* from public.check_revalidation y
    where y.check_id = c.id and y.result_id = r.id and y.created_at <= p_as_of
    order by y.seq desc limit 1
  ) v on true
  cross join lateral (
    select r.id is not null and public.result_stale(r.id, p_as_of) as stale
  ) t
  cross join lateral (
    select s.state as displayed_state, s.state = 'not_shown_fire_safety' as masked
    from (select public.displayed_check_state(r.state::text, r.rule, r.rule_version) as state) s
  ) d
  where c.project_id = p_project_id and c.created_at <= p_as_of and c.deliverable_id is not null
  order by c.created_at, c.id;
$function$;

create or replace function public.dashboard_counts(p_project_id uuid)
 RETURNS TABLE(metric text, key text, count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform public.require_aal2();
  perform public.require_full_access(p_project_id);
  perform public.require_role(p_project_id, array['management', 'change_manager',
    'compliance_officer', 'producer', 'checker', 'approver']::public.project_role[]);
  return query
  select 'remarks_by_signal', coalesce(x.contract_status::text, 'not_assessed'), count(*)
  from public.comment c
  left join lateral (
    select a.contract_status from public.assessment a where a.comment_id = c.id
    order by a.seq desc limit 1
  ) x on true
  where c.project_id = p_project_id
  group by 2
  union all
  select 'checks_by_state', y.state || '/' || coalesce(y.assurance::text, 'none'), count(*)
  from (
    select case when public.result_stale(r.id) then 'to_revalidate'
      else public.displayed_check_state(r.state::text, r.rule, r.rule_version) end as state,
      r.assurance
    from public.rule_check k
    left join lateral (
      select z.* from public.check_result z where z.check_id = k.id order by z.seq desc limit 1
    ) r on true
    where k.project_id = p_project_id and k.deliverable_id is not null
  ) y
  group by 2
  union all
  select 'revisions_by_stage', t.stage::text, count(*)
  from public.revision r
  join lateral (
    select q.stage from public.revision_transition q where q.revision_id = r.id
    order by q.seq desc limit 1
  ) t on true
  where r.project_id = p_project_id
  group by 2
  union all
  select 'to_revalidate', 'check', count(*)
  from public.rule_check k
  join lateral (
    select z.id from public.check_result z where z.check_id = k.id order by z.seq desc limit 1
  ) r on true
  where k.project_id = p_project_id
    and public.result_stale(r.id)
  having count(*) > 0;
end;
$function$;

create or replace function public.note_item_states(p_document_id uuid)
 RETURNS TABLE(item_id uuid, row_id uuid, outcome_id uuid, check_id uuid, result_id uuid, state text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select i.item_id, i.id, o.id, o.check_id, r.id,
    case
      when i.status = 'rejected' then 'rejected'
      when i.status = 'proposed' then 'proposed'
      when o.kind is null then 'validated'
      when o.kind = 'not_checked' then 'not_checked'
      when o.kind = 'reviewed' then 'reviewed'
      when o.kind = 'not_applicable' then 'not_applicable'
      when public.note_superseded(p_document_id) then 'to_revalidate'
      when r.id is null then 'awaiting_run'
      when public.result_stale(r.id) then 'to_revalidate'
      when r.state = 'not_applicable' then 'not_applicable'
      when r.state in ('not_verifiable', 'not_checked') then 'not_computed'
      else 'checked'
    end
  from (
    select distinct on (n.item_id) n.* from public.note_item n
    where n.document_id = p_document_id order by n.item_id, n.seq desc
  ) i
  left join lateral (
    select * from public.note_item_outcome o where o.item_id = i.item_id
    order by o.seq desc limit 1
  ) o on true
  left join lateral (
    select x.id, x.state from public.check_result x where x.check_id = o.check_id
    order by x.seq desc limit 1
  ) r on o.kind = 'check';
$function$;

/**
 * The model is offered only the contract and the change orders in force today (R35): a draft,
 * refused, withdrawn or not yet effective change order is no contract source.
 */
create or replace function public.search_fragments(p_project_id uuid, p_query text, p_articles text[] DEFAULT '{}'::text[], p_limit integer DEFAULT 8)
 RETURNS TABLE(id uuid, section_path text[], article text, page integer, text text, rank real, quoted boolean, piece_kind piece_kind, sheet text, row_number integer)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with terms as (
    select
      (select to_tsquery('french'::regconfig, string_agg(quote_literal(lexeme), ' | '))
        from unnest(to_tsvector('french'::regconfig, left(p_query, 5000)))) as fr,
      (select to_tsquery('english'::regconfig, string_agg(quote_literal(lexeme), ' | '))
        from unnest(to_tsvector('english'::regconfig, left(p_query, 5000)))) as en
  ),
  ranked as (
    select f.id, f.section_path, f.article, f.page, f.text,
      case d.language when 'english' then ts_rank_cd(f.search_english, terms.en)
        else ts_rank_cd(f.search, terms.fr) end as rank,
      false as quoted, f.document_id, f.ordinal
    from public.fragment f
    join public.document d on d.id = f.document_id
    cross join terms
    where f.project_id = p_project_id
      and f.phase in ('contract', 'change_order')
      and (f.phase = 'contract'
        or public.change_order_in_force(f.document_id, (now() at time zone 'utc')::date, now()))
      and ((d.language = 'french' and f.search @@ terms.fr)
        or (d.language = 'english' and f.search_english @@ terms.en))
    order by rank desc, f.document_id, f.ordinal
    limit least(greatest(p_limit, 1), 20)
  ),
  quoted as (
    select f.id, f.section_path, f.article, f.page, f.text, 1::real as rank, true as quoted,
      f.document_id, f.ordinal
    from public.fragment f
    where f.project_id = p_project_id
      and f.phase in ('contract', 'change_order')
      and (f.phase = 'contract'
        or public.change_order_in_force(f.document_id, (now() at time zone 'utc')::date, now()))
      and exists (
        select 1 from unnest(p_articles) as a(number)
        where f.article = a.number or starts_with(f.article, a.number || '.')
      )
    order by f.document_id, f.ordinal
    limit 20
  )
  select distinct on (u.id) u.id, u.section_path, u.article, u.page, u.text, u.rank, u.quoted,
    d.piece_kind, f.sheet, f.row_number
  from (select * from quoted union all select * from ranked) as u
  join public.fragment f on f.id = u.id
  join public.document d on d.id = u.document_id
  order by u.id, u.quoted desc;
$function$;

/** A citation or a precedence order cites the contract or a change order in force today. */
create or replace function public.contract_source_only()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_fragment_id uuid := (to_jsonb(new) ->> tg_argv[0])::uuid;
begin
  if v_fragment_id is not null and not exists (
    select 1 from public.fragment f
    where f.id = v_fragment_id
      and (f.phase = 'contract'
        or (f.phase = 'change_order' and public.change_order_in_force(f.document_id,
          (now() at time zone 'utc')::date, now())))
  ) then
    raise exception 'a contract source is a fragment of the contract or of a change order in force'
      using errcode = 'AR040';
  end if;
  return new;
end;
$function$;
