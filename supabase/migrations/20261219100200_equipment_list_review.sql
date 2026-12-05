-- R22b, adversarial review.
--   1. A tag is found in a text by R21's rules (src/lib/tags/pattern.ts): dash look-alikes read
--      as "-", the separator is optional between the prefix and the number only, and the tag
--      stands apart (no letter or digit, nor one joined by "-", "_" or ".", before or after). The
--      earlier matcher glued a following number onto the tag ("VEX-02 1 200 m3/h") and missed
--      Word's non-breaking hyphen. It now takes the tag as written, so a prefix ending with a
--      digit splits where the tag has its separator.
--   2. A row of a schedule or a bill is the source of a line of its own package, or of a piece
--      common to every package.
--   3. A note item is a source, and flags, by its current version only.
--   4. A drawing read after its index was deposited flags the lines whose tags the reading finds,
--      once: the deposit could not see them. Lines the deposit flagged are not flagged twice.

drop function public.text_names_tag(text, text);

/** The text names the tag, as R21 finds a tag: "CTA 01", "CTA‑01" and "cta-01" alike. */
create function public.text_names_tag(p_text text, p_tag text) returns boolean
language sql immutable set search_path = '' as $$
  select p_tag ~ '^[A-Z][A-Z0-9]{0,9}[-_./ ]?[0-9]{1,6}[A-Z]{0,2}$'
    and regexp_replace(upper(p_text), '[\u2010-\u2015\u2212]', '-', 'g')
      ~ ('(?<![[:alnum:]]|[[:alnum:]][-_.])'
        || regexp_replace(p_tag, '[-_./ ]?[0-9]+[A-Z]{0,2}$', '')
        || '[-_./ ]?' || substring(p_tag from '[0-9]+[A-Z]{0,2}$')
        || '(?![[:alnum:]]|[-_.][[:alnum:]])');
$$;
revoke execute on function public.text_names_tag from public, anon;
grant execute on function public.text_names_tag to authenticated;

create or replace function public.record_equipment_line(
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
          array_to_string(i.inputs, ' ')), v_tag)
        -- The item's current version, as the proposals list it.
        and not exists (select 1 from public.note_item n
          where n.item_id = i.item_id and n.seq > i.seq)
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
        and public.text_names_tag(f.text, v_tag)
        -- A piece common to every package, or one of the line's package.
        and (not exists (select 1 from public.document_work_package w where w.document_id = d.id)
          or exists (select 1 from public.document_work_package w
            where w.document_id = d.id and w.work_package_id = p_work_package_id))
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


create or replace function public.flag_equipment(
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
      and case when p_text is not null then public.text_names_tag(p_text, q.tag)
        else exists (
          select 1 from public.tag_occurrence o
          where o.document_id in (select id from entry_documents)
            and regexp_replace(o.tag, '[-_./ ]', '', 'g') = q.tag_key
        ) or exists (
          select 1 from public.equipment_placement p
          where p.equipment_id = q.id and p.document_id in (select id from entry_documents)
        ) or exists (
          -- The current version of each item, unless rejected.
          select 1 from public.note_item i
          where i.document_id in (select id from entry_documents) and i.status <> 'rejected'
            and not exists (select 1 from public.note_item n
              where n.item_id = i.item_id and n.seq > i.seq)
            and public.text_names_tag(concat_ws(' ', i.quantity, i.passage,
              array_to_string(i.inputs, ' ')), q.tag)
        )
      end
  ) x
  order by x.equipment_id, x.rank, x.link_id
  on conflict do nothing;
end;
$$;


/**
 * The first reading of a drawing at an index already deposited: the lines whose tags it finds are
 * flagged as that index's, in the reading person's transaction. A line already flagged for that
 * index is not flagged again.
 */
create function public.flag_equipment_of_reading() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_entry uuid;
  v_label text;
  v_event uuid;
begin
  if exists (select 1 from public.tag_reading r
      where r.document_id = new.document_id and r.id <> new.id) then
    return null;
  end if;
  select d.register_entry_id, d.index_label into v_entry, v_label
  from public.document d where d.id = new.document_id;
  select v.id into v_event from public.register_index_event v
  where v.entry_id = v_entry and v.index_label = v_label
    and (v.kind = 'deposited'
      or exists (select 1 from public.index_file f where f.event_id = v.id))
  order by v.seq limit 1;
  if v_event is not null then
    perform public.flag_equipment(v_entry, 'new_index', v_label, v_event, null, null,
      new.author_id, null);
  end if;
  return null;
end;
$$;
-- After the occurrences: record_tag_reading inserts them in the same statement sequence, so the
-- trigger is deferred to the end of the transaction.
create constraint trigger flag_equipment after insert on public.tag_reading
deferrable initially deferred
for each row execute function public.flag_equipment_of_reading();

revoke execute on function public.flag_equipment_of_reading from public, anon, authenticated;
