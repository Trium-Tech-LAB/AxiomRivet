-- R22b (docs/ROADMAP.md): the equipment list, linked to datasheets and drawings.
--
-- One line per piece of equipment of a work package: its tag, designation and the datasheet entry
-- of the register (R10, R22) that describes it. A piece of equipment is its tag in one work package
-- (`equipment`); its line is the latest of its inserted versions (`equipment_line`), each written
-- by a person: by hand, or confirming a proposal computed by the application from a schedule or a
-- bill (DPGF) row, a validated note item (R19) or a tag read on a drawing (R21), whose source the
-- database checks names the tag.
--   - Placed by hand. A tag that cannot be read on a drawing (a scan, a tag drawn as lines) is
--     placed by a person on one index of the drawing (one document), at a point of a page given as
--     fractions of its width and height. A correction is a new row; the latest per tag and index
--     is the one shown.
--   - Flags. A new index of an entry (R10's `deposited` act, or the design office's index file of
--     R12) and a remark on an entry (a review return of the project manager, R10, or our remark on
--     the design office's index, R12) flag the lines they touch "to update", with the reason: the
--     line's datasheet itself, a link of R12a in force between the entry and the line's datasheet,
--     or the line's tag (named in the remark's text; for an index, read or placed on the entry's
--     drawings or named by its note items), within the entry's work package. The flag is written in
--     the transaction of that act, never a line; a person updates the line or clears the flag.
-- Readers: our accounts within their work packages (R11). A design office reads none of it.
--
-- Error codes: 42501 refusal; AR095 an equipment rule (source not naming the tag, datasheet or
-- drawing of another package, flag already cleared).

-- 1. Types and tables -----------------------------------------------------------------------------

create type public.equipment_origin as enum ('manual', 'schedule', 'dpgf', 'note', 'drawing');
create type public.equipment_flag_cause as enum ('new_index', 'remark');
create type public.equipment_flag_via as enum ('datasheet', 'link', 'tag');
create type public.equipment_flag_outcome as enum ('updated', 'no_change');

/** The text names the tag (separators removed, as `tag_key`): "CTA 01" and "CTA-01" alike. */
create function public.text_names_tag(p_text text, p_key text) returns boolean
language sql immutable set search_path = '' as $$
  select p_key ~ '^[A-Z0-9]+$'
    and regexp_replace(upper(p_text), '([A-Z0-9])[-_./ ]([0-9])', '\1\2', 'g')
      ~ ('(^|[^A-Z0-9])' || p_key || '($|[^A-Z0-9])');
$$;

create table public.equipment (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  work_package_id uuid not null,
  -- As R21 writes a tag; its key drops the separator.
  tag text not null check (tag ~ '^[A-Z][A-Z0-9]{0,9}[-_./ ]?[0-9]{1,6}[A-Z]{0,2}$'),
  tag_key text generated always as (regexp_replace(tag, '[-_./ ]', '', 'g')) stored,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (work_package_id, project_id) references public.work_package (id, project_id),
  unique (project_id, work_package_id, tag_key),
  unique (id, project_id)
);
create index equipment_key_idx on public.equipment (project_id, tag_key);

-- The versions of a line; the latest is the line.
create table public.equipment_line (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  equipment_id uuid not null,
  designation text not null check (char_length(btrim(designation)) between 1 and 500),
  datasheet_entry_id uuid,
  origin public.equipment_origin not null,
  -- The proposal a person confirmed: a fragment of a schedule or a bill, a note item's row, or an
  -- occurrence on a drawing. Checked by record_equipment_line.
  source_id uuid,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (equipment_id, project_id) references public.equipment (id, project_id)
    on delete cascade,
  foreign key (datasheet_entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  check ((origin = 'manual') = (source_id is null))
);
create index equipment_line_equipment_idx on public.equipment_line (equipment_id, seq desc);
create index equipment_line_datasheet_idx on public.equipment_line (datasheet_entry_id);

-- A tag placed by hand on one index of a drawing; the latest per tag and index is shown.
create table public.equipment_placement (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  equipment_id uuid not null,
  document_id uuid not null,
  page integer not null check (page between 1 and 2000),
  -- From the page's top-left corner, as fractions of its width and height as displayed.
  x double precision not null check (x >= 0 and x <= 1),
  y double precision not null check (y >= 0 and y <= 1),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (equipment_id, project_id) references public.equipment (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id)
);
create index equipment_placement_document_idx on public.equipment_placement (document_id, seq desc);

-- "To update": one per line and act (an index of an entry, or a remark).
create table public.equipment_flag (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  equipment_id uuid not null,
  cause public.equipment_flag_cause not null,
  via public.equipment_flag_via not null,
  source_entry_id uuid not null,
  source_index_label text check (public.clean_label(source_index_label, 50)),
  source_event_id uuid references public.register_index_event (id) on delete cascade,
  comment_id uuid,
  index_remark_id uuid references public.index_remark (id) on delete cascade,
  link_id uuid,
  -- The person whose act raised the flag, when the act has one.
  author_id uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (equipment_id, project_id) references public.equipment (id, project_id)
    on delete cascade,
  foreign key (source_entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (comment_id, project_id) references public.comment (id, project_id)
    on delete cascade,
  foreign key (link_id, project_id) references public.entry_link (id, project_id)
    on delete cascade,
  check ((cause = 'new_index') = (source_index_label is not null and source_event_id is not null)),
  check ((cause = 'remark') = (num_nonnulls(comment_id, index_remark_id) = 1)),
  check ((via = 'link') = (link_id is not null)),
  unique nulls not distinct (equipment_id, source_entry_id, source_index_label, comment_id,
    index_remark_id),
  unique (id, project_id)
);
create index equipment_flag_equipment_idx on public.equipment_flag (equipment_id, seq desc);

-- A person clears a flag: the line was updated, or needs no change. Once.
create table public.equipment_flag_clearance (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  flag_id uuid not null unique,
  outcome public.equipment_flag_outcome not null,
  note text check (note is null or char_length(btrim(note)) between 1 and 2000),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (flag_id, project_id) references public.equipment_flag (id, project_id)
    on delete cascade
);

do $$
declare
  t text;
begin
  foreach t in array array['equipment', 'equipment_line', 'equipment_placement', 'equipment_flag',
    'equipment_flag_clearance'] loop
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

-- 2. Reads. Written by the functions and the triggers below only.

revoke all on public.equipment, public.equipment_line, public.equipment_placement,
  public.equipment_flag, public.equipment_flag_clearance from anon, authenticated;
grant select on public.equipment, public.equipment_line, public.equipment_placement,
  public.equipment_flag, public.equipment_flag_clearance to authenticated;
revoke insert, update, delete, truncate on public.equipment, public.equipment_line,
  public.equipment_placement, public.equipment_flag, public.equipment_flag_clearance
  from service_role;
revoke all on sequence public.equipment_line_seq_seq, public.equipment_placement_seq_seq,
  public.equipment_flag_seq_seq from anon, authenticated;

-- Our full accounts; a limited one the equipment of its work packages; an external one none.
create policy equipment_select on public.equipment for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and work_package_id = any (public.my_work_packages(project_id))));
create policy equipment_line_select on public.equipment_line for select to authenticated
  using (equipment_id in (select q.id from public.equipment q));
create policy equipment_placement_select on public.equipment_placement for select
  to authenticated using (equipment_id in (select q.id from public.equipment q)
    and document_id in (select public.readable_documents()));
-- A limited account reads a flag whose source it reads.
create policy equipment_flag_select on public.equipment_flag for select to authenticated
  using (equipment_id in (select q.id from public.equipment q)
    and (project_id in (select public.full_projects())
      or (source_entry_id in (select public.readable_entries())
        and (comment_id is null or comment_id in (select c.id from public.comment c)))));
create policy equipment_flag_clearance_select on public.equipment_flag_clearance for select
  to authenticated using (flag_id in (select f.id from public.equipment_flag f));

-- 3. Writes ---------------------------------------------------------------------------------------

/** One of ours with a role on the project, within the work package. Returns the project. */
create function public.require_equipment_writer(p_work_package_id uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_project uuid;
begin
  perform public.require_aal2();
  select w.project_id into v_project from public.work_package w where w.id = p_work_package_id;
  if v_project is null or auth.uid() is null
     or coalesce(public.access_level(v_project), 'none') not in ('full', 'limited') then
    raise exception 'only a person of the internal party writes the equipment list'
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_scope_of('work_package', p_work_package_id);
  perform public.require_role(v_project,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  return v_project;
end;
$$;

/**
 * A person writes a version of the line of a tag in a work package: by hand, or confirming a
 * proposal whose source (a fragment of a schedule or a bill, a validated note item, an occurrence
 * on a drawing of the package) names the tag. The first version creates the piece of equipment.
 */
create function public.record_equipment_line(
  p_work_package_id uuid,
  p_tag text,
  p_designation text,
  p_datasheet_entry_id uuid default null,
  p_origin public.equipment_origin default 'manual',
  p_source_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_tag text := upper(btrim(p_tag));
  v_key text := regexp_replace(upper(btrim(p_tag)), '[-_./ ]', '', 'g');
  v_equipment uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project := public.require_equipment_writer(p_work_package_id);
  if p_origin is null or (p_origin = 'manual') <> (p_source_id is null) then
    raise exception 'a line confirmed from a proposal names its source'
      using errcode = 'invalid_parameter_value';
  end if;
  -- Its datasheet: a datasheet of the register, of the package or common to all.
  if p_datasheet_entry_id is not null then
    perform public.require_scope_of('register_entry', p_datasheet_entry_id);
    if not exists (
      select 1 from public.register_entry e
      where e.id = p_datasheet_entry_id and e.project_id = v_project and e.kind = 'datasheet'
        and (e.work_package_id is null or e.work_package_id = p_work_package_id)
    ) then
      raise exception 'the datasheet is a datasheet entry of this work package'
        using errcode = 'AR095';
    end if;
  end if;
  -- The source names the tag, and the account reads it.
  if p_origin = 'drawing' then
    perform public.require_scope_of('document',
      (select o.document_id from public.tag_occurrence o where o.id = p_source_id));
    if not exists (
      select 1 from public.tag_occurrence o
      join public.document d on d.id = o.document_id
      join public.register_entry e on e.id = d.register_entry_id
      where o.id = p_source_id and o.project_id = v_project
        and regexp_replace(o.tag, '[-_./ ]', '', 'g') = v_key
        and (e.work_package_id is null or e.work_package_id = p_work_package_id)
    ) then
      raise exception 'the occurrence is not this tag on a drawing of this work package'
        using errcode = 'AR095';
    end if;
  elsif p_origin = 'note' then
    perform public.require_scope_of('document',
      (select i.document_id from public.note_item i where i.id = p_source_id));
    if not exists (
      select 1 from public.note_item i
      join public.document d on d.id = i.document_id
      join public.register_entry e on e.id = d.register_entry_id
      where i.id = p_source_id and i.project_id = v_project and i.status = 'validated'
        and (e.work_package_id is null or e.work_package_id = p_work_package_id)
        and public.text_names_tag(concat_ws(' ', i.quantity, i.passage,
          array_to_string(i.inputs, ' ')), v_key)
    ) then
      raise exception 'the note item is not a validated item naming this tag'
        using errcode = 'AR095';
    end if;
  elsif p_origin in ('schedule', 'dpgf') then
    perform public.require_scope_of('fragment', p_source_id);
    if not exists (
      select 1 from public.fragment f join public.document d on d.id = f.document_id
      where f.id = p_source_id and f.project_id = v_project
        and d.piece_kind::text = p_origin::text
        and public.text_names_tag(f.text, v_key)
    ) then
      raise exception 'the row is not a row of a % naming this tag', p_origin
        using errcode = 'AR095';
    end if;
  end if;
  insert into public.equipment (project_id, work_package_id, tag, author_id)
  values (v_project, p_work_package_id, v_tag, auth.uid())
  on conflict (project_id, work_package_id, tag_key) do nothing;
  select q.id into v_equipment from public.equipment q
  where q.project_id = v_project and q.work_package_id = p_work_package_id and q.tag_key = v_key
  for no key update;
  insert into public.equipment_line (project_id, equipment_id, designation, datasheet_entry_id,
    origin, source_id, author_id)
  values (v_project, v_equipment, btrim(p_designation), p_datasheet_entry_id, p_origin,
    p_source_id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** A person places a tag by hand on one index of a drawing of its work package, or common. */
create function public.place_equipment_tag(
  p_equipment_id uuid,
  p_document_id uuid,
  p_page integer,
  p_x double precision,
  p_y double precision
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_equipment public.equipment;
  v_id uuid;
begin
  perform public.require_aal2();
  select q.* into v_equipment from public.equipment q where q.id = p_equipment_id;
  perform public.require_equipment_writer(v_equipment.work_package_id);
  perform public.require_scope_of('document', p_document_id);
  if not exists (
    select 1 from public.document d join public.register_entry e on e.id = d.register_entry_id
    where d.id = p_document_id and d.project_id = v_equipment.project_id
      and d.type = 'execution_document' and e.kind = 'drawing'
      and (e.work_package_id is null or e.work_package_id = v_equipment.work_package_id)
  ) then
    raise exception 'the document is not a drawing of this work package' using errcode = 'AR095';
  end if;
  -- Within the pages read for this document, when it was read (R21).
  if p_page > coalesce((select r.page_count from public.tag_reading r
      where r.document_id = p_document_id order by r.seq desc limit 1), 2000) then
    raise exception 'the drawing has no page %', p_page using errcode = 'AR095';
  end if;
  insert into public.equipment_placement (project_id, equipment_id, document_id, page, x, y,
    author_id)
  values (v_equipment.project_id, p_equipment_id, p_document_id, p_page, p_x, p_y, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** A person clears a flag: the line was updated, or needs no change. */
create function public.clear_equipment_flag(
  p_flag_id uuid,
  p_outcome public.equipment_flag_outcome,
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_flag public.equipment_flag;
  v_id uuid;
begin
  perform public.require_aal2();
  select f.* into v_flag from public.equipment_flag f where f.id = p_flag_id;
  perform public.require_equipment_writer(
    (select q.work_package_id from public.equipment q where q.id = v_flag.equipment_id));
  perform public.require_scope_of('register_entry', v_flag.source_entry_id);
  if p_outcome is null then
    raise exception 'a flag is cleared with its outcome' using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.equipment q where q.id = v_flag.equipment_id for no key update;
  if exists (select 1 from public.equipment_flag_clearance c where c.flag_id = p_flag_id) then
    raise exception 'this flag is already cleared' using errcode = 'AR095';
  end if;
  insert into public.equipment_flag_clearance (project_id, flag_id, outcome, note, author_id)
  values (v_flag.project_id, p_flag_id, p_outcome, nullif(btrim(p_note), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 4. Flags ----------------------------------------------------------------------------------------

/**
 * Flags the lines an act on an entry touches: a new index (p_text null) or a remark (its text).
 * Through the line's datasheet, a link in force between the entry and that datasheet, or the tag
 * within the entry's work package (any package when the entry has none). One flag per line and
 * act; the closest reason is kept. Writes no line.
 */
create function public.flag_equipment(
  p_entry_id uuid,
  p_cause public.equipment_flag_cause,
  p_index_label text,
  p_event_id uuid,
  p_comment_id uuid,
  p_index_remark_id uuid,
  p_author_id uuid,
  p_text text
) returns void
language plpgsql set search_path = '' as $$
declare
  v_entry public.register_entry;
begin
  select e.* into v_entry from public.register_entry e where e.id = p_entry_id;
  if v_entry.id is null then
    return;
  end if;
  insert into public.equipment_flag (project_id, equipment_id, cause, via, source_entry_id,
    source_index_label, source_event_id, comment_id, index_remark_id, link_id, author_id)
  select distinct on (x.equipment_id) v_entry.project_id, x.equipment_id, p_cause, x.via,
    p_entry_id, p_index_label, p_event_id, p_comment_id, p_index_remark_id, x.link_id,
    p_author_id
  from (
    with cur as (
      select distinct on (l.equipment_id) l.equipment_id, l.datasheet_entry_id
      from public.equipment_line l
      where l.project_id = v_entry.project_id
      order by l.equipment_id, l.seq desc
    ),
    entry_documents as (
      select d.id from public.document d where d.register_entry_id = p_entry_id
    )
    select c.equipment_id, 'datasheet'::public.equipment_flag_via as via, null::uuid as link_id,
      1 as rank
    from cur c where c.datasheet_entry_id = p_entry_id
    union all
    select c.equipment_id, 'link', l.id, 2
    from cur c join public.entry_link l
      on (l.from_entry_id, l.to_entry_id) in ((p_entry_id, c.datasheet_entry_id),
        (c.datasheet_entry_id, p_entry_id))
    where not exists (select 1 from public.entry_link_withdrawal w where w.link_id = l.id)
    union all
    select q.id, 'tag', null, 3
    from public.equipment q
    where q.project_id = v_entry.project_id
      and (v_entry.work_package_id is null or q.work_package_id = v_entry.work_package_id)
      and case when p_text is not null then public.text_names_tag(p_text, q.tag_key)
        else exists (
          select 1 from public.tag_occurrence o
          where o.document_id in (select id from entry_documents)
            and regexp_replace(o.tag, '[-_./ ]', '', 'g') = q.tag_key
        ) or exists (
          select 1 from public.equipment_placement p
          where p.equipment_id = q.id and p.document_id in (select id from entry_documents)
        ) or exists (
          select 1 from public.note_item i
          where i.document_id in (select id from entry_documents) and i.status <> 'rejected'
            and public.text_names_tag(concat_ws(' ', i.quantity, i.passage,
              array_to_string(i.inputs, ' ')), q.tag_key)
        )
      end
  ) x
  order by x.equipment_id, x.rank, x.link_id
  on conflict do nothing;
end;
$$;

/** A new index of an entry deposited: R10's `deposited` act, or the design office's index file. */
create function public.flag_equipment_of_index() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  -- Read through jsonb: the two tables do not share these columns.
  v_row jsonb := to_jsonb(new);
begin
  if tg_table_name = 'register_index_event' and v_row ->> 'kind' is distinct from 'deposited' then
    return null;
  end if;
  perform public.flag_equipment(new.entry_id, 'new_index', new.index_label,
    coalesce((v_row ->> 'event_id')::uuid, new.id), null, null, new.author_id, null);
  return null;
end;
$$;
create trigger flag_equipment after insert on public.register_index_event
for each row execute function public.flag_equipment_of_index();
create trigger flag_equipment after insert on public.index_file
for each row execute function public.flag_equipment_of_index();

/**
 * Remarks. A return of the project manager is attached to its entry once its remarks are in
 * (import_review_return): each remark about that entry flags what it touches. Our remark on the
 * design office's index is about its entry.
 */
create function public.flag_equipment_of_remark() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  if tg_table_name = 'index_remark' then
    perform public.flag_equipment(new.entry_id, 'remark', null, null, null, new.id,
      new.author_id, new.body);
    return null;
  end if;
  for r in
    select c.id, c.original_text, e.id as entry_id
    from public.comment c
    join public.submission s on s.id = new.submission_id
    join public.register_entry e on e.project_id = c.project_id and e.code = s.document_code
    where c.document_id = new.document_id
      and (c.reviewed_document is null or c.reviewed_document = s.document_code)
    order by c.ordinal
  loop
    perform public.flag_equipment(r.entry_id, 'remark', null, null, r.id, null, auth.uid(),
      r.original_text);
  end loop;
  return null;
end;
$$;
create trigger flag_equipment after insert on public.review_return
for each row execute function public.flag_equipment_of_remark();
create trigger flag_equipment after insert on public.index_remark
for each row execute function public.flag_equipment_of_remark();

-- 5. Grants ---------------------------------------------------------------------------------------

revoke execute on function public.text_names_tag, public.require_equipment_writer,
  public.record_equipment_line, public.place_equipment_tag, public.clear_equipment_flag,
  public.flag_equipment, public.flag_equipment_of_index, public.flag_equipment_of_remark
  from public, anon, authenticated;
grant execute on function public.text_names_tag, public.record_equipment_line,
  public.place_equipment_tag, public.clear_equipment_flag to authenticated;
