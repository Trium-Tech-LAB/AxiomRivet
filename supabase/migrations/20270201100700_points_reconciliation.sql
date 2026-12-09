-- R100, part 2 (docs/ROADMAP.md, version 1.9): the control points list set against the equipment
-- list, in both directions, for the presence of each tag only.
--
-- A points list is an execution document of a `points_list` register entry: an .xlsx imported
-- without any choice, one fragment per row that holds a value (sheet and row kept). A person then
-- records a reading of it (R21's way: a reading is a row, never an edit of the document): the
-- sheet, the header row, the column holding the tags, and the work packages whose equipment the
-- list is expected to cover. The server parses the stored file with that mapping and gives each
-- data row's tag cell; the database checks that the rows given are exactly the sheet's rows below
-- the header (invariant 5) and that each tag text is an exact substring of its row's fragment. The
-- latest reading of a document is in force; an earlier one stays readable (invariant 6): a wrong
-- column is corrected by a new reading, never by a new index.
--
-- The reconciliation is computed when read (src/lib/points/): possible gaps only, nothing is a
-- check result, a found item is counted and never listed. Readers are those of the equipment list:
-- our full accounts, a limited one within its work packages, never a design office.
--
-- Error codes: 42501 refusal; AR221 the rows given are not the sheet's rows; AR222 a tag text is
-- not in its row.

create table public.points_reading (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  sheet text not null check (char_length(btrim(sheet)) between 1 and 100),
  -- 0: no header row, the data starts on row 1.
  header_row integer not null check (header_row between 0 and 1048576),
  tag_column text not null check (tag_column ~ '^[A-Z]{1,3}$'),
  -- The packages whose equipment lines the list is expected to name.
  scope uuid[] not null check (cardinality(scope) between 1 and 200),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id),
  unique (id, project_id)
);
create index points_reading_document_idx on public.points_reading (document_id, seq desc);
create index points_reading_project_idx on public.points_reading (project_id, seq desc);

create table public.points_row (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  reading_id uuid not null,
  row_number integer not null check (row_number between 1 and 1048576),
  cell text not null check (cell ~ '^[A-Z]{1,3}[0-9]{1,7}$'),
  fragment_id uuid not null,
  -- The tag cell as written, or why it was not read.
  tag_text text check (char_length(tag_text) between 1 and 200),
  skip_reason text check (skip_reason in ('empty', 'merged', 'unreadable')),
  check ((tag_text is null) = (skip_reason is not null)),
  foreign key (reading_id, project_id) references public.points_reading (id, project_id)
    on delete cascade,
  foreign key (fragment_id, project_id) references public.fragment (id, project_id),
  unique (reading_id, row_number)
);
create index points_row_project_idx on public.points_row (project_id);
-- A reading compares the rows given with the sheet's rows: by document, sheet and row.
create index fragment_sheet_row_idx on public.fragment (document_id, sheet, row_number)
  where sheet is not null;

do $$
declare
  t text;
begin
  foreach t in array array['points_reading', 'points_row'] loop
    execute format('create trigger %I before update on public.%I for each row execute function public.refuse_update()', t || '_refuse_update', t);
    execute format('create trigger %I before delete on public.%I for each row execute function public.refuse_delete()', t || '_refuse_delete', t);
    execute format('create trigger %I before truncate on public.%I for each statement execute function public.refuse_truncate()', t || '_refuse_truncate', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy second_factor on public.%I as restrictive for all to authenticated using ((select public.require_aal2())) with check ((select public.require_aal2()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%I from service_role', t);
  end loop;
end;
$$;
-- The reading is audited; its rows, written with it by the same call, are counted by it.
create trigger audit after insert on public.points_reading
  for each row execute function public.audit_row();
revoke all on sequence public.points_reading_seq_seq from anon, authenticated;

/** Whether the caller reads a reading: its document, and as the equipment list is read (R11). */
create function public.reads_points_reading(p_reading_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.points_reading r
    join public.document d on d.id = r.document_id
    join public.register_entry e on e.id = d.register_entry_id
    where r.id = p_reading_id
      and public.is_member(r.project_id)
      and public.can_read_document(r.document_id)
      and (public.access_level(r.project_id) = 'full'
        or (public.access_level(r.project_id) = 'limited'
          and (e.work_package_id is null
            or e.work_package_id = any (public.my_work_packages(r.project_id))))));
$$;

create policy points_reading_select on public.points_reading for select to authenticated
  using (public.reads_points_reading(id));
create policy points_row_select on public.points_row for select to authenticated
  using (reading_id in (select r.id from public.points_reading r));

/**
 * A person records a reading of a points list: one of ours with a role, within the entry's work
 * package (require_equipment_writer; for an entry common to every package, the role alone), who
 * reads the document. `p_rows` is the server's parse of
 * the stored file with this mapping: [{row_number, cell, tag_text | null, skip_reason | null}].
 */
create function public.record_points_reading(
  p_document_id uuid,
  p_sheet text,
  p_header_row integer,
  p_tag_column text,
  p_scope uuid[],
  p_rows jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_doc record;
  v_id uuid;
  v_check record;
begin
  perform public.require_aal2();
  select d.id, d.project_id, e.work_package_id into v_doc
  from public.document d join public.register_entry e on e.id = d.register_entry_id
  where d.id = p_document_id and d.type = 'execution_document' and e.kind = 'points_list';
  if v_doc.id is null or not public.can_read_document(p_document_id) then
    raise exception 'document not found' using errcode = 'insufficient_privilege';
  end if;
  if v_doc.work_package_id is not null then
    perform public.require_equipment_writer(v_doc.work_package_id);
  elsif coalesce(public.access_level(v_doc.project_id), 'none') not in ('full', 'limited') then
    raise exception 'only a person of the internal party reads a points list'
      using errcode = 'insufficient_privilege';
  else
    perform public.require_role(v_doc.project_id,
      array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  end if;
  if p_scope is null or cardinality(p_scope) = 0 or exists (
      select 1 from unnest(p_scope) s(id)
      where not exists (select 1 from public.work_package w
        where w.id = s.id and w.project_id = v_doc.project_id)
        or not public.in_scope(v_doc.project_id, s.id))
     or cardinality(p_scope) <> (select count(distinct s) from unnest(p_scope) s) then
    raise exception 'the packages named are not ones you read' using errcode = 'insufficient_privilege';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or p_tag_column !~ '^[A-Z]{1,3}$'
     or p_header_row is null or p_header_row < 0 then
    raise exception 'a reading names its sheet, header row and tag column'
      using errcode = 'invalid_parameter_value';
  end if;
  -- The rows given are exactly the rows of the sheet below the header, each once, each tag text
  -- in its row: one comparison of the two sets (set-based, under the statement timeout).
  with given as (
    select (r ->> 'row_number')::integer as n, r ->> 'cell' as cell, r ->> 'tag_text' as tag,
      r ->> 'skip_reason' as skip
    from jsonb_array_elements(p_rows) r
    where jsonb_typeof(r -> 'row_number') = 'number'
  ), rows as (
    select f.row_number as n, f.text from public.fragment f
    where f.document_id = p_document_id and f.sheet = p_sheet and f.row_number > p_header_row
  )
  select
    (select count(*) from given) as given,
    (select count(distinct n) from given) as distinct_given,
    count(*) filter (where g.n is null or w.n is null) as unmatched,
    count(*) filter (where g.n is not null and g.cell is distinct from p_tag_column || g.n)
      as wrong_cell,
    count(*) filter (where g.tag is not null and w.n is not null
      and (position(g.tag in w.text) = 0 or g.skip is not null)) as not_in_row,
    exists (select 1 from public.fragment f
      where f.document_id = p_document_id and f.sheet = p_sheet) as sheet_found
  into v_check
  from given g full join rows w on w.n = g.n;
  if v_check.given <> jsonb_array_length(p_rows) or v_check.distinct_given <> v_check.given
     or v_check.unmatched > 0 or v_check.wrong_cell > 0 or not v_check.sheet_found then
    raise exception 'the rows read are not the rows of the sheet' using errcode = 'AR221';
  end if;
  if v_check.not_in_row > 0 then
    raise exception 'a tag read is not in its row' using errcode = 'AR222';
  end if;
  insert into public.points_reading (project_id, document_id, sheet, header_row, tag_column, scope,
    author_id)
  values (v_doc.project_id, p_document_id, p_sheet, p_header_row, p_tag_column, p_scope,
    auth.uid())
  returning id into v_id;
  insert into public.points_row (project_id, reading_id, row_number, cell, fragment_id, tag_text,
    skip_reason)
  select v_doc.project_id, v_id, f.row_number, r ->> 'cell', f.id, r ->> 'tag_text',
    case when r ->> 'tag_text' is null then coalesce(r ->> 'skip_reason', 'empty') end
  from jsonb_array_elements(p_rows) r
  join public.fragment f on f.document_id = p_document_id and f.sheet = p_sheet
    and f.row_number = (r ->> 'row_number')::integer;
  return v_id;
end;
$$;

-- The subject of the R5a catalog. Fire safety: its lines include smoke control, fire detection and
-- sprinkler equipment, so until a person's recorded review it lists possible gaps only.
insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'trade_points_reconciliation', 1, true, true);

alter table public.feedback drop constraint feedback_detail_computed;
alter table public.feedback add constraint feedback_detail_computed
  check ((subject_kind in ('duration_value', 'smoke_reconciliation_item',
    'lighting_reconciliation_item', 'fire_detection_reconciliation_item',
    'sprinkler_reconciliation_item', 'load_reconciliation_item',
    'points_reconciliation_item')) = (detail is not null));

-- send_feedback refuses it, as it refuses every computed result: require_scope_of returns.
do $$
declare
  v_def text;
  v_old constant text :=
    E'\'sprinkler_reconciliation_item\', \'load_reconciliation_item\' then';
begin
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if position(v_old in v_def) = 0 then
    raise exception 'require_scope_of: expected its computed-result branch';
  end if;
  execute replace(v_def, v_old,
    E'\'sprinkler_reconciliation_item\', \'load_reconciliation_item\', \'points_reconciliation_item\' then');
end;
$$;

-- A possible gap of the reconciliation, or one of its lists as a whole (no tag, the project as
-- anchor). The database checks that what is reported is something the caller reads:
--   line_not_in_points, not_sought, shared_tag: the anchor is a piece of equipment the caller
--     reads, and the tag is its own;
--   points_not_on_list: the anchor is a row of the latest reading of a points list the caller
--     reads, whose tag cell names the tag, and no piece of equipment the caller reads has it;
--   row_not_read: the anchor is such a row, and no tag is given.
create function public.send_points_feedback(
  p_anchor_id uuid,
  p_locator jsonb,
  p_category public.feedback_category,
  p_comment text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_list text := p_locator ->> 'list';
  v_tag text := upper(p_locator ->> 'tag');
  v_key text := regexp_replace(upper(coalesce(p_locator ->> 'tag', '')), '[-_./ ]', '', 'g');
  v_project uuid;
  v_row record;
  v_equipment public.equipment;
  v_id uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null or p_anchor_id is null or p_locator is null
     or jsonb_typeof(p_locator) <> 'object'
     or v_list is null or v_list not in ('line_not_in_points', 'not_sought', 'shared_tag',
       'points_not_on_list', 'row_not_read')
     or (v_tag is not null and v_tag !~ '^[A-Z0-9][A-Z0-9 ._/-]{0,39}$') then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  if v_tag is null and exists (select 1 from public.project p where p.id = p_anchor_id) then
    -- The list as a whole.
    v_project := p_anchor_id;
  elsif v_list in ('points_not_on_list', 'row_not_read') then
    select w.id, w.project_id, w.tag_text, r.document_id, r.seq into v_row
    from public.points_row w join public.points_reading r on r.id = w.reading_id
    where w.id = p_anchor_id and public.reads_points_reading(r.id)
      and not exists (select 1 from public.points_reading l
        where l.document_id = r.document_id and l.seq > r.seq);
    if v_row.id is null
       or (v_list = 'row_not_read' and v_tag is not null)
       or (v_list = 'points_not_on_list' and (v_tag is null or v_row.tag_text is null
         or not public.text_names_tag(v_row.tag_text, v_tag)
         or exists (select 1 from public.equipment q where q.project_id = v_row.project_id
           and q.tag_key = v_key and public.reads_equipment(q.id)))) then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    end if;
    v_project := v_row.project_id;
  else
    select * into v_equipment from public.equipment q where q.id = p_anchor_id;
    if v_equipment.id is null or not public.reads_equipment(p_anchor_id)
       or v_equipment.tag is distinct from v_tag then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    end if;
    v_project := v_equipment.project_id;
  end if;
  if v_project is null or not public.is_member(v_project)
     or public.access_level(v_project) not in ('full', 'limited') then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.feedback (project_id, subject_kind, subject_id, subject_key, subject_version,
    category, comment, author_id, detail)
  values (v_project, 'points_reconciliation_item', p_anchor_id,
    'trade_points_reconciliation', 1, p_category, nullif(btrim(p_comment), ''), auth.uid(),
    jsonb_build_object('list', v_list, 'tag', v_tag, 'anchor_id', p_anchor_id))
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.reads_points_reading, public.record_points_reading,
  public.send_points_feedback from public, anon, authenticated, service_role;
-- reads_points_reading is the predicate of the readings' policy: called by the caller.
grant execute on function public.reads_points_reading, public.record_points_reading,
  public.send_points_feedback to authenticated;
