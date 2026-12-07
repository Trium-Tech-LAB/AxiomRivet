-- R37 (step 47 of docs/PLAN-v3.md, decisions D4 and D5): remark follow-up.
--
-- Per remark: its work package (a column mapped at import, or set by a person through
-- set_work_package), an assignee among the project's internal accounts, a due date with its source
-- (D5: mapped from the review sheet, counted from the return date by the project's delay, or
-- entered for the remark), and a follow-up status recorded by people as inserted rows: open,
-- answered, closed, reopened, each with its author, its date and its source (a review code, a
-- written acceptance, meeting minutes, a note). The tool never writes a status: a row is refused
-- without an authenticated user, whoever inserts it, and only the functions below insert.
-- Decision D4: "closed" is a word a person may record; the signals the tool computes keep labels
-- that state what was observed.

-- 1. Columns of a review sheet mapped at import ------------------------------------------------

alter table public.comment
  add column mapped_work_package text
    check (char_length(btrim(mapped_work_package)) between 1 and 200),
  add column mapped_due_on date,
  add column mapped_due_text text check (char_length(btrim(mapped_due_text)) between 1 and 200);

create or replace function public.review_sheet_columns_valid(p_columns jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_typeof(p_columns) = 'object' and p_columns ? 'comment'
    and not exists (
      select 1 from jsonb_each(p_columns) e
      where e.key not in ('comment', 'reviewedDocument', 'itemMark', 'author', 'workPackage',
          'dueDate')
        or jsonb_typeof(e.value) <> 'object'
        or coalesce(e.value ->> 'column', '') !~ '^[A-Z]{1,3}$'
        or char_length(btrim(coalesce(e.value ->> 'header', ''))) not between 1 and 200
    )
    and (select count(distinct e.value ->> 'column') = count(*) from jsonb_each(p_columns) e);
$function$;

/**
 * As before, with the work package and the due date read from mapped columns. The work package is
 * the project's one whose code, or else whose name, equals the cell (case and spaces aside); a
 * cell that names none, or several, leaves the remark without one and keeps what it said.
 */
create or replace function public.import_comments(p_project_id uuid, p_type document_type, p_file_name text, p_sha256 text, p_storage_path text, p_source_entry_count integer, p_skipped_entries jsonb, p_comments jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_document_id uuid;
  v_created integer;
begin
  if p_type = 'specification' then
    raise exception 'a specification is not a comment source'
      using errcode = 'invalid_parameter_value';
  end if;
  insert into public.document (
    project_id, type, file_name, sha256, storage_path, source_entry_count, skipped_entries
  ) values (
    p_project_id, p_type, p_file_name, p_sha256, p_storage_path, p_source_entry_count,
    p_skipped_entries
  ) returning id into v_document_id;
  insert into public.comment (
    project_id, document_id, ordinal, anchor, original_text, reviewed_document, item_mark,
    author, bcf_status, bcf_type, snapshot_path, model_file, element_ids, mapped_work_package,
    mapped_due_on, mapped_due_text, work_package_id
  )
  select p_project_id, v_document_id, c.ordinal, c.anchor, c.original_text, c.reviewed_document,
    c.item_mark, c.author, c.bcf_status, c.bcf_type, c.snapshot_path, c.model_file, c.element_ids,
    nullif(btrim(c.mapped_work_package), ''), c.mapped_due_on,
    nullif(btrim(c.mapped_due_text), ''),
    public.work_package_named(p_project_id, c.mapped_work_package)
  from jsonb_to_recordset(p_comments) as c(
    ordinal integer, anchor jsonb, original_text text, reviewed_document text, item_mark text,
    author text, bcf_status text, bcf_type text, snapshot_path text, model_file text,
    element_ids text[], mapped_work_package text, mapped_due_on date, mapped_due_text text
  );
  get diagnostics v_created = row_count;
  -- Every entry of the source is accounted for: a comment or a skipped entry.
  if v_created + jsonb_array_length(p_skipped_entries) <> p_source_entry_count then
    raise exception 'reconciliation mismatch: % comments + % skipped <> % entries',
      v_created, jsonb_array_length(p_skipped_entries), p_source_entry_count
      using errcode = 'check_violation';
  end if;
  return v_document_id;
end;
$function$;

/**
 * The single work package of a project whose code, or else whose name, a cell names, among those
 * the importing account reads (invoker: RLS applies).
 */
create function public.work_package_named(p_project_id uuid, p_text text)
returns uuid
language sql stable security invoker set search_path = '' as $$
  with codes as (
    select count(*) as n, min(w.id::text)::uuid as id from public.work_package w
    where w.project_id = p_project_id and lower(btrim(w.code)) = lower(btrim(p_text))
  ),
  names as (
    select count(*) as n, min(w.id::text)::uuid as id from public.work_package w
    where w.project_id = p_project_id and lower(btrim(w.name)) = lower(btrim(p_text))
  )
  -- Codes first: several codes that differ only by case name none, the names are not tried.
  select case when codes.n = 1 then codes.id when codes.n = 0 and names.n = 1 then names.id end
  from codes, names
  where nullif(btrim(p_text), '') is not null;
$$;
revoke execute on function public.work_package_named from public, anon;
grant execute on function public.work_package_named to authenticated;

-- 2. Tables: each act a person records is an inserted row --------------------------------------

create type public.remark_due_basis as enum ('sheet', 'delay');
create type public.remark_follow_status as enum ('open', 'answered', 'closed', 'reopened');
create type public.remark_status_source as enum (
  'review_code', 'written_acceptance', 'meeting_minutes', 'note'
);

-- The project's default due date for its remarks (D5): the date mapped from the review sheet, or
-- a delay counted from the return date. None recorded: the sheet's.
create table public.remark_due_rule (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  basis public.remark_due_basis not null,
  delay_days integer check (delay_days between 1 and 365),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  check ((basis = 'delay') = (delay_days is not null))
);
create index remark_due_rule_idx on public.remark_due_rule (project_id, seq desc);

-- A remark's own due date, entered by a person; null returns it to the project's default.
create table public.remark_due (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  comment_id uuid not null,
  due_on date,
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (comment_id, project_id) references public.comment (id, project_id)
    on delete cascade
);
create index remark_due_idx on public.remark_due (comment_id, seq desc);

-- Who follows a remark; null: nobody any more.
create table public.remark_assignment (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  comment_id uuid not null,
  assignee_id uuid references auth.users (id) on delete cascade,
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (comment_id, project_id) references public.comment (id, project_id)
    on delete cascade
);
create index remark_assignment_idx on public.remark_assignment (comment_id, seq desc);

create table public.remark_status (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  comment_id uuid not null,
  status public.remark_follow_status not null,
  source public.remark_status_source not null,
  review_code text check (char_length(btrim(review_code)) between 1 and 40),
  source_document_id uuid,
  note text check (char_length(btrim(note)) between 1 and 2000),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (comment_id, project_id) references public.comment (id, project_id)
    on delete cascade,
  foreign key (source_document_id, project_id) references public.document (id, project_id),
  -- Each source carries what proves it: the code, the minutes, the words of the acceptance or note.
  check ((source = 'review_code') = (review_code is not null)),
  check ((source = 'meeting_minutes') = (source_document_id is not null)),
  check (source not in ('written_acceptance', 'note') or note is not null)
);
create index remark_status_idx on public.remark_status (comment_id, seq desc);

/** A row of these tables is an act of the signed-in person who records it, never of the tool. */
create function public.require_person_act() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is null or new.decided_by is distinct from auth.uid() then
    raise exception '% is recorded by a signed-in person only', tg_table_name
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

do $$
declare
  v_table text;
begin
  foreach v_table in array array['remark_due_rule', 'remark_due', 'remark_assignment',
    'remark_status'] loop
    execute format('create trigger %I_person before insert on public.%I '
      'for each row execute function public.require_person_act()', v_table, v_table);
    execute format('create trigger %I_refuse_update before update on public.%I '
      'for each row execute function public.refuse_update()', v_table, v_table);
    execute format('create trigger %I_refuse_delete before delete on public.%I '
      'for each row execute function public.refuse_delete()', v_table, v_table);
    execute format('create trigger %I_refuse_truncate before truncate on public.%I '
      'for each statement execute function public.refuse_truncate()', v_table, v_table);
    execute format('create trigger audit after insert on public.%I '
      'for each row execute function public.audit_row()', v_table);
    execute format('alter table public.%I enable row level security', v_table);
    execute format('create policy second_factor on public.%I as restrictive for all '
      'to authenticated using ((select public.require_aal2())) '
      'with check ((select public.require_aal2()))', v_table);
    execute format('revoke all on public.%I from anon, authenticated', v_table);
    execute format('revoke all on sequence public.%I from anon, authenticated',
      v_table || '_seq_seq');
    execute format('grant select on public.%I to authenticated', v_table);
    execute format('revoke insert, update, delete, truncate on public.%I from service_role',
      v_table);
  end loop;
end;
$$;

-- Read by the project's internal accounts that read the remark (its RLS applies to the subquery);
-- an external design office reads none of it.
create policy remark_due_rule_select on public.remark_due_rule for select to authenticated
  using (project_id in (select public.full_projects())
    or project_id in (select public.limited_projects()));
create policy remark_due_select on public.remark_due for select to authenticated
  using ((project_id in (select public.full_projects())
      or project_id in (select public.limited_projects()))
    and exists (select 1 from public.comment c where c.id = comment_id));
create policy remark_assignment_select on public.remark_assignment for select to authenticated
  using ((project_id in (select public.full_projects())
      or project_id in (select public.limited_projects()))
    and exists (select 1 from public.comment c where c.id = comment_id));
create policy remark_status_select on public.remark_status for select to authenticated
  using ((project_id in (select public.full_projects())
      or project_id in (select public.limited_projects()))
    and exists (select 1 from public.comment c where c.id = comment_id));

-- 3. Who records ------------------------------------------------------------------------------

/**
 * The project of a remark its caller follows: an internal account that reads it (its work package
 * and its document), owner of the project or with a role that works on remarks. Serialises the
 * acts on the remark.
 */
create function public.require_remark_follower(p_comment_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null then
    raise exception 'a signed-in person records the follow-up of a remark'
      using errcode = 'insufficient_privilege';
  end if;
  select c.project_id into v_project from public.comment c where c.id = p_comment_id;
  if v_project is null
     or public.access_level(v_project) is distinct from 'full'
       and public.access_level(v_project) is distinct from 'limited'
     or not (public.owns_project(v_project) or public.has_role(v_project,
       array['administrator', 'change_manager', 'checker', 'approver', 'producer']
         ::public.project_role[]))
  then
    raise exception 'remark % not found', p_comment_id using errcode = 'insufficient_privilege';
  end if;
  perform public.require_scope_of('comment', p_comment_id);
  perform public.lock_project_access(v_project);
  perform 1 from public.comment c where c.id = p_comment_id for update;
  return v_project;
end;
$$;
revoke execute on function public.require_remark_follower from public, anon, authenticated;

/**
 * Whether a person may follow a remark: the project's owner, or an internal account not revoked
 * that reads every package, or the remark's package (a remark without one: any) and its document.
 */
create function public.remark_assignable(
  p_project_id uuid, p_user_id uuid, p_work_package_id uuid, p_document_id uuid
) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
      select 1 from public.project p where p.id = p_project_id and p.owner_id = p_user_id)
    or exists (
      select 1 from public.party_member m join public.party y on y.id = m.party_id
      where m.project_id = p_project_id and m.user_id = p_user_id and m.revoked_at is null
        and y.kind = 'internal'
        and (m.scope_all or (
          (p_work_package_id is null or exists (
            select 1 from public.member_work_package w
            where w.project_id = p_project_id and w.user_id = p_user_id
              and w.work_package_id = p_work_package_id))
          -- As can_read_document for a limited account: a document of no package, or of one of
          -- its packages.
          and (not exists (
              select 1 from public.document_work_package l where l.document_id = p_document_id)
            or exists (
              select 1 from public.document_work_package l
              join public.member_work_package w on w.work_package_id = l.work_package_id
                and w.project_id = p_project_id and w.user_id = p_user_id
              where l.document_id = p_document_id)))));
$$;
revoke execute on function public.remark_assignable from public, anon, authenticated;

-- 4. Acts ---------------------------------------------------------------------------------------

/** A person assigns a remark to an internal account that reads it, or to nobody (null). */
create function public.assign_remark(p_comment_id uuid, p_assignee_id uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_latest public.remark_assignment;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project := public.require_remark_follower(p_comment_id);
  if p_assignee_id is not null and not (
    select public.remark_assignable(v_project, p_assignee_id, c.work_package_id, c.document_id)
    from public.comment c where c.id = p_comment_id
  ) then
    raise exception 'a remark is assigned to an internal account that reads it'
      using errcode = 'check_violation';
  end if;
  select a.* into v_latest from public.remark_assignment a
  where a.comment_id = p_comment_id order by a.seq desc limit 1;
  if v_latest.id is not null and v_latest.assignee_id is not distinct from p_assignee_id then
    return v_latest.id;
  end if;
  if v_latest.id is null and p_assignee_id is null then
    return null;
  end if;
  insert into public.remark_assignment (project_id, comment_id, assignee_id, decided_by)
  values (v_project, p_comment_id, p_assignee_id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** A person gives a remark its own due date, or returns it to the project's default (null). */
create function public.set_remark_due(p_comment_id uuid, p_due_on date default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_latest public.remark_due;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project := public.require_remark_follower(p_comment_id);
  select d.* into v_latest from public.remark_due d
  where d.comment_id = p_comment_id order by d.seq desc limit 1;
  if v_latest.id is not null and v_latest.due_on is not distinct from p_due_on then
    return v_latest.id;
  end if;
  if v_latest.id is null and p_due_on is null then
    return null;
  end if;
  insert into public.remark_due (project_id, comment_id, due_on, decided_by)
  values (v_project, p_comment_id, p_due_on, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** The project's default due date for its remarks: the sheet's, or a delay after the return. */
create function public.set_remark_due_rule(
  p_project_id uuid, p_basis public.remark_due_basis, p_delay_days integer default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_latest public.remark_due_rule;
  v_delay integer := case when p_basis = 'delay' then p_delay_days end;
  v_id uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null
     or public.access_level(p_project_id) is distinct from 'full'
     or not (public.owns_project(p_project_id) or public.has_role(p_project_id,
       array['administrator', 'change_manager']::public.project_role[])) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  perform public.lock_project_access(p_project_id);
  select r.* into v_latest from public.remark_due_rule r
  where r.project_id = p_project_id order by r.seq desc limit 1;
  if v_latest.id is not null and v_latest.basis = p_basis
     and v_latest.delay_days is not distinct from v_delay then
    return v_latest.id;
  end if;
  insert into public.remark_due_rule (project_id, basis, delay_days, decided_by)
  values (p_project_id, p_basis, v_delay, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * A person records the follow-up status of a remark with its source. From open (none recorded
 * yet, or recorded) or reopened: answered or closed; from answered: closed or reopened; from
 * closed: reopened. "open" is recorded only first. Meeting minutes are minutes of the project.
 */
create function public.record_remark_status(
  p_comment_id uuid,
  p_status public.remark_follow_status,
  p_source public.remark_status_source,
  p_review_code text default null,
  p_source_document_id uuid default null,
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_current public.remark_follow_status;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project := public.require_remark_follower(p_comment_id);
  select s.status into v_current from public.remark_status s
  where s.comment_id = p_comment_id order by s.seq desc limit 1;
  if not ((v_current is null and p_status in ('open', 'answered', 'closed'))
      or (v_current in ('open', 'reopened') and p_status in ('answered', 'closed'))
      or (v_current = 'answered' and p_status in ('closed', 'reopened'))
      or (v_current = 'closed' and p_status = 'reopened')) then
    raise exception 'a remark % goes to answered, closed or reopened, not %',
      coalesce(v_current::text, 'open'), p_status using errcode = 'check_violation';
  end if;
  if p_source = 'meeting_minutes' and not exists (
    select 1 from public.document d
    where d.id = p_source_document_id and d.project_id = v_project and d.type = 'site_minutes'
      and public.can_read_document(d.id)
  ) then
    raise exception 'the source is minutes of the project' using errcode = 'check_violation';
  end if;
  insert into public.remark_status (project_id, comment_id, status, source, review_code,
    source_document_id, note, decided_by)
  values (v_project, p_comment_id, p_status, p_source,
    case when p_source = 'review_code' then nullif(btrim(p_review_code), '') end,
    case when p_source = 'meeting_minutes' then p_source_document_id end,
    nullif(btrim(p_note), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.assign_remark, public.set_remark_due,
  public.set_remark_due_rule, public.record_remark_status from public, anon;
grant execute on function public.assign_remark, public.set_remark_due,
  public.set_remark_due_rule, public.record_remark_status to authenticated;

-- 5. What the follow-up screen and the export read ---------------------------------------------

/**
 * The follow-up of each remark of a project the caller reads (RLS applies): work package, latest
 * assignee, due date with its source, latest status with its source. Due date: the remark's own,
 * else the project's default: the date mapped from the sheet, or the delay counted from the
 * return date a person entered; a return without a date gives no due date (its source says so).
 */
create function public.remark_follow_up(p_project_id uuid)
returns table (
  comment_id uuid, work_package_id uuid, mapped_work_package text, mapped_due_text text,
  assignee_id uuid, due_on date, due_source text, due_from date, status text,
  status_source text, status_review_code text, status_document_id uuid, status_note text,
  status_by uuid, status_at timestamptz
)
language sql stable security invoker set search_path = '' as $$
  with rule as (
    select r.basis, r.delay_days from public.remark_due_rule r
    where r.project_id = p_project_id order by r.seq desc limit 1
  ),
  remarks as (
    select c.id, c.work_package_id, c.mapped_work_package, c.mapped_due_text, c.mapped_due_on,
      rr.returned_on
    from public.comment c
    left join public.review_return rr on rr.document_id = c.document_id
    where c.project_id = p_project_id
      and public.access_level(p_project_id) in ('full', 'limited')
  )
  select c.id, c.work_package_id, c.mapped_work_package, c.mapped_due_text, a.assignee_id,
    case when own.id is not null and own.due_on is not null then own.due_on
      when (select basis from rule) = 'delay'
        then c.returned_on + (select delay_days from rule)
      else c.mapped_due_on end,
    case when own.id is not null and own.due_on is not null then 'manual'
      when (select basis from rule) = 'delay' then 'delay'
      when c.mapped_due_on is not null then 'sheet' end,
    case when (own.id is null or own.due_on is null) and (select basis from rule) = 'delay'
      then c.returned_on end,
    coalesce(s.status::text, 'open'), s.source::text, s.review_code, s.source_document_id,
    s.note, s.decided_by, s.decided_at
  from remarks c
  left join lateral (
    select x.* from public.remark_due x where x.comment_id = c.id order by x.seq desc limit 1
  ) own on true
  left join lateral (
    select x.* from public.remark_assignment x where x.comment_id = c.id
    order by x.seq desc limit 1
  ) a on true
  left join lateral (
    select x.* from public.remark_status x where x.comment_id = c.id order by x.seq desc limit 1
  ) s on true;
$$;
revoke execute on function public.remark_follow_up from public, anon;
grant execute on function public.remark_follow_up to authenticated;
