-- R6 (step 40 of docs/PLAN-v3.md, with a trade on each work package): work packages, piece kinds,
-- the contract baseline on two time axes (effective date X, recording date T), the order of
-- precedence, and an optional work package on remarks, submissions, deliverables and requirements.
--
-- No row of assessment, citation, requirement*, rule_check or check_* is rewritten. Specifications
-- become `cctp` pieces of the baseline, effective from their import date. A document linked to no
-- work package is common to all of them (decision to revisit in R11, see docs/ROADMAP.md).

create type public.trade as enum (
  'hvac', 'smoke_control', 'electrical_power', 'low_current', 'sprinkler', 'piping', 'other'
);
create type public.piece_kind as enum (
  'cctp', 'ccap', 'dpgf', 'drawing', 'schedule', 'technical_note', 'meeting_minutes',
  'change_order', 'document_list', 'other'
);
create type public.fragment_phase as enum (
  'contract', 'change_order', 'execution', 'review', 'site_meeting'
);
create type public.baseline_origin as enum ('human', 'migration');

-- Fragments come from specifications only so far: they all take the phase `contract`.
do $$
begin
  if exists (
    select 1 from public.fragment f join public.document d on d.id = f.document_id
    where d.type <> 'specification'
  ) then
    raise exception 'a fragment belongs to a document that is not a specification';
  end if;
end;
$$;

-- 1. Documents: piece kind and phase.
alter table public.document
  add column piece_kind public.piece_kind,
  add column piece_kind_label text check (char_length(btrim(piece_kind_label)) between 1 and 200),
  add column phase public.fragment_phase;
update public.document set piece_kind = 'cctp', phase = 'contract' where type = 'specification';
update public.document set phase = 'review' where type <> 'specification';
alter table public.document
  -- Comment sources are inserted by functions that name no phase.
  alter column phase set default 'review',
  alter column phase set not null,
  add check ((piece_kind = 'other') = (piece_kind_label is not null)),
  add check ((piece_kind = 'change_order') = (phase = 'change_order')),
  -- R6: every specification is a piece and only specifications are; R15 loosens both.
  add check ((type = 'specification') = (piece_kind is not null)),
  add check ((type = 'specification') = (phase in ('contract', 'change_order'))),
  add unique (id, project_id, phase),
  add unique (id, project_id, piece_kind);

-- Kind and phase are set once: access rules of R11 key on them.
create trigger document_refuse_update_kind
before update of type, piece_kind, piece_kind_label, phase on public.document
for each row execute function public.refuse_update();

-- A fragment cannot disagree with its document's phase. Constant default: no table rewrite.
alter table public.fragment
  add column phase public.fragment_phase not null default 'contract',
  add foreign key (document_id, project_id, phase)
    references public.document (id, project_id, phase) on delete cascade;

-- Lets a guarded table change only the columns named as trigger arguments.
create function public.refuse_update_except() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - tg_argv) <> (to_jsonb(old) - tg_argv) then
    raise exception '% is insert-only except %', tg_table_name, array_to_string(tg_argv, ', ')
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
revoke execute on function public.refuse_update_except from public, anon;

-- 2. Work packages. Code and trade never change; the name may be corrected; none is deleted.
create table public.work_package (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  code text not null check (char_length(btrim(code)) between 1 and 50),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  trade public.trade not null,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (project_id, code),
  unique (id, project_id)
);
create trigger work_package_refuse_update before update on public.work_package
for each row execute function public.refuse_update_except('name');
create trigger work_package_refuse_delete before delete on public.work_package
for each row execute function public.refuse_delete();
create trigger work_package_refuse_truncate before truncate on public.work_package
for each statement execute function public.refuse_truncate();

-- Insert-only: under "no link = common to all", removing a link would widen what R11 shows.
create table public.document_work_package (
  id uuid not null default gen_random_uuid() unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  work_package_id uuid not null,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (document_id, work_package_id),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  foreign key (work_package_id, project_id) references public.work_package (id, project_id)
    on delete cascade
);
create index document_work_package_wp_idx on public.document_work_package (work_package_id);

-- 3. Contract baseline: one inserted row per decision, on both time axes. A corrected date or a
-- withdrawal is a new row that supersedes the previous one; the chain of a document is linear.
create table public.baseline_entry (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  -- Change orders get no row: R35 derives them from their status rows.
  phase public.fragment_phase not null default 'contract' check (phase = 'contract'),
  in_baseline boolean not null,
  -- Valid time X: from when the piece binds.
  effective_on date,
  supersedes_id uuid,
  reason text check (char_length(btrim(reason)) between 1 and 2000),
  origin public.baseline_origin not null default 'human',
  -- Transaction time T, set by the trigger below, never by the caller.
  recorded_by uuid references auth.users (id) on delete set null,
  recorded_at timestamptz not null default now(),
  foreign key (document_id, project_id, phase)
    references public.document (id, project_id, phase) on delete cascade,
  -- The superseded row is one of the same document.
  foreign key (supersedes_id, document_id) references public.baseline_entry (id, document_id)
    on delete cascade,
  check (in_baseline = (effective_on is not null)),
  check ((origin = 'migration') = (recorded_by is null)),
  unique (id, document_id),
  unique (supersedes_id)
);
create unique index baseline_entry_root_idx on public.baseline_entry (document_id)
  where supersedes_id is null;
create index baseline_entry_document_idx on public.baseline_entry (document_id, seq desc);

-- Existing specifications, effective from their import date and recorded at it: recording them
-- at migration time would make every v2 assessment look older than its baseline.
insert into public.baseline_entry (project_id, document_id, in_baseline, effective_on, origin,
  recorded_by, recorded_at)
select d.project_id, d.id, true, (d.imported_at at time zone 'UTC')::date, 'migration', null,
  d.imported_at
from public.document d
where d.phase = 'contract'
order by d.imported_at, d.id;

-- From now on, T and its author are the database's: a caller cannot backdate a decision.
create function public.baseline_entry_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.recorded_at := now();
  new.recorded_by := auth.uid();
  new.origin := 'human';
  return new;
end;
$$;
create trigger baseline_entry_stamp before insert on public.baseline_entry
for each row execute function public.baseline_entry_stamp();
create trigger baseline_entry_refuse_update before update on public.baseline_entry
for each row execute function public.refuse_update();
create trigger baseline_entry_refuse_delete before delete on public.baseline_entry
for each row execute function public.refuse_delete();
create trigger baseline_entry_refuse_truncate before truncate on public.baseline_entry
for each statement execute function public.refuse_truncate();

-- A contract piece enters the baseline when it is imported, effective from that day, in the
-- import's transaction, whatever the write path.
create function public.document_enters_baseline() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.baseline_entry (project_id, document_id, in_baseline, effective_on)
  values (new.project_id, new.id, true, (new.imported_at at time zone 'UTC')::date);
  return null;
end;
$$;
create trigger document_enters_baseline after insert on public.document
for each row when (new.phase = 'contract')
execute function public.document_enters_baseline();
revoke execute on function public.baseline_entry_stamp, public.document_enters_baseline
  from public, anon;

/**
 * The pieces in the baseline at effective date X, as recorded at T: per document, the latest row
 * recorded by T, kept if it is in the baseline from X or earlier. R35 replaces it with the same
 * signature and adds accepted change orders.
 */
create function public.baseline_in_force(
  p_project_id uuid,
  p_effective_on date default current_date,
  p_recorded_at timestamptz default now()
) returns table (
  document_id uuid, piece_kind public.piece_kind, effective_on date, entry_id uuid
)
language sql stable security invoker set search_path = '' as $$
  select d.id, d.piece_kind, e.effective_on, e.id
  from public.document d
  join lateral (
    select b.id, b.in_baseline, b.effective_on from public.baseline_entry b
    where b.document_id = d.id and b.recorded_at <= p_recorded_at
    order by b.seq desc limit 1
  ) e on true
  where d.project_id = p_project_id and e.in_baseline and e.effective_on <= p_effective_on
  order by e.effective_on, d.imported_at;
$$;

-- 4. Order of precedence between pieces: the latest row per project is in force. Transaction
-- time only.
create table public.precedence_order (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  note text check (char_length(btrim(note)) between 1 and 2000),
  -- Optional citation of the clause that states the order (usually in the CCAP).
  citation_fragment_id uuid,
  citation_passage text check (btrim(citation_passage) <> '' and char_length(citation_passage) <= 4000),
  recorded_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  recorded_at timestamptz not null default now(),
  foreign key (citation_fragment_id, project_id) references public.fragment (id, project_id),
  check ((citation_fragment_id is null) = (citation_passage is null)),
  unique (id, project_id)
);

create table public.precedence_rank (
  order_id uuid not null,
  project_id uuid not null references public.project (id) on delete cascade,
  rank integer not null check (rank > 0),
  piece_kind public.piece_kind not null,
  -- Null: every piece of the kind; otherwise one piece, of that kind.
  document_id uuid,
  primary key (order_id, rank),
  foreign key (order_id, project_id) references public.precedence_order (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id, piece_kind)
    references public.document (id, project_id, piece_kind) on delete cascade,
  unique nulls not distinct (order_id, piece_kind, document_id)
);

create function public.precedence_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.recorded_at := now();
  new.recorded_by := auth.uid();
  if new.citation_fragment_id is not null and not exists (
    select 1 from public.fragment f
    where f.id = new.citation_fragment_id and f.project_id = new.project_id
      and strpos(f.text, new.citation_passage) > 0
  ) then
    raise exception 'citation passage is not an exact substring of fragment %',
      new.citation_fragment_id using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger precedence_stamp before insert on public.precedence_order
for each row execute function public.precedence_stamp();
revoke execute on function public.precedence_stamp from public, anon;

create trigger precedence_order_refuse_update before update on public.precedence_order
for each row execute function public.refuse_update();
create trigger precedence_order_refuse_delete before delete on public.precedence_order
for each row execute function public.refuse_delete();
create trigger precedence_order_refuse_truncate before truncate on public.precedence_order
for each statement execute function public.refuse_truncate();
create trigger precedence_rank_refuse_update before update on public.precedence_rank
for each row execute function public.refuse_update();
create trigger precedence_rank_refuse_delete before delete on public.precedence_rank
for each row execute function public.refuse_delete();
create trigger precedence_rank_refuse_truncate before truncate on public.precedence_rank
for each statement execute function public.refuse_truncate();
create trigger document_work_package_refuse_update before update on public.document_work_package
for each row execute function public.refuse_update();
create trigger document_work_package_refuse_delete before delete on public.document_work_package
for each row execute function public.refuse_delete();
create trigger document_work_package_refuse_truncate before truncate
on public.document_work_package for each statement execute function public.refuse_truncate();

-- 5. An optional work package on remarks, submissions, deliverables and requirements. The insert-
-- only guards now let this one column change, through set_work_package().
alter table public.comment add column work_package_id uuid,
  add foreign key (work_package_id, project_id) references public.work_package (id, project_id);
alter table public.submission add column work_package_id uuid,
  add foreign key (work_package_id, project_id) references public.work_package (id, project_id);
alter table public.deliverable add column work_package_id uuid,
  add foreign key (work_package_id, project_id) references public.work_package (id, project_id);
alter table public.requirement add column work_package_id uuid,
  add foreign key (work_package_id, project_id) references public.work_package (id, project_id);

drop trigger submission_refuse_update on public.submission;
create trigger submission_refuse_update before update on public.submission
for each row execute function public.refuse_update_except('work_package_id');
drop trigger deliverable_refuse_update on public.deliverable;
create trigger deliverable_refuse_update before update on public.deliverable
for each row execute function public.refuse_update_except('work_package_id');
drop trigger requirement_refuse_update on public.requirement;
create trigger requirement_refuse_update before update on public.requirement
for each row execute function public.refuse_update_except('work_package_id');

-- 6. Audit trail: every decision of this step is an event; T is read there, not on screens.
create trigger audit after insert or update on public.work_package
for each row execute function public.audit_row();
create trigger audit after insert on public.document_work_package
for each row execute function public.audit_row();
create trigger audit after insert on public.baseline_entry
for each row execute function public.audit_row();
create trigger audit after insert on public.precedence_order
for each row execute function public.audit_row();
create trigger audit_work_package after update of work_package_id on public.comment
for each row when (old.work_package_id is distinct from new.work_package_id)
execute function public.audit_row();
create trigger audit_work_package after update of work_package_id on public.submission
for each row when (old.work_package_id is distinct from new.work_package_id)
execute function public.audit_row();
create trigger audit_work_package after update of work_package_id on public.deliverable
for each row when (old.work_package_id is distinct from new.work_package_id)
execute function public.audit_row();
create trigger audit_work_package after update of work_package_id on public.requirement
for each row when (old.work_package_id is distinct from new.work_package_id)
execute function public.audit_row();

-- 7. Privileges: members read; writes go through the functions below. No predicate is wider
-- than is_member, and every read function runs with the caller's rights: R11 only narrows.
revoke all on public.work_package, public.document_work_package, public.baseline_entry,
  public.precedence_order, public.precedence_rank from anon, authenticated;
grant select on public.work_package, public.document_work_package, public.baseline_entry,
  public.precedence_order, public.precedence_rank to authenticated;
alter table public.work_package enable row level security;
alter table public.document_work_package enable row level security;
alter table public.baseline_entry enable row level security;
alter table public.precedence_order enable row level security;
alter table public.precedence_rank enable row level security;
create policy work_package_select on public.work_package for select to authenticated
  using (public.is_member(project_id));
create policy document_work_package_select on public.document_work_package for select
  to authenticated using (public.is_member(project_id));
create policy baseline_entry_select on public.baseline_entry for select to authenticated
  using (public.is_member(project_id));
create policy precedence_order_select on public.precedence_order for select to authenticated
  using (public.is_member(project_id));
create policy precedence_rank_select on public.precedence_rank for select to authenticated
  using (public.is_member(project_id));

-- 8. Write paths.
create function public.create_work_package(
  p_project_id uuid, p_code text, p_name text, p_trade public.trade
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_role(p_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  insert into public.work_package (project_id, code, name, trade)
  values (p_project_id, btrim(p_code), btrim(p_name), p_trade)
  returning id into v_id;
  return v_id;
end;
$$;

create function public.rename_work_package(p_work_package_id uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_role(
    (select w.project_id from public.work_package w where w.id = p_work_package_id),
    array['administrator', 'change_manager']::public.project_role[]);
  update public.work_package set name = btrim(p_name) where id = p_work_package_id;
end;
$$;

create function public.link_document_work_package(p_document_id uuid, p_work_package_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid := (select d.project_id from public.document d where d.id = p_document_id);
begin
  perform public.require_role(v_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  -- The composite keys refuse a work package of another project.
  insert into public.document_work_package (project_id, document_id, work_package_id)
  values (v_project_id, p_document_id, p_work_package_id)
  on conflict do nothing;
end;
$$;

/** Sets or changes the work package of a remark, submission, deliverable or requirement. */
create function public.set_work_package(p_table text, p_row_id uuid, p_work_package_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
begin
  if p_table is null or p_table not in ('comment', 'submission', 'deliverable', 'requirement') then
    raise exception 'no work package on %', p_table using errcode = 'invalid_parameter_value';
  end if;
  execute format('select project_id from public.%I where id = $1', p_table)
    into v_project_id using p_row_id;
  perform public.require_role(v_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  execute format('update public.%I set work_package_id = $1 where id = $2', p_table)
    using p_work_package_id, p_row_id;
end;
$$;

/**
 * A new decision on a piece of the baseline: a corrected effective date, a withdrawal
 * (p_in_baseline false) or a return. It supersedes the latest row of the document.
 */
create function public.record_baseline_entry(
  p_document_id uuid, p_in_baseline boolean, p_effective_on date, p_reason text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid := (
    select d.project_id from public.document d where d.id = p_document_id and d.phase = 'contract'
  );
  v_id uuid;
begin
  perform public.require_role(v_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  if p_in_baseline is null or (p_in_baseline and p_effective_on is null) then
    raise exception 'a piece in the baseline has an effective date'
      using errcode = 'invalid_parameter_value';
  end if;
  insert into public.baseline_entry (project_id, document_id, in_baseline, effective_on,
    supersedes_id, reason)
  values (v_project_id, p_document_id, p_in_baseline,
    case when p_in_baseline then p_effective_on end,
    (select b.id from public.baseline_entry b where b.document_id = p_document_id
     order by b.seq desc limit 1),
    nullif(btrim(p_reason), ''))
  returning id into v_id;
  return v_id;
end;
$$;

/** A new order of precedence: p_ranks is [{"piece_kind": .., "document_id": ..?}, ...], first
 * binds most. */
create function public.record_precedence_order(
  p_project_id uuid, p_ranks jsonb, p_note text default null,
  p_citation_fragment_id uuid default null, p_citation_passage text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_role(p_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  if jsonb_typeof(p_ranks) is distinct from 'array' or jsonb_array_length(p_ranks) = 0 then
    raise exception 'an order of precedence ranks at least one piece'
      using errcode = 'invalid_parameter_value';
  end if;
  insert into public.precedence_order (project_id, note, citation_fragment_id, citation_passage)
  values (p_project_id, nullif(btrim(p_note), ''), p_citation_fragment_id, p_citation_passage)
  returning id into v_id;
  insert into public.precedence_rank (order_id, project_id, rank, piece_kind, document_id)
  select v_id, p_project_id, r.ordinality::integer, (r.value ->> 'piece_kind')::public.piece_kind,
    (r.value ->> 'document_id')::uuid
  from jsonb_array_elements(p_ranks) with ordinality r;
  return v_id;
end;
$$;

-- 9. Specification import: writes the piece kind and the phase; the baseline row follows from the
-- trigger above, in the same transaction.
drop function public.import_specification(uuid, text, text, text, jsonb);
create function public.import_specification(
  p_project_id uuid,
  p_file_name text,
  p_sha256 text,
  p_storage_path text,
  p_fragments jsonb,
  p_piece_kind public.piece_kind default 'cctp',
  p_piece_kind_label text default null
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_document_id uuid;
  v_phase public.fragment_phase :=
    case when p_piece_kind = 'change_order' then 'change_order' else 'contract' end;
begin
  insert into public.document (project_id, type, file_name, sha256, storage_path, piece_kind,
    piece_kind_label, phase)
  values (p_project_id, 'specification', p_file_name, p_sha256, p_storage_path, p_piece_kind,
    p_piece_kind_label, v_phase)
  returning id into v_document_id;
  insert into public.fragment (project_id, document_id, ordinal, section_path, article, page, text,
    phase)
  select p_project_id, v_document_id, f.ordinal, coalesce(f.section_path, '{}'), f.article,
    f.page, f.text, v_phase
  from jsonb_to_recordset(p_fragments)
    as f(ordinal integer, section_path text[], article text, page integer, text text);
  return v_document_id;
end;
$$;

revoke execute on function public.baseline_in_force, public.create_work_package,
  public.rename_work_package, public.link_document_work_package, public.set_work_package,
  public.record_baseline_entry, public.record_precedence_order, public.import_specification
  from public, anon;
grant execute on function public.baseline_in_force, public.create_work_package,
  public.rename_work_package, public.link_document_work_package, public.set_work_package,
  public.record_baseline_entry, public.record_precedence_order, public.import_specification
  to authenticated;
