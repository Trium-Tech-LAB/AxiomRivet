-- R99 (docs/ROADMAP.md, "Daily exchanges", maintainer 2026-12-09): the reviewer of each returned
-- file.
--
-- A project keeps a list of reviewers (a label and a kind). Each returned file names its reviewer:
-- chosen by a person when the file is attached, proposed from the saved sheet mapping. The file,
-- not the return, carries it: one file may be the return of several documents (audit lot 4b), and
-- it is one reviewer's sheet whatever document it answers. A file with no row reads "reviewer not
-- recorded": every file returned before this step.
--
-- The meaning of a review code is mapped per reviewer. The rows without a reviewer are the
-- project's table, read only for a file whose reviewer is not recorded; a code unknown to the
-- reviewer of its file is not mapped, never read through another reviewer's table or the
-- project's. The return that decides for an index stays the file received last (lot 4b): the tool
-- gives no reviewer's opinion more weight than another's and says nothing of what one binds.
--
-- Who writes: the list, a change of a file's reviewer and a reviewer's table started from the
-- project's are the act of an administrator or a change manager of a full-access project (the
-- roles that map the codes, since naming a reviewer changes how a code reads). The first naming,
-- in the transaction that attaches the file, is the importer's act.
-- Who reads: our members (full or limited access), never an external design office.
--
-- Error codes: 42501 refusal; 22023 an invalid value; AR223 a label another current reviewer of
-- the project has; AR224 a reviewer withdrawn or not of the file's project; AR225 a file attached
-- again under another reviewer than the one it has.

-- 1. The list a person keeps. ----------------------------------------------------------------------

create type public.reviewer_kind as enum (
  'project_manager', 'technical_inspector', 'architect', 'fire_safety_coordinator',
  'client_adviser', 'other'
);

create table public.reviewer (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (id, project_id)
);
create index reviewer_project_idx on public.reviewer (project_id);

-- The latest version of a reviewer is the one in effect.
create table public.reviewer_version (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  reviewer_id uuid not null,
  label text not null check (public.clean_label(label, 100)),
  kind public.reviewer_kind not null,
  -- Every index deposited from then on awaits this reviewer's return (R95).
  expected boolean not null,
  -- Withdrawn: no longer offered nor expected; its files and its codes stay as they are.
  withdrawn boolean not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (reviewer_id, project_id) references public.reviewer (id, project_id)
    on delete cascade,
  check (not (withdrawn and expected))
);
create index reviewer_version_idx on public.reviewer_version (reviewer_id, seq desc);

-- 2. The reviewer of a returned file. ---------------------------------------------------------------

-- The latest row of a file is in effect; a row without a reviewer puts it back to "not recorded".
create table public.review_file_reviewer (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  document_id uuid not null,
  reviewer_id uuid,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  foreign key (reviewer_id, project_id) references public.reviewer (id, project_id)
    on delete cascade
);
create index review_file_reviewer_idx on public.review_file_reviewer (document_id, seq desc);

do $$
declare
  t text;
begin
  foreach t in array array['reviewer', 'reviewer_version', 'review_file_reviewer'] loop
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
revoke all on sequence public.reviewer_version_seq_seq, public.review_file_reviewer_seq_seq
  from anon, authenticated;

-- Our members read the list; an external design office reads none of it.
create policy reviewer_select on public.reviewer for select to authenticated
  using (project_id in (select public.member_projects()));
create policy reviewer_version_select on public.reviewer_version for select to authenticated
  using (project_id in (select public.member_projects()));
-- The reviewer of a file is read with the file's return.
create policy review_file_reviewer_select on public.review_file_reviewer for select
  to authenticated
  using (project_id in (select public.member_projects())
    and document_id in (select r.document_id from public.review_return r));

create view public.reviewer_state with (security_invoker = true) as
select distinct on (v.reviewer_id) v.reviewer_id, v.project_id, v.label, v.kind, v.expected,
  v.withdrawn, v.created_at as changed_at,
  -- Since when the reviewer is expected without a break: an index deposited before it is not
  -- counted as awaiting this reviewer (R95).
  (select min(x.created_at) from public.reviewer_version x
   where x.reviewer_id = v.reviewer_id and x.expected
     and not exists (
       select 1 from public.reviewer_version y
       where y.reviewer_id = v.reviewer_id and y.seq > x.seq and not y.expected))
    as expected_since
from public.reviewer_version v
order by v.reviewer_id, v.seq desc;
grant select on public.reviewer_state to authenticated;

create view public.review_file_reviewer_state with (security_invoker = true) as
select distinct on (f.document_id) f.document_id, f.project_id, f.reviewer_id
from public.review_file_reviewer f
order by f.document_id, f.seq desc;
grant select on public.review_file_reviewer_state to authenticated;

/** Whether the caller keeps the project's reviewers: administrator or change manager, full access. */
create function public.keeps_reviewers(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select p_project_id in (select public.full_projects())
    and (public.owns_project(p_project_id) or public.has_role(p_project_id,
      array['administrator', 'change_manager']::public.project_role[]));
$$;
revoke execute on function public.keeps_reviewers from public, anon;
grant execute on function public.keeps_reviewers to authenticated;

/**
 * Adds a reviewer (p_reviewer_id null) or records a new version of one. A current label is unique
 * in the project whatever the case. Returns the reviewer's id.
 */
create function public.keep_reviewer(p_project_id uuid, p_reviewer_id uuid, p_label text,
  p_kind public.reviewer_kind, p_expected boolean, p_withdrawn boolean)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_reviewer_id;
  v_label text := normalize(btrim(coalesce(p_label, '')), nfc);
begin
  perform public.require_aal2();
  if p_project_id is null or not public.keeps_reviewers(p_project_id) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  if not public.clean_label(v_label, 100) or p_kind is null or p_expected is null
     or p_withdrawn is null or (p_expected and p_withdrawn) then
    raise exception 'a reviewer has a label, a kind, and is not expected once withdrawn'
      using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(726223, hashtext(p_project_id::text));
  if v_id is not null and not exists (
    select 1 from public.reviewer r where r.id = v_id and r.project_id = p_project_id
  ) then
    raise exception 'reviewer % not found', v_id using errcode = 'insufficient_privilege';
  end if;
  if not p_withdrawn and exists (
    select 1 from public.reviewer_state s
    where s.project_id = p_project_id and not s.withdrawn
      and s.reviewer_id is distinct from v_id
      and lower(s.label) = lower(v_label)
  ) then
    raise exception 'another reviewer of the project has this label' using errcode = 'AR223';
  end if;
  if v_id is null then
    insert into public.reviewer (project_id, author_id)
    values (p_project_id, auth.uid()) returning id into v_id;
  end if;
  insert into public.reviewer_version (project_id, reviewer_id, label, kind, expected, withdrawn,
    author_id)
  values (p_project_id, v_id, v_label, p_kind, p_expected, p_withdrawn, auth.uid());
  return v_id;
end;
$$;
revoke execute on function public.keep_reviewer from public, anon;
grant execute on function public.keep_reviewer to authenticated;

/** Whether a reviewer is current (not withdrawn) in a project. */
create function public.reviewer_current(p_project_id uuid, p_reviewer_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select not v.withdrawn from public.reviewer_version v
    where v.reviewer_id = p_reviewer_id and v.project_id = p_project_id
    order by v.seq desc limit 1
  ), false);
$$;
revoke execute on function public.reviewer_current from public, anon, authenticated;

/** The reviewer in effect of a file, null when none is recorded. */
create function public.file_reviewer(p_document_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select f.reviewer_id from public.review_file_reviewer f
  where f.document_id = p_document_id order by f.seq desc limit 1;
$$;
revoke execute on function public.file_reviewer from public, anon, authenticated;

/**
 * Names (or puts back to "not recorded", p_reviewer_id null) the reviewer of a returned file
 * after its import: an administrator's or a change manager's act, since it changes how the file's
 * code reads. The same reviewer again records nothing and returns the row in effect.
 */
create function public.name_file_reviewer(p_document_id uuid, p_reviewer_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select r.project_id into v_project from public.review_return r
  where r.document_id = p_document_id limit 1;
  if v_project is null or not public.keeps_reviewers(v_project) then
    raise exception 'file % not found', p_document_id using errcode = 'insufficient_privilege';
  end if;
  if p_reviewer_id is not null and not public.reviewer_current(v_project, p_reviewer_id) then
    raise exception 'reviewer % is withdrawn or not of this project', p_reviewer_id
      using errcode = 'AR224';
  end if;
  perform pg_advisory_xact_lock(726224, hashtext(p_document_id::text));
  select f.id into v_id from public.review_file_reviewer f
  where f.document_id = p_document_id order by f.seq desc limit 1;
  if (v_id is null and p_reviewer_id is null)
     or (v_id is not null
       and public.file_reviewer(p_document_id) is not distinct from p_reviewer_id) then
    return v_id;
  end if;
  insert into public.review_file_reviewer (project_id, document_id, reviewer_id, author_id)
  values (v_project, p_document_id, p_reviewer_id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.name_file_reviewer from public, anon;
grant execute on function public.name_file_reviewer to authenticated;

-- 3. Naming the reviewer when the file is attached: one transaction with the import. -----------

drop function public.import_review_return(uuid, text, text, text, integer, jsonb, jsonb, text,
  text, text, date, public.document_type);
drop function public.attach_review_return(uuid, text, text, text, date);

-- An unknown document and one of a project the caller does not import into: the same refusal.
create function public.attach_review_return(p_document_id uuid, p_document_code text,
  p_revision text, p_review_code text default null, p_returned_on date default null,
  p_reviewer_id uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_submission_id uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select d.project_id into v_project_id from public.document d where d.id = p_document_id;
  if v_project_id is null or not public.may_import(v_project_id, 'client_return') then
    raise exception 'document % not found', p_document_id using errcode = 'insufficient_privilege';
  end if;
  if p_reviewer_id is not null and not public.reviewer_current(v_project_id, p_reviewer_id) then
    raise exception 'reviewer % is withdrawn or not of this project', p_reviewer_id
      using errcode = 'AR224';
  end if;
  insert into public.submission (project_id, document_code, revision)
  values (v_project_id, btrim(p_document_code), btrim(p_revision))
  on conflict (project_id, document_code, revision) do nothing;
  select s.id into v_submission_id from public.submission s
  where s.project_id = v_project_id
    and s.document_code = btrim(p_document_code)
    and s.revision = btrim(p_revision);
  insert into public.review_return (project_id, submission_id, document_id, review_code, returned_on)
  values (v_project_id, v_submission_id, p_document_id, nullif(btrim(p_review_code), ''),
    p_returned_on)
  returning id into v_id;
  -- The file's reviewer: named by the importer only when nothing was ever recorded for the file;
  -- a file attached again keeps what it has, "not recorded" included when a keeper put it back
  -- there (changing it is a separate act, name_file_reviewer, reserved to keepers).
  if p_reviewer_id is not null then
    perform pg_advisory_xact_lock(726224, hashtext(p_document_id::text));
    if not exists (select 1 from public.review_file_reviewer f
                   where f.document_id = p_document_id) then
      insert into public.review_file_reviewer (project_id, document_id, reviewer_id, author_id)
      values (v_project_id, p_document_id, p_reviewer_id, auth.uid());
    elsif public.file_reviewer(p_document_id) is distinct from p_reviewer_id then
      raise exception 'file % already names another reviewer', p_document_id
        using errcode = 'AR225';
    end if;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.attach_review_return from public, anon;
grant execute on function public.attach_review_return to authenticated;

create function public.import_review_return(
  p_project_id uuid,
  p_file_name text,
  p_sha256 text,
  p_storage_path text,
  p_source_entry_count integer,
  p_skipped_entries jsonb,
  p_comments jsonb,
  p_document_code text,
  p_revision text,
  p_review_code text default null,
  p_returned_on date default null,
  p_type public.document_type default 'annotated_pdf',
  p_reviewer_id uuid default null
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_document_id uuid;
begin
  if p_type not in ('annotated_pdf', 'review_sheet') then
    raise exception 'a review return is an annotated PDF or a review sheet'
      using errcode = 'invalid_parameter_value';
  end if;
  v_document_id := public.import_comments(
    p_project_id, p_type, p_file_name, p_sha256, p_storage_path, p_source_entry_count,
    p_skipped_entries, p_comments
  );
  perform public.attach_review_return(
    v_document_id, p_document_code, p_revision, p_review_code, p_returned_on, p_reviewer_id
  );
  return v_document_id;
end;
$$;
revoke execute on function public.import_review_return from public, anon;
grant execute on function public.import_review_return to authenticated;

-- 4. Code meanings per reviewer; the saved mapping proposes its reviewer. -----------------------

alter table public.review_code_meaning add column reviewer_id uuid;
alter table public.review_code_meaning add constraint review_code_meaning_reviewer_fkey
  foreign key (reviewer_id, project_id) references public.reviewer (id, project_id)
  on delete cascade;
create index review_code_meaning_reviewer_idx
  on public.review_code_meaning (reviewer_id, code, seq desc) where reviewer_id is not null;

alter table public.review_sheet_mapping add column reviewer_id uuid;
alter table public.review_sheet_mapping add constraint review_sheet_mapping_reviewer_fkey
  foreign key (reviewer_id, project_id) references public.reviewer (id, project_id)
  on delete cascade;

/** The meaning the project's own table gives a code: for a file whose reviewer is not recorded. */
create or replace function public.review_code_meaning_of(p_project_id uuid, p_code text)
returns public.review_meaning
language sql stable security invoker set search_path = '' as $$
  select m.meaning from public.review_code_meaning m
  where m.project_id = p_project_id and m.code = p_code and m.reviewer_id is null
  order by m.seq desc limit 1;
$$;

/**
 * The meaning of a code for the reviewer of its file: that reviewer's table only, or the project's
 * when no reviewer is recorded. Null when the code is not mapped there.
 */
create function public.review_code_meaning_for(p_project_id uuid, p_reviewer_id uuid,
  p_code text)
returns public.review_meaning
language sql stable security invoker set search_path = '' as $$
  select case
    when p_reviewer_id is null then public.review_code_meaning_of(p_project_id, p_code)
    else (
      select m.meaning from public.review_code_meaning m
      where m.reviewer_id = p_reviewer_id and m.project_id = p_project_id and m.code = p_code
      order by m.seq desc limit 1)
  end;
$$;
revoke execute on function public.review_code_meaning_for from public, anon;
grant execute on function public.review_code_meaning_for to authenticated;

/**
 * Starts a reviewer's table from the project's: each code the project's table maps and the
 * reviewer's does not yet is inserted for the reviewer, with the same meaning, as the caller's
 * own row. Returns how many were inserted.
 */
create function public.start_reviewer_codes(p_reviewer_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_count integer;
begin
  perform public.require_aal2();
  select r.project_id into v_project from public.reviewer r where r.id = p_reviewer_id;
  if v_project is null or not public.keeps_reviewers(v_project) then
    raise exception 'reviewer % not found', p_reviewer_id using errcode = 'insufficient_privilege';
  end if;
  perform pg_advisory_xact_lock(726225, hashtext(p_reviewer_id::text));
  insert into public.review_code_meaning (project_id, code, meaning, reviewer_id, created_by)
  select v_project, p.code, p.meaning, p_reviewer_id, auth.uid()
  from (
    select distinct on (m.code) m.code, m.meaning from public.review_code_meaning m
    where m.project_id = v_project and m.reviewer_id is null
    order by m.code, m.seq desc
  ) p
  where not exists (
    select 1 from public.review_code_meaning x
    where x.reviewer_id = p_reviewer_id and x.code = p.code)
  order by p.code;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function public.start_reviewer_codes from public, anon;
grant execute on function public.start_reviewer_codes to authenticated;

-- 5. Each return with its code, its file's reviewer and the meaning for that reviewer. ----------

create view public.review_return_state with (security_invoker = true) as
select r.id as return_id, r.project_id, r.submission_id, r.document_id, r.returned_on,
  r.created_at, k.code, k.reviewer_id,
  public.review_code_meaning_for(r.project_id, k.reviewer_id, k.code) as meaning
from public.review_return r
cross join lateral (
  select coalesce((
      select c.code from public.review_return_code c
      where c.return_id = r.id order by c.seq desc limit 1), r.review_code) as code,
    (select f.reviewer_id from public.review_file_reviewer f
     where f.document_id = r.document_id order by f.seq desc limit 1) as reviewer_id
) k;
grant select on public.review_return_state to authenticated;

-- 6. The register and the durations read each code through the table of its file's reviewer. ----

create or replace view public.register_entry_state with (security_invoker = true) as
with cur as (
  select e.*, d.index_label, last.kind as last_event, dep.occurred_on as deposited_on,
    ret.id as return_id, ret.document_id as return_document_id, ret.review_code as return_code,
    ret.meaning as return_meaning,
    coalesce(srt.to_sort, 0) as to_sort, coalesce(srt.rework, 0) as rework,
    ret.submission_id as return_submission_id, ret.reviewer_id as return_reviewer_id
  from public.register_entry e
  -- The current index is the latest one drafted.
  left join lateral (
    select v.index_label from public.register_index_event v
    where v.entry_id = e.id and v.kind = 'drafted' order by v.seq desc limit 1
  ) d on true
  left join lateral (
    select v.kind from public.register_index_event v
    where v.entry_id = e.id and v.index_label = d.index_label order by v.seq desc limit 1
  ) last on true
  left join lateral (
    select v.occurred_on from public.register_index_event v
    where v.entry_id = e.id and v.index_label = d.index_label and v.kind = 'deposited'
    order by v.seq desc limit 1
  ) dep on true
  -- The return that decides for the current index: an index may be returned by several files
  -- (one per reviewer), and the file received last is the one read. When its code is not read,
  -- the index waits for that code, whatever the earlier files said.
  -- R99: the deciding file is chosen first; its code then reads through the table of its own
  -- reviewer (the project's when none is recorded), computed once.
  left join lateral (
    select d1.id, d1.document_id, d1.submission_id, k.code as review_code, k.reviewer_id,
      public.review_code_meaning_for(e.project_id, k.reviewer_id, k.code) as meaning
    from (
      select r.id, r.document_id, r.submission_id, r.review_code
      from public.submission s
      join public.review_return r on r.submission_id = s.id
      where s.project_id = e.project_id and s.document_code = e.code
        and s.revision = d.index_label
      order by coalesce(r.returned_on, (r.created_at at time zone 'UTC')::date) desc,
        r.created_at desc, r.id desc
      limit 1
    ) d1
    cross join lateral (
      select coalesce((
          select c.code from public.review_return_code c
          where c.return_id = d1.id order by c.seq desc limit 1), d1.review_code) as code,
        (select f.reviewer_id from public.review_file_reviewer f
         where f.document_id = d1.document_id order by f.seq desc limit 1) as reviewer_id
    ) k
  ) ret on true
  left join lateral (
    select count(*) filter (where x.action = 'to_sort') as to_sort,
      -- A remark that names a document the file is not attached to is never sent to the design
      -- office: sorted as rework, it opens no new index here.
      count(*) filter (where x.action = 'rework' and m.about) as rework
    from public.return_remark m
    join public.remark_sort_state x on x.comment_id = m.comment_id
    -- The remarks of every file returned for the index.
    where m.submission_id = ret.submission_id
  ) srt on true
),
stepped as (
  select cur.*,
    case
      when index_label is null then 'drafting'
      when last_event in ('verification_returned', 'approval_returned') then 'drafting'
      when last_event = 'drafted' then 'verification'
      when last_event = 'verified' then 'approval'
      when last_event = 'approved' then 'deposit'
      when return_id is null then 'visa'
      when to_sort > 0 then 'sort'
      when rework > 0 or return_meaning in ('resubmit', 'refused') then 'drafting'
      -- A visa without remarks to rework ends the cycle of the entry once its code reads as
      -- accepted. A return imported without its code waits at `code` for a person to enter it.
      when return_meaning = 'accepted' then 'done'
      else 'code'
    end as step
  from cur
)
select s.id as entry_id, s.project_id, s.work_package_id, s.code, s.title, s.kind, s.planned_on,
  s.planned_source, s.created_at,
  s.index_label, s.last_event, s.step,
  case s.step
    when 'drafting' then 'design_office'
    when 'visa' then 'project_manager'
    when 'done' then null
    else 'us'
  end as holder,
  -- Drafting the index after a returned one.
  (s.step = 'drafting' and s.return_id is not null) as next_index,
  s.deposited_on, s.return_document_id, s.to_sort,
  -- The register status: the client's decision as its latest return's code states it.
  case
    when latest.id is null then 'to_do'
    when latest.return_id is null then 'in_progress'
    when public.review_code_meaning_for(s.project_id, latest.reviewer_id, latest.review_code) = 'accepted'
      then 'validated'
    else 'in_progress'
  end::public.register_status as derived_status,
  case
    when latest.id is null then 'no_submission'
    when latest.return_id is null then 'awaiting_return'
    when latest.review_code is null then 'no_code'
    else coalesce(public.review_code_meaning_for(s.project_id, latest.reviewer_id, latest.review_code)::text,
      'code_not_mapped')
  end as derived_reason,
  latest.revision as latest_revision,
  latest.review_code as latest_code,
  rec.status as recorded_status,
  rec.reason as recorded_reason,
  rec.created_by as recorded_by,
  pin.position as pinned_position,
  pin.reason as pin_reason,
  pin.created_by as pinned_by,
  -- Ranking criterion 4: rework remarks on the latest returned revision.
  rw.rework as open_rework,
  -- The return of the current index: its file may be the return of other documents too.
  s.return_id,
  -- The files returned for the current index, and those whose remarks to rework are not sent.
  coalesce(files.returns, 0) as return_count,
  coalesce(files.to_send, 0) as returns_to_send,
  -- R99: the reviewer of the deciding file and of the latest index's deciding file.
  s.return_reviewer_id,
  latest.reviewer_id as latest_reviewer_id
from stepped s
-- Natural order of indices: shorter first (B before AA, 9 before 10), then the text.
left join lateral (
  select x.id, x.revision, r.id as return_id,
    coalesce(entered.code, r.review_code) as review_code,
    (select f.reviewer_id from public.review_file_reviewer f
     where f.document_id = r.document_id order by f.seq desc limit 1) as reviewer_id
  from public.submission x
  left join public.review_return r on r.submission_id = x.id
  left join lateral (
    select c.code from public.review_return_code c
    where c.return_id = r.id order by c.seq desc limit 1
  ) entered on true
  where x.project_id = s.project_id and x.document_code = s.code
  -- Of the latest index, the return that decides (the file received last, as above).
  order by char_length(x.revision) desc, x.revision collate "C" desc,
    coalesce(r.returned_on, (r.created_at at time zone 'UTC')::date) desc,
    r.created_at desc, r.id desc
  limit 1
) latest on true
left join lateral (
  select x.id as submission_id from public.submission x
  join public.review_return r on r.submission_id = x.id
  where x.project_id = s.project_id and x.document_code = s.code
  order by char_length(x.revision) desc, x.revision collate "C" desc limit 1
) returned on true
left join lateral (
  select count(*) as rework from public.return_remark m
  join public.remark_sort_state x on x.comment_id = m.comment_id
  where m.submission_id = returned.submission_id and m.about and x.action = 'rework'
) rw on true
left join lateral (
  select r.status, r.reason, r.created_by from public.register_status_record r
  where r.entry_id = s.id order by r.seq desc limit 1
) rec on true
left join lateral (
  select p.position, p.reason, p.created_by from public.register_pin p
  where p.entry_id = s.id order by p.seq desc limit 1
) pin on true
left join lateral (
  select count(*)::integer as returns,
    (count(*) filter (where not exists (
      select 1 from public.rework_package k
      where k.entry_id = s.id and k.return_document_id = r.document_id
    )))::integer as to_send
  from public.review_return r where r.submission_id = s.return_submission_id
) files on true;

create or replace function public.duration_observation_rows(p_project_id uuid, p_today date)
returns setof duration_observation
language sql
stable security definer
set search_path = ''
as $$
  with deposits as (
    select distinct on (ev.entry_id, ev.index_label) ev.entry_id, ev.index_label,
      ev.occurred_on, ev.seq
    from public.register_index_event ev
    where ev.project_id = p_project_id and ev.kind = 'deposited'
    order by ev.entry_id, ev.index_label, ev.seq desc
  ),
  -- The project's states once (the view is costly per row).
  states as materialized (
    select st.entry_id,
      coalesce(st.recorded_status, st.derived_status)::text = 'validated' as validated
    from public.register_entry_state st where st.project_id = p_project_id
  ),
  d0 as (
    select dp.entry_id, dp.occurred_on, dp.seq, e.work_package_id, e.kind,
      rr.id as return_id, rr.returned_on,
      public.review_code_meaning_for(p_project_id, rr.reviewer_id, rr.review_code)::text
        as meaning,
      coalesce(st.validated, false) as validated
    from deposits dp
    join public.register_entry e on e.id = dp.entry_id and e.project_id = p_project_id
    left join public.submission s on s.project_id = p_project_id and s.document_code = e.code
      and s.revision = dp.index_label
    -- Several files may return one index: the review ends with the file received last, and
    -- reads as that file's code and its own date (none when that file is not dated: its code is
    -- never paired with the date of another reviewer's file). The code is the one the register
    -- reads: the code a person entered for the return, when one was.
    left join lateral (
      select r.id, coalesce(entered.code, r.review_code) as review_code, r.returned_on,
        (select f.reviewer_id from public.review_file_reviewer f
         where f.document_id = r.document_id order by f.seq desc limit 1) as reviewer_id
      from public.review_return r
      left join lateral (
        select c.code from public.review_return_code c
        where c.return_id = r.id order by c.seq desc limit 1
      ) entered on true
      where r.submission_id = s.id
      order by coalesce(r.returned_on, (r.created_at at time zone 'UTC')::date) desc,
        r.created_at desc, r.id desc
      limit 1
    ) rr on true
    left join states st on st.entry_id = dp.entry_id
  ),
  d as (
    select d0.*,
      lead(d0.seq) over w as next_seq,
      lead(d0.occurred_on) over w as next_on,
      -- The first accepted return, by deposit order.
      min(d0.seq) filter (where d0.meaning = 'accepted')
        over (partition by d0.entry_id) as accepted_seq,
      last_value(d0.meaning) over (w rows between unbounded preceding and unbounded following)
        as last_meaning
    from d0
    window w as (partition by d0.entry_id order by d0.seq)
  ),
  entries as (
    select d.entry_id, d.work_package_id, d.kind, bool_or(d.validated) as validated,
      min(d.occurred_on) as first_on,
      count(*)::integer as deposits,
      count(*) filter (where d.seq <= coalesce(d.accepted_seq, d.seq))::integer
        as up_to_accepted,
      max(coalesce(d.returned_on, d.occurred_on))
        filter (where d.seq <= coalesce(d.accepted_seq, d.seq)) as up_to_accepted_on,
      min(d.last_meaning) as last_meaning
    from d group by d.entry_id, d.work_package_id, d.kind
  )
  -- 1. The client's review delay.
  select 'client_review'::public.project_duration, d.work_package_id, d.kind, d.occurred_on,
    d.returned_on, d.returned_on - d.occurred_on, true, d.returned_on < d.occurred_on, d.entry_id
  from d where d.returned_on is not null
  union all
  select 'client_review', d.work_package_id, d.kind, d.occurred_on, null,
    p_today - d.occurred_on, false, false, d.entry_id
  from d where d.return_id is null and d.next_seq is null and not d.validated
    and d.occurred_on <= p_today
  union all
  -- 2. The time to reply to a return: to the next index's deposit.
  select 'reply_time', d.work_package_id, d.kind, d.returned_on, d.next_on,
    d.next_on - d.returned_on, true, d.next_on < d.returned_on, d.entry_id
  from d where d.returned_on is not null and d.next_seq is not null
  union all
  select 'reply_time', d.work_package_id, d.kind, d.returned_on, null,
    p_today - d.returned_on, false, false, d.entry_id
  from d where d.returned_on is not null and d.next_seq is null and not d.validated
    and d.meaning is distinct from 'accepted' and d.returned_on <= p_today
  union all
  -- 3. Review cycles: indices deposited up to the first accepted return (all of them when the
  -- entry was validated without one, by a person's recorded status).
  select 'review_cycles', en.work_package_id, en.kind, en.first_on, en.up_to_accepted_on,
    en.up_to_accepted, true, false, en.entry_id
  from entries en where en.validated
  union all
  -- Open: the indices so far, plus the one a refused or resubmit return calls for.
  select 'review_cycles', en.work_package_id, en.kind, en.first_on, null,
    en.deposits + case when en.last_meaning in ('resubmit', 'refused') then 1 else 0 end,
    false, false, en.entry_id
  from entries en where not en.validated;
$$;
