-- R12a (docs/ROADMAP.md): linked documents and their impacts.
--
-- The register records typed links between its entries (a calculation note `sizes` its schematic
-- and drawings, `specifies_equipment_of` its datasheets...), as inserted rows with their author and
-- date, written by a person (create_entry_link): by hand, or confirming what the template of the
-- entry's deliverable type proposes (the template is computed by the application and writes
-- nothing). A mistaken link is withdrawn by a new row, never deleted.
--   - A new index. When an index of an entry is deposited (R10's `deposited` act, or the design
--     office's index file of R12), every entry linked to it, in either direction, is flagged "to
--     check after <entry> index <index>", with the link. The flag is written in the depositing
--     person's transaction, by that act, and cleared only by a person (checked, or a new index
--     started); nothing of the flagged entry is changed. The flags are "possible", never "required".
--   - A remark. At the sort of a remark of the project manager (R10), the entries linked to the
--     remarked one are its possible impacts: a person keeps or drops each (latest row wins), and
--     the kept ones of the remarks sent travel in the rework package to the design office (R12).
-- Readers: our accounts as the entries at both ends allow (R11). An external design office reads
-- no link, no flag and no decision; it reads the kept impacts of its packages whose impacted entry
-- is in its own scope, and never learns of a linked entry outside it.
--
-- Error codes: 42501 refusal; AR005 wrong step (R10); AR060 a link rule (duplicate, withdrawn,
-- not touching the remarked entry, flag already cleared).

-- 1. Types and tables -----------------------------------------------------------------------------

create type public.entry_link_kind as enum ('sizes', 'represents', 'specifies_equipment_of',
  'refers_to');
create type public.entry_link_origin as enum ('manual', 'template');
create type public.entry_flag_outcome as enum ('checked', 'new_index_started');

create table public.entry_link (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  from_entry_id uuid not null,
  to_entry_id uuid not null,
  kind public.entry_link_kind not null,
  origin public.entry_link_origin not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (from_entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (to_entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  check (from_entry_id <> to_entry_id),
  unique (id, project_id)
);
create index entry_link_from_idx on public.entry_link (from_entry_id);
create index entry_link_to_idx on public.entry_link (to_entry_id);

-- A link withdrawn with its reason. Once.
create table public.entry_link_withdrawal (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  link_id uuid not null unique,
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (link_id, project_id) references public.entry_link (id, project_id)
    on delete cascade
);

-- "To check after <source entry> index <index>": one per link and index of the source.
create table public.entry_flag (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  entry_id uuid not null,
  link_id uuid not null,
  source_entry_id uuid not null,
  source_index_label text not null check (public.clean_label(source_index_label, 50)),
  source_event_id uuid not null references public.register_index_event (id) on delete cascade,
  -- The person whose deposit raised the flag.
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (source_entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (link_id, project_id) references public.entry_link (id, project_id)
    on delete cascade,
  check (entry_id <> source_entry_id),
  unique (link_id, source_entry_id, source_index_label),
  unique (id, project_id)
);
create index entry_flag_entry_idx on public.entry_flag (entry_id, seq desc);

-- A person clears a flag: checked, or a new index of the flagged entry started. Once.
create table public.entry_flag_clearance (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  flag_id uuid not null unique,
  outcome public.entry_flag_outcome not null,
  note text check (note is null or char_length(btrim(note)) between 1 and 2000),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (flag_id, project_id) references public.entry_flag (id, project_id)
    on delete cascade
);

-- A person keeps or drops a possible impact of a remark: the other end of a link of the remarked
-- entry. Latest row per remark and link wins. Ours only.
create table public.remark_impact (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  comment_id uuid not null,
  entry_id uuid not null,
  link_id uuid not null,
  impacted_entry_id uuid not null,
  kept boolean not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (comment_id, project_id) references public.comment (id, project_id)
    on delete cascade,
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (impacted_entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (link_id, project_id) references public.entry_link (id, project_id)
    on delete cascade
);
create index remark_impact_comment_idx on public.remark_impact (comment_id, link_id, seq desc);

-- The kept impacts of the remarks of a rework package, frozen with it (R12's hook). The link's kind
-- travels with the row: the design office reads no link.
create table public.rework_package_impact (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  entry_id uuid not null,
  package_id uuid not null,
  comment_id uuid not null,
  link_id uuid not null,
  link_kind public.entry_link_kind not null,
  impacted_entry_id uuid not null,
  foreign key (package_id, entry_id) references public.rework_package (id, entry_id)
    on delete cascade,
  foreign key (package_id, comment_id) references public.rework_package_remark (package_id,
    comment_id) on delete cascade,
  foreign key (impacted_entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (link_id, project_id) references public.entry_link (id, project_id)
    on delete cascade,
  unique (package_id, comment_id, link_id)
);

do $$
declare
  t text;
begin
  foreach t in array array['entry_link', 'entry_link_withdrawal', 'entry_flag',
    'entry_flag_clearance', 'remark_impact', 'rework_package_impact'] loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy second_factor on public.%I as restrictive for all to authenticated '
      'using ((select public.require_aal2())) with check ((select public.require_aal2()))', t);
  end loop;
end;
$$;

-- 2. Reads. Written by the functions and the deposit trigger below only.

revoke all on public.entry_link, public.entry_link_withdrawal, public.entry_flag,
  public.entry_flag_clearance, public.remark_impact, public.rework_package_impact
  from anon, authenticated;
grant select on public.entry_link, public.entry_link_withdrawal, public.entry_flag,
  public.entry_flag_clearance, public.remark_impact, public.rework_package_impact
  to authenticated;
revoke insert, update, delete, truncate on public.entry_link, public.entry_link_withdrawal,
  public.entry_flag, public.entry_flag_clearance, public.remark_impact,
  public.rework_package_impact from service_role;

-- A full account reads the project; a limited one the rows whose entries it reads at both ends;
-- an external account none.
create policy entry_link_select on public.entry_link for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and from_entry_id in (select public.readable_entries())
      and to_entry_id in (select public.readable_entries())));

create policy entry_link_withdrawal_select on public.entry_link_withdrawal for select
  to authenticated using (link_id in (select l.id from public.entry_link l));

create policy entry_flag_select on public.entry_flag for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and entry_id in (select public.readable_entries())
      and source_entry_id in (select public.readable_entries())));

create policy entry_flag_clearance_select on public.entry_flag_clearance for select
  to authenticated using (flag_id in (select f.id from public.entry_flag f));

create policy remark_impact_select on public.remark_impact for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and entry_id in (select public.readable_entries())
      and impacted_entry_id in (select public.readable_entries())
      and comment_id in (select c.id from public.comment c)));

-- The design office reads the kept impacts of its package that fall in its own scope.
create policy rework_package_impact_select on public.rework_package_impact for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (entry_id in (select public.readable_entries())
      and impacted_entry_id in (select public.readable_entries())));

-- 3. Writes -------------------------------------------------------------------------------------

/** A person links two entries of a project: by hand, or confirming a template's proposal. */
create function public.create_entry_link(
  p_from_entry_id uuid,
  p_to_entry_id uuid,
  p_kind public.entry_link_kind,
  p_origin public.entry_link_origin default 'manual'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('register_entry', p_from_entry_id);
  perform public.require_scope_of('register_entry', p_to_entry_id);
  select e.project_id into v_project from public.register_entry e where e.id = p_from_entry_id;
  perform public.require_role(v_project,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  if p_kind is null or p_origin is null or p_from_entry_id = p_to_entry_id or not exists (
    select 1 from public.register_entry e where e.id = p_to_entry_id and e.project_id = v_project
  ) then
    raise exception 'a link joins two entries of one project, with its kind'
      using errcode = 'invalid_parameter_value';
  end if;
  -- One act at a time on a pair.
  perform 1 from public.register_entry e where e.id in (p_from_entry_id, p_to_entry_id)
  order by e.id for no key update;
  if exists (
    select 1 from public.entry_link l
    where l.from_entry_id = p_from_entry_id and l.to_entry_id = p_to_entry_id and l.kind = p_kind
      and not exists (select 1 from public.entry_link_withdrawal w where w.link_id = l.id)
  ) then
    raise exception 'these entries are already linked so' using errcode = 'AR060';
  end if;
  insert into public.entry_link (project_id, from_entry_id, to_entry_id, kind, origin, author_id)
  values (v_project, p_from_entry_id, p_to_entry_id, p_kind, p_origin, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** A link made by mistake is withdrawn, with its reason. Its flags and decisions stay readable. */
create function public.withdraw_entry_link(p_link_id uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_link public.entry_link;
  v_id uuid;
begin
  perform public.require_aal2();
  select l.* into v_link from public.entry_link l where l.id = p_link_id;
  perform public.require_scope_of('register_entry', v_link.from_entry_id);
  perform public.require_scope_of('register_entry', v_link.to_entry_id);
  perform public.require_role(v_link.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  if nullif(btrim(p_reason), '') is null then
    raise exception 'a withdrawal has its reason' using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.register_entry e where e.id in (v_link.from_entry_id, v_link.to_entry_id)
  order by e.id for no key update;
  if exists (select 1 from public.entry_link_withdrawal w where w.link_id = p_link_id) then
    raise exception 'this link is already withdrawn' using errcode = 'AR060';
  end if;
  insert into public.entry_link_withdrawal (project_id, link_id, reason, author_id)
  values (v_link.project_id, p_link_id, btrim(p_reason), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** A person clears a flag: the flagged entry was checked, or a new index of it started. */
create function public.clear_entry_flag(
  p_flag_id uuid,
  p_outcome public.entry_flag_outcome,
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_flag public.entry_flag;
  v_id uuid;
begin
  perform public.require_aal2();
  select f.* into v_flag from public.entry_flag f where f.id = p_flag_id;
  perform public.require_scope_of('register_entry', v_flag.entry_id);
  perform public.require_scope_of('register_entry', v_flag.source_entry_id);
  perform public.require_role(v_flag.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  if p_outcome is null then
    raise exception 'a flag is cleared with its outcome' using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.register_entry e where e.id = v_flag.entry_id for no key update;
  if exists (select 1 from public.entry_flag_clearance c where c.flag_id = p_flag_id) then
    raise exception 'this flag is already cleared' using errcode = 'AR060';
  end if;
  insert into public.entry_flag_clearance (project_id, flag_id, outcome, note, author_id)
  values (v_flag.project_id, p_flag_id, p_outcome, nullif(btrim(p_note), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** The register entry a remark of the project manager is about: its return's code, unless the
 * sheet names another document. Null when the remark is about no entry. */
create function public.remarked_entry(p_comment_id uuid) returns uuid
language sql stable set search_path = '' as $$
  select e.id
  from public.comment c
  join public.review_return rr on rr.document_id = c.document_id
  join public.submission s on s.id = rr.submission_id
  join public.register_entry e on e.project_id = c.project_id and e.code = s.document_code
  where c.id = p_comment_id
    and (c.reviewed_document is null or c.reviewed_document = s.document_code);
$$;

/**
 * At the sort of a remark, a person keeps or drops one of its possible impacts: the other end of a
 * link of the remarked entry. Until the rework package of that return is sent.
 */
create function public.decide_remark_impact(p_comment_id uuid, p_link_id uuid, p_kept boolean)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_comment public.comment;
  v_entry uuid;
  v_link public.entry_link;
  v_impacted uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('comment', p_comment_id);
  select c.* into v_comment from public.comment c where c.id = p_comment_id;
  perform public.require_role(v_comment.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  v_entry := public.remarked_entry(p_comment_id);
  select l.* into v_link from public.entry_link l where l.id = p_link_id;
  v_impacted := case v_entry
    when v_link.from_entry_id then v_link.to_entry_id
    when v_link.to_entry_id then v_link.from_entry_id
  end;
  if p_kept is null or v_impacted is null
     or exists (select 1 from public.entry_link_withdrawal w where w.link_id = p_link_id) then
    raise exception 'a possible impact is a link in force of the remarked entry'
      using errcode = 'AR060';
  end if;
  perform public.require_scope_of('register_entry', v_entry);
  perform public.require_scope_of('register_entry', v_impacted);
  -- One act at a time on the entry: send_rework_package freezes the decisions.
  perform 1 from public.register_entry e where e.id = v_entry for no key update;
  if exists (
    select 1 from public.rework_package k
    where k.entry_id = v_entry and k.return_document_id = v_comment.document_id
  ) then
    raise exception 'the rework package of this return is already sent' using errcode = 'AR005';
  end if;
  insert into public.remark_impact (project_id, comment_id, entry_id, link_id, impacted_entry_id,
    kept, author_id)
  values (v_comment.project_id, p_comment_id, v_entry, p_link_id, v_impacted, p_kept, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * Sends the design office the remarks of the entry's last client return that we accepted at the
 * sort (`rework`), about this entry and in its work package, as one package: it opens the next
 * index. R12a: with the possible impacts a person kept on each, through links still in force.
 */
create or replace function public.send_rework_package(p_entry_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.register_entry;
  v_state public.register_entry_state;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('register_entry', p_entry_id);
  select * into v_entry from public.register_entry e where e.id = p_entry_id;
  perform public.require_role(v_entry.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  perform public.lock_project_access(v_entry.project_id);
  perform 1 from public.register_entry e where e.id = p_entry_id for no key update;
  if coalesce((
    select y.kind = 'internal' from public.register_entry_party r
    join public.party y on y.id = r.party_id
    where r.entry_id = p_entry_id order by r.seq desc limit 1
  ), true) then
    raise exception 'this entry is produced by the contractor' using errcode = 'AR030';
  end if;
  select * into v_state from public.register_entry_state s where s.entry_id = p_entry_id;
  if not (v_state.step = 'drafting' and v_state.next_index) or exists (
    select 1 from public.rework_package k
    where k.entry_id = p_entry_id and k.return_document_id = v_state.return_document_id
  ) then
    raise exception 'entry % has no sorted return to send', p_entry_id using errcode = 'AR005';
  end if;
  insert into public.rework_package (project_id, entry_id, return_document_id, author_id)
  values (v_entry.project_id, p_entry_id, v_state.return_document_id, auth.uid())
  returning id into v_id;
  insert into public.rework_package_remark (project_id, entry_id, package_id, comment_id)
  select v_entry.project_id, p_entry_id, v_id, c.id
  from public.comment c
  where c.document_id = v_state.return_document_id
    and (c.work_package_id is null or c.work_package_id = v_entry.work_package_id)
    and (c.reviewed_document is null or c.reviewed_document = v_entry.code)
    and (
      select s.action from public.remark_sort s
      where s.comment_id = c.id and s.origin = 'human' order by s.seq desc limit 1
    ) = 'rework';
  insert into public.rework_package_impact (project_id, entry_id, package_id, comment_id, link_id,
    link_kind, impacted_entry_id)
  select v_entry.project_id, p_entry_id, v_id, d.comment_id, d.link_id, l.kind,
    d.impacted_entry_id
  from (
    select distinct on (i.comment_id, i.link_id) i.comment_id, i.link_id, i.impacted_entry_id,
      i.kept
    from public.remark_impact i
    join public.rework_package_remark r on r.package_id = v_id and r.comment_id = i.comment_id
    where i.entry_id = p_entry_id
    order by i.comment_id, i.link_id, i.seq desc
  ) d
  join public.entry_link l on l.id = d.link_id
  where d.kept
    and not exists (select 1 from public.entry_link_withdrawal w where w.link_id = d.link_id);
  return v_id;
end;
$$;

-- 4. The flags of a new index ---------------------------------------------------------------------

/**
 * A new index of an entry is deposited: R10's `deposited` act, or the design office's file of a new
 * index (R12). Every entry linked to it by a link in force is flagged, by the depositing person's
 * act and in its transaction. Nothing of the flagged entry is written.
 */
create function public.flag_linked_entries() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  -- Read through jsonb: the two tables do not share these columns.
  v_row jsonb := to_jsonb(new);
  v_event uuid := coalesce((v_row ->> 'event_id')::uuid, new.id);
begin
  if v_row ->> 'kind' is distinct from 'deposited' and tg_table_name = 'register_index_event' then
    return null;
  end if;
  insert into public.entry_flag (project_id, entry_id, link_id, source_entry_id,
    source_index_label, source_event_id, author_id)
  select new.project_id,
    case when l.from_entry_id = new.entry_id then l.to_entry_id else l.from_entry_id end,
    l.id, new.entry_id, new.index_label, v_event, new.author_id
  from public.entry_link l
  where new.entry_id in (l.from_entry_id, l.to_entry_id)
    and not exists (select 1 from public.entry_link_withdrawal w where w.link_id = l.id)
  order by l.seq
  on conflict (link_id, source_entry_id, source_index_label) do nothing;
  return null;
end;
$$;
create trigger flag_linked_entries after insert on public.register_index_event
for each row execute function public.flag_linked_entries();
create trigger flag_linked_entries after insert on public.index_file
for each row execute function public.flag_linked_entries();

-- 5. Grants ---------------------------------------------------------------------------------------

revoke execute on function public.create_entry_link, public.withdraw_entry_link,
  public.clear_entry_flag, public.remarked_entry, public.decide_remark_impact,
  public.flag_linked_entries from public, anon, authenticated;
grant execute on function public.create_entry_link, public.withdraw_entry_link,
  public.clear_entry_flag, public.decide_remark_impact to authenticated;
