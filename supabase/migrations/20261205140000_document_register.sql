-- R10 (step 41 of docs/PLAN-v3.md, first half, extended by docs/ROADMAP.md): the document register.
-- An entry is a document a work package must produce, linked to the revision chains of v1 by its
-- code. Each index (A, B...) goes through drafting (design office), verification (our checker),
-- approval (our approver, not the checker), deposit on the project manager's GED, visa (the
-- project manager's return, imported) and the sort of its remarks (us). Every decision is an
-- inserted row; the holder, the step and the register status are derived from them, never typed.
-- The sort of a remark (reply_only, rework) is a third field beside technical merit and contract
-- status (invariant 4): its own table, never a column of the assessment.
--
-- Error codes as in step 24: 42501 role missing, AR002 one person holding two stages of one
-- index, AR005 wrong step.

create type public.register_kind as enum (
  'drawing', 'calculation_note', 'datasheet', 'method_statement', 'other'
);
create type public.review_meaning as enum ('accepted', 'resubmit', 'refused');
create type public.register_status as enum ('to_do', 'in_progress', 'validated');
create type public.index_event_kind as enum (
  'drafted', 'verified', 'verification_returned', 'approved', 'approval_returned', 'deposited'
);
create type public.remark_action as enum ('reply_only', 'rework');
create type public.remark_sort_origin as enum ('model', 'human');

/** A code or an index as the chains store them: trimmed, NFC, no control character, bounded. */
create function public.clean_label(p text, p_max integer) returns boolean
language sql immutable set search_path = '' as $$
  select p = btrim(p) and p is nfc normalized and char_length(p) between 1 and p_max
    and p !~ '[[:cntrl:]]';
$$;

-- 1. Entries. Insert-only: a wrong entry stays readable, a corrected one is a new code.
create table public.register_entry (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  work_package_id uuid,
  code text not null check (public.clean_label(code, 200)),
  title text not null check (char_length(btrim(title)) between 1 and 500),
  kind public.register_kind not null,
  planned_on date,
  -- Decision D5: where the planned date comes from.
  planned_source text check (planned_source in ('entered', 'imported')),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (work_package_id, project_id) references public.work_package (id, project_id),
  check ((planned_on is null) = (planned_source is null)),
  unique (project_id, code),
  unique (id, project_id)
);

-- 2. The project's own review codes: the latest row of a code is its meaning.
create table public.review_code_meaning (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  code text not null check (public.clean_label(code, 50)),
  meaning public.review_meaning not null,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index review_code_meaning_idx on public.review_code_meaning (project_id, code, seq desc);

-- 3. A status a person records with its reason (a document validated in a meeting); it wins over
-- the derived status, which stays shown. A null status withdraws the previous record.
create table public.register_status_record (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  entry_id uuid not null,
  status public.register_status,
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade
);
create index register_status_record_idx on public.register_status_record (entry_id, seq desc);

-- 4. Ranking criterion 1 (decision D7): pinned by a person, in the order set, with the reason. A
-- null position unpins.
create table public.register_pin (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  entry_id uuid not null,
  position integer check (position between 1 and 10000),
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade
);
create index register_pin_idx on public.register_pin (entry_id, seq desc);

-- 5. The lifecycle of an index, one row per act. Written only by record_index_event().
create table public.register_index_event (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  entry_id uuid not null,
  index_label text not null check (public.clean_label(index_label, 50)),
  kind public.index_event_kind not null,
  -- The deposit date on the project manager's GED, as the person states it.
  occurred_on date,
  reason text check (char_length(reason) <= 2000),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  check ((kind = 'deposited') = (occurred_on is not null)),
  check (kind not in ('verification_returned', 'approval_returned')
    or (reason is not null and btrim(reason) <> ''))
);
create index register_index_event_idx on public.register_index_event (entry_id, seq desc);

-- 6. The sort of a remark at intake. A model row is a proposal; only a person's row sets the
-- action (invariant 3), and only through sort_remarks().
create table public.remark_sort (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  comment_id uuid not null,
  action public.remark_action not null,
  origin public.remark_sort_origin not null,
  author_id uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (comment_id, project_id) references public.comment (id, project_id)
    on delete cascade,
  check ((origin = 'human') = (author_id is not null))
);
create index remark_sort_idx on public.remark_sort (comment_id, seq desc);

-- A person's row carries the person who is signed in: the service role, which has no user,
-- writes model proposals only.
create function public.remark_sort_author() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.origin = 'human' and new.author_id is distinct from auth.uid() then
    raise exception 'a sort is recorded by the person who makes it'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger remark_sort_author before insert on public.remark_sort
for each row execute function public.remark_sort_author();

-- 7. The column mapping of the project manager's review sheet, set once per project and reused
-- for every later return whose headers match. Latest row wins.
/** {"comment": {"column": "C", "header": "Remarque"}, "author": {...}}: known keys, comment required. */
create function public.review_sheet_columns_valid(p_columns jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_columns) = 'object' and p_columns ? 'comment'
    and not exists (
      select 1 from jsonb_each(p_columns) e
      where e.key not in ('comment', 'reviewedDocument', 'itemMark', 'author')
        or jsonb_typeof(e.value) <> 'object'
        or coalesce(e.value ->> 'column', '') !~ '^[A-Z]{1,3}$'
        or char_length(coalesce(e.value ->> 'header', '')) > 200
    );
$$;

create table public.review_sheet_mapping (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  sheet text not null check (char_length(sheet) between 1 and 31),
  -- {"comment": {"column": "C", "header": "Remarque"}, "author": {...}}: comment required.
  columns jsonb not null check (public.review_sheet_columns_valid(columns)),
  -- The cell that holds the review code of the return, when the sheet has one.
  code_cell text check (code_cell ~ '^[A-Z]{1,3}[1-9][0-9]{0,5}$'),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index review_sheet_mapping_idx on public.review_sheet_mapping (project_id, seq desc);

-- Insert-only, every one of them.
do $$
declare
  t text;
begin
  foreach t in array array['register_entry', 'review_code_meaning', 'register_status_record',
    'register_pin', 'register_index_event', 'remark_sort', 'review_sheet_mapping'] loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
  end loop;
end;
$$;

-- 8. A return may be the project manager's sheet as well as an annotated PDF.
create or replace function public.review_return_of_annotated_pdf() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (
    select 1 from public.document d
    where d.id = new.document_id and d.project_id = new.project_id
      and d.type in ('annotated_pdf', 'review_sheet')
  ) then
    raise exception 'a review return is an annotated PDF or a review sheet of the project'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop function public.import_review_return(uuid, text, text, text, integer, jsonb, jsonb, text,
  text, text, date);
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
  p_type public.document_type default 'annotated_pdf'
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
    v_document_id, p_document_code, p_revision, p_review_code, p_returned_on
  );
  return v_document_id;
end;
$$;
revoke execute on function public.import_review_return from public, anon;
grant execute on function public.import_review_return to authenticated;

-- 9. Derived state. Every reader runs with the caller's rights.

/** The sort of every remark: the latest person's action, else to_sort with the latest proposal. */
create view public.remark_sort_state with (security_invoker = true) as
select c.id as comment_id, c.project_id, c.document_id,
  coalesce(h.action::text, 'to_sort') as action,
  p.action as proposed_action,
  h.author_id as sorted_by,
  h.created_at as sorted_at
from public.comment c
left join lateral (
  select s.action, s.author_id, s.created_at from public.remark_sort s
  where s.comment_id = c.id and s.origin = 'human' order by s.seq desc limit 1
) h on true
left join lateral (
  select s.action from public.remark_sort s
  where s.comment_id = c.id and s.origin = 'model' order by s.seq desc limit 1
) p on true;

/** The meaning a project gives a review code now, null when it is not mapped. */
create function public.review_code_meaning_of(p_project_id uuid, p_code text)
returns public.review_meaning
language sql stable security invoker set search_path = '' as $$
  select m.meaning from public.review_code_meaning m
  where m.project_id = p_project_id and m.code = p_code order by m.seq desc limit 1;
$$;

create view public.register_entry_state with (security_invoker = true) as
with cur as (
  select e.*, d.index_label, last.kind as last_event, dep.occurred_on as deposited_on,
    ret.id as return_id, ret.document_id as return_document_id, ret.review_code as return_code,
    public.review_code_meaning_of(e.project_id, ret.review_code) as return_meaning,
    coalesce(srt.to_sort, 0) as to_sort, coalesce(srt.rework, 0) as rework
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
  left join lateral (
    select r.id, r.document_id, r.review_code from public.submission s
    join public.review_return r on r.submission_id = s.id
    where s.project_id = e.project_id and s.document_code = e.code and s.revision = d.index_label
  ) ret on true
  left join lateral (
    select count(*) filter (where x.action = 'to_sort') as to_sort,
      count(*) filter (where x.action = 'rework') as rework
    from public.remark_sort_state x where x.document_id = ret.document_id
  ) srt on true
),
stepped as (
  select cur.*,
    case
      when index_label is null then 'drafting'
      when last_event in ('verification_returned', 'approval_returned') then 'drafting'
      when last_event = 'drafted' then 'verification'
      when last_event = 'verified' then 'approval'
      when return_id is null and last_event = 'approved' then 'deposit'
      when return_id is null then 'visa'
      when to_sort > 0 then 'sort'
      when rework > 0 or return_meaning in ('resubmit', 'refused') then 'drafting'
      -- A visa without remarks to rework ends the cycle of the entry.
      else 'done'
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
    when public.review_code_meaning_of(s.project_id, latest.review_code) = 'accepted'
      then 'validated'
    else 'in_progress'
  end::public.register_status as derived_status,
  case
    when latest.id is null then 'no_submission'
    when latest.return_id is null then 'awaiting_return'
    when latest.review_code is null then 'no_code'
    else coalesce(public.review_code_meaning_of(s.project_id, latest.review_code)::text,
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
  rw.rework as open_rework
from stepped s
-- Natural order of indices: shorter first (B before AA, 9 before 10), then the text.
left join lateral (
  select x.id, x.revision, r.id as return_id, r.review_code from public.submission x
  left join public.review_return r on r.submission_id = x.id
  where x.project_id = s.project_id and x.document_code = s.code
  order by char_length(x.revision) desc, x.revision collate "C" desc limit 1
) latest on true
left join lateral (
  select r.document_id from public.submission x
  join public.review_return r on r.submission_id = x.id
  where x.project_id = s.project_id and x.document_code = s.code
  order by char_length(x.revision) desc, x.revision collate "C" desc limit 1
) returned on true
left join lateral (
  select count(*) as rework from public.remark_sort_state x
  where x.document_id = returned.document_id and x.action = 'rework'
) rw on true
left join lateral (
  select r.status, r.reason, r.created_by from public.register_status_record r
  where r.entry_id = s.id order by r.seq desc limit 1
) rec on true
left join lateral (
  select p.position, p.reason, p.created_by from public.register_pin p
  where p.entry_id = s.id order by p.seq desc limit 1
) pin on true;

-- 10. Writes.

-- One act of the lifecycle of an index, checked against the step the recorded rows derive.
create function public.record_index_event(
  p_entry_id uuid,
  p_kind public.index_event_kind,
  p_index text default null,
  p_occurred_on date default null,
  p_reason text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.register_entry;
  v_state public.register_entry_state;
  v_index text := btrim(p_index);
  v_expected text;
  v_checker uuid;
  v_id uuid;
begin
  select * into v_entry from public.register_entry e where e.id = p_entry_id;
  perform public.require_role(v_entry.project_id, case
    when p_kind = 'drafted' then array['producer']
    when p_kind in ('verified', 'verification_returned') then array['checker']
    when p_kind in ('approved', 'approval_returned') then array['approver']
    else array['producer', 'change_manager']
  end::public.project_role[]);
  -- One act at a time on an entry.
  perform 1 from public.register_entry e where e.id = p_entry_id for update;
  select * into v_state from public.register_entry_state s where s.entry_id = p_entry_id;

  if p_kind = 'drafted' then
    if v_state.step <> 'drafting' then
      raise exception 'entry % is not awaiting an index', p_entry_id using errcode = 'AR005';
    end if;
    if v_index is null or not public.clean_label(v_index, 50) then
      raise exception 'an index is named' using errcode = 'invalid_parameter_value';
    end if;
    -- An index that left the house never comes back under the same name.
    if exists (
      select 1 from public.register_index_event v
      where v.entry_id = p_entry_id and v.index_label = v_index and v.kind = 'deposited'
    ) or exists (
      select 1 from public.submission s
      where s.project_id = v_entry.project_id and s.document_code = v_entry.code
        and s.revision = v_index
    ) then
      raise exception 'index % of entry % was already deposited', v_index, p_entry_id
        using errcode = 'AR005';
    end if;
  else
    v_index := v_state.index_label;
    v_expected := case
      when p_kind in ('verified', 'verification_returned') then 'verification'
      when p_kind in ('approved', 'approval_returned') then 'approval'
      else 'deposit'
    end;
    if v_state.step is distinct from v_expected then
      raise exception 'entry % is at step %, not ready for %', p_entry_id, v_state.step, p_kind
        using errcode = 'AR005';
    end if;
  end if;

  if p_kind in ('approved', 'approval_returned') then
    select v.author_id into v_checker from public.register_index_event v
    where v.entry_id = p_entry_id and v.index_label = v_index and v.kind = 'verified'
    order by v.seq desc limit 1;
    if auth.uid() = v_checker then
      raise exception 'the checker of an index does not approve it' using errcode = 'AR002';
    end if;
  end if;

  if p_kind = 'deposited' then
    if p_occurred_on is null or p_occurred_on > current_date then
      raise exception 'a deposit has its date, not in the future'
        using errcode = 'invalid_parameter_value';
    end if;
    -- The deposited index joins the revision chain of its code.
    insert into public.submission (project_id, document_code, revision, work_package_id)
    values (v_entry.project_id, v_entry.code, v_index, v_entry.work_package_id)
    on conflict (project_id, document_code, revision) do nothing;
  end if;

  insert into public.register_index_event (project_id, entry_id, index_label, kind, occurred_on,
    reason, author_id)
  values (v_entry.project_id, p_entry_id, v_index, p_kind,
    case when p_kind = 'deposited' then p_occurred_on end, nullif(btrim(p_reason), ''),
    auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** A person sorts one remark or a selection of remarks of one project. */
create function public.sort_remarks(p_comment_ids uuid[], p_action public.remark_action)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_projects uuid[];
  v_count integer;
begin
  select array_agg(distinct c.project_id) into v_projects
  from public.comment c where c.id = any (p_comment_ids);
  if coalesce(cardinality(v_projects), 0) <> 1
     or (select count(*) from public.comment c where c.id = any (p_comment_ids))
        <> cardinality(array(select distinct unnest(p_comment_ids))) then
    raise exception 'remarks of one project' using errcode = 'insufficient_privilege';
  end if;
  perform public.require_role(v_projects[1],
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  insert into public.remark_sort (project_id, comment_id, action, origin, author_id)
  select v_projects[1], c.id, p_action, 'human', auth.uid()
  from public.comment c where c.id = any (p_comment_ids);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 11. Privileges: members read; the rows that settle a step are written by the functions above.
revoke all on public.register_entry, public.review_code_meaning, public.register_status_record,
  public.register_pin, public.register_index_event, public.remark_sort,
  public.review_sheet_mapping, public.register_entry_state, public.remark_sort_state
  from anon, authenticated;
grant select on public.register_entry, public.review_code_meaning, public.register_status_record,
  public.register_pin, public.register_index_event, public.remark_sort,
  public.review_sheet_mapping, public.register_entry_state, public.remark_sort_state
  to authenticated;
grant insert on public.register_entry, public.review_code_meaning, public.register_status_record,
  public.register_pin, public.review_sheet_mapping to authenticated;
-- Not even the service role writes an act of the lifecycle or a person's sort around the checks.
revoke insert, update, delete, truncate on public.register_index_event from service_role;

alter table public.register_entry enable row level security;
alter table public.review_code_meaning enable row level security;
alter table public.register_status_record enable row level security;
alter table public.register_pin enable row level security;
alter table public.register_index_event enable row level security;
alter table public.remark_sort enable row level security;
alter table public.review_sheet_mapping enable row level security;

create policy register_entry_select on public.register_entry for select to authenticated
  using (public.is_member(project_id));
create policy register_entry_insert on public.register_entry for insert to authenticated
  with check (created_by = auth.uid()
    and public.has_role(project_id, array['change_manager', 'producer']::public.project_role[]));
create policy review_code_meaning_select on public.review_code_meaning for select
  to authenticated using (public.is_member(project_id));
create policy review_code_meaning_insert on public.review_code_meaning for insert
  to authenticated with check (created_by = auth.uid()
    and public.has_role(project_id,
      array['administrator', 'change_manager']::public.project_role[]));
create policy register_status_record_select on public.register_status_record for select
  to authenticated using (public.is_member(project_id));
create policy register_status_record_insert on public.register_status_record for insert
  to authenticated with check (created_by = auth.uid()
    and public.has_role(project_id, array['change_manager']::public.project_role[]));
create policy register_pin_select on public.register_pin for select to authenticated
  using (public.is_member(project_id));
create policy register_pin_insert on public.register_pin for insert to authenticated
  with check (created_by = auth.uid()
    and public.has_role(project_id, array['change_manager']::public.project_role[]));
create policy register_index_event_select on public.register_index_event for select
  to authenticated using (public.is_member(project_id));
create policy remark_sort_select on public.remark_sort for select to authenticated
  using (public.is_member(project_id));
create policy review_sheet_mapping_select on public.review_sheet_mapping for select
  to authenticated using (public.is_member(project_id));
create policy review_sheet_mapping_insert on public.review_sheet_mapping for insert
  to authenticated with check (created_by = auth.uid() and public.is_member(project_id));

-- Members read the chains their register is derived from, as they read the remarks.
create policy submission_member_select on public.submission for select to authenticated
  using (public.is_member(project_id));
create policy review_return_member_select on public.review_return for select to authenticated
  using (public.is_member(project_id));

revoke execute on function public.clean_label, public.remark_sort_author,
  public.review_sheet_columns_valid,
  public.review_code_meaning_of, public.record_index_event, public.sort_remarks
  from public, anon;
grant execute on function public.clean_label, public.review_code_meaning_of,
  public.record_index_event, public.sort_remarks to authenticated;
