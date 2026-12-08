-- R61 (docs/RULES-CFA.md): the rows of the correspondence table of the fire safety system, each a
-- safety zone with the detection zones that trigger it and the operated safety devices it acts on,
-- entered by a person of ours and cited from the table (invariant 2), as R27 does for smoke zones.
-- The application reconciles them with the smoke zones of R27, the schedules and, when a person
-- switches that source on and R21 has read tags, the drawings (invariant 5); the database only
-- keeps what the person entered. Insert-only: the latest row of a safety zone of a table is
-- current, a withdrawn row removes it. Fire safety: the feature subject is marked fire safety, so
-- only possible gaps are listed, never an item found, and the coordinator's role is never taken.

-- 1. Table --------------------------------------------------------------------------------------------

-- Detection zones as written in the table: labels, not tags (each once, at most 50).
create function public.detection_zones_valid(p_zones text[]) returns boolean
language sql immutable set search_path = '' as $$
  select (cardinality(p_zones) = 0 or array_ndims(p_zones) = 1)
    and cardinality(p_zones) <= 50
    and coalesce(bool_and(char_length(btrim(z)) between 1 and 40 and z = btrim(z)), true)
    and count(distinct z) = cardinality(p_zones)
  from unnest(p_zones) z;
$$;

-- A safety zone's key: NFKC, spaces collapsed, case folded, as the screen compares names
-- (src/lib/fire-detection/reconcile.ts, zoneKey), so that "ZF 1" corrected replaces "ZF  1".
create function public.safety_zone_key(p text) returns text
language sql immutable set search_path = '' as $$
  select lower(regexp_replace(normalize(btrim(p), nfkc), '\s+', ' ', 'g'));
$$;

create table public.correspondence_row (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  -- Stored as written once NFKC and its spaces collapsed, so that one key names one zone.
  safety_zone text not null check (char_length(safety_zone) between 1 and 100
    and safety_zone = regexp_replace(normalize(btrim(safety_zone), nfkc), '\s+', ' ', 'g')),
  detection_zones text[] not null default '{}' check (public.detection_zones_valid(detection_zones)),
  -- Tags as the screens write them, each once (the rule of R27's smoke zones).
  devices text[] not null default '{}' check (public.smoke_tags_valid(devices)),
  fragment_id uuid,
  passage text check (passage is null or char_length(btrim(passage)) between 1 and 2000),
  withdrawn boolean not null default false,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id),
  -- A row names at least one device and cites the table; a withdrawal names and cites nothing.
  check (withdrawn = (fragment_id is null)),
  check (withdrawn = (passage is null)),
  check (withdrawn = (cardinality(devices) = 0)),
  check (not withdrawn or cardinality(detection_zones) = 0),
  unique (id, project_id)
);
create index correspondence_row_document_idx on public.correspondence_row (document_id, seq desc);

-- The table is a document of the register in a low-current work package (the correspondence
-- table or the identity file, whatever its register kind); the passage is an exact substring of
-- one of its fragments.
create function public.correspondence_row_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.document d
    join public.register_entry e on e.id = d.register_entry_id
    join public.work_package w on w.id = e.work_package_id
    where d.id = new.document_id and d.type = 'execution_document' and w.trade = 'low_current'
  ) then
    raise exception 'document % is not a low-current document of the register', new.document_id
      using errcode = 'AR071';
  end if;
  if not new.withdrawn and not exists (
    select 1 from public.fragment f
    where f.id = new.fragment_id and f.document_id = new.document_id
      and strpos(f.text, new.passage) > 0
  ) then
    raise exception 'the cited passage is not an exact substring of a fragment of this table'
      using errcode = 'AR071';
  end if;
  return new;
end;
$$;
create trigger correspondence_row_guard before insert on public.correspondence_row
for each row execute function public.correspondence_row_guard();

create trigger correspondence_row_refuse_update before update on public.correspondence_row
for each row execute function public.refuse_update();
create trigger correspondence_row_refuse_delete before delete on public.correspondence_row
for each row execute function public.refuse_delete();
create trigger correspondence_row_refuse_truncate before truncate on public.correspondence_row
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.correspondence_row
for each row execute function public.audit_row();

alter table public.correspondence_row enable row level security;
create policy second_factor on public.correspondence_row as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- Our accounts, within their work packages; a design office reads nothing of it.
create policy correspondence_row_select on public.correspondence_row for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())));

revoke all on public.correspondence_row from anon, authenticated;
grant select on public.correspondence_row to authenticated;
revoke insert, update, delete, truncate on public.correspondence_row from service_role;
revoke all on sequence public.correspondence_row_seq_seq from anon, authenticated;

-- 2. Function -----------------------------------------------------------------------------------------

-- A producer or checker of ours within the table's scope records a row (a new version of a row of
-- the same safety zone replaces it) or withdraws a current one.
create function public.record_correspondence_row(
  p_document_id uuid,
  p_safety_zone text,
  p_detection_zones text[],
  p_devices text[],
  p_fragment_id uuid default null,
  p_passage text default null,
  p_withdrawn boolean default false
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
  v_zone constant text :=
    regexp_replace(normalize(btrim(coalesce(p_safety_zone, '')), nfkc), '\s+', ' ', 'g');
begin
  perform public.require_aal2();
  v_project := public.require_note_checker(p_document_id);
  perform pg_advisory_xact_lock(hashtextextended(
    'axr.correspondence_row:' || p_document_id::text || ':' || lower(v_zone), 0));
  if p_withdrawn and not exists (
    select 1 from (
      select r.withdrawn from public.correspondence_row r
      where r.document_id = p_document_id
        and public.safety_zone_key(r.safety_zone) = lower(v_zone)
      order by r.seq desc limit 1
    ) c where not c.withdrawn
  ) then
    raise exception 'safety zone % is not a current row of this table', p_safety_zone
      using errcode = 'check_violation';
  end if;
  insert into public.correspondence_row (project_id, document_id, safety_zone, detection_zones,
    devices, fragment_id, passage, withdrawn, author_id)
  values (v_project, p_document_id, v_zone,
    case when p_withdrawn then '{}' else coalesce(p_detection_zones, '{}') end,
    case when p_withdrawn then '{}' else coalesce(p_devices, '{}') end,
    case when p_withdrawn then null else p_fragment_id end,
    case when p_withdrawn then null else p_passage end,
    p_withdrawn, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.correspondence_row_guard, public.record_correspondence_row,
  public.detection_zones_valid, public.safety_zone_key from public, anon, authenticated;
grant execute on function public.record_correspondence_row to authenticated;

-- 3. Feedback on an item of the reconciliation (computed when read, like R27's) ---------------------

insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'fire_detection_reconciliation', 1, true, true);

alter table public.feedback drop constraint feedback_detail_computed;
alter table public.feedback add constraint feedback_detail_computed
  check ((subject_kind in ('duration_value', 'smoke_reconciliation_item',
    'lighting_reconciliation_item', 'fire_detection_reconciliation_item')) = (detail is not null));

-- send_feedback refuses it, as it refuses every computed result: require_scope_of returns.
do $$
declare
  v_def text;
  v_old constant text :=
    E'when \'duration_value\', \'smoke_reconciliation_item\', \'lighting_reconciliation_item\' then';
begin
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if position(v_old in v_def) = 0 then
    raise exception 'require_scope_of: expected its computed-result branch';
  end if;
  execute replace(v_def, v_old,
    E'when \'duration_value\', \'smoke_reconciliation_item\', \'lighting_reconciliation_item\', \'fire_detection_reconciliation_item\' then');
end;
$$;

-- A possible gap of the reconciliation, or one of its lists as a whole (no zone, no tag) for a
-- "missed". The database checks that what is reported is what the caller reads: a table's row and
-- its device, a smoke zone and its item, a listing or drawing of the low-current trade.
--   rows of the table: not_sought, schedules_missing, drawings_missing, operated_item_not_in_zone
--     (the row and one of its devices), row_zone_not_smoke (the row, no tag);
--   zones of a smoke control note: smoke_zone_without_row (the zone, no tag),
--     smoke_item_not_operated, smoke_item_not_read (the zone and one of its fans or devices);
--   schedules_extra, drawings_extra: a listing or drawing, its tag, no zone.
create function public.send_fire_detection_feedback(
  p_anchor_id uuid,
  p_locator jsonb,
  p_category public.feedback_category,
  p_comment text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_list text := p_locator ->> 'list';
  v_tag text := p_locator ->> 'tag';
  v_zone uuid;
  v_project uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null or p_anchor_id is null or p_locator is null
     or jsonb_typeof(p_locator) <> 'object'
     or v_list is null or v_list not in ('not_sought', 'schedules_missing', 'schedules_extra',
       'drawings_missing', 'drawings_extra', 'operated_item_not_in_zone', 'row_zone_not_smoke',
       'smoke_zone_without_row', 'smoke_item_not_operated', 'smoke_item_not_read')
     or (v_tag is not null and v_tag !~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$')
     or coalesce(p_locator ->> 'zone_id', '') !~ ('(' || v_uuid || ')|^$') then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  v_zone := nullif(p_locator ->> 'zone_id', '')::uuid;
  if v_zone is null and v_tag is null then
    -- The list as a whole, of the project's reconciliation: the anchor is the project.
    v_project := p_anchor_id;
    if not exists (select 1 from public.work_package w
                   where w.project_id = p_anchor_id and w.trade = 'low_current') then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    end if;
  else
    select d.project_id into v_project from public.document d where d.id = p_anchor_id;
    if v_project is null or not public.can_read_document(p_anchor_id) then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    end if;
    if v_list in ('not_sought', 'schedules_missing', 'drawings_missing',
        'operated_item_not_in_zone', 'row_zone_not_smoke') then
      if v_zone is null or (v_list = 'row_zone_not_smoke') <> (v_tag is null) or not exists (
          select 1 from public.correspondence_row r
          where r.id = v_zone and r.document_id = p_anchor_id and not r.withdrawn
            and (v_tag is null or v_tag = any (r.devices))
            -- The current row of its safety zone, never one a later row replaced.
            and not exists (select 1 from public.correspondence_row l
              where l.document_id = r.document_id and l.seq > r.seq
                and public.safety_zone_key(l.safety_zone) = public.safety_zone_key(r.safety_zone))) then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
    elsif v_list in ('smoke_zone_without_row', 'smoke_item_not_operated', 'smoke_item_not_read') then
      if v_zone is null or (v_list = 'smoke_zone_without_row') <> (v_tag is null) or not exists (
          select 1 from public.smoke_zone z
          where z.id = v_zone and z.document_id = p_anchor_id and not z.withdrawn
            and (v_tag is null or v_tag = any (z.fans || z.devices))
            -- The current version of its zone (R27's key), never one a later entry replaced.
            and not exists (select 1 from public.smoke_zone l
              where l.document_id = z.document_id and l.seq > z.seq
                and lower(btrim(l.zone)) = lower(btrim(z.zone)))) then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
    elsif v_zone is not null or v_tag is null
        or not public.document_in_trade(p_anchor_id, 'low_current') then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    elsif v_list = 'drawings_extra' and not exists (
        select 1 from public.tag_occurrence o
        where o.document_id = p_anchor_id and o.tag = v_tag) then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    end if;
  end if;
  if v_project is null or not public.is_member(v_project)
     or public.access_level(v_project) not in ('full', 'limited') then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.feedback (project_id, subject_kind, subject_id, subject_key, subject_version,
    category, comment, author_id, detail)
  values (v_project, 'fire_detection_reconciliation_item', p_anchor_id,
    'fire_detection_reconciliation', 1, p_category, nullif(btrim(p_comment), ''), auth.uid(),
    jsonb_build_object('list', v_list, 'tag', v_tag, 'zone_id', v_zone, 'anchor_id', p_anchor_id))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.send_fire_detection_feedback from public, anon, authenticated;
grant execute on function public.send_fire_detection_feedback to authenticated;
