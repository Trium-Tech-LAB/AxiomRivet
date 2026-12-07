-- R54 (docs/RULES-CFO.md): the emergency lighting units of an electrical power calculation note,
-- per room or escape route, entered by a person of ours and cited from the note (invariant 2), as
-- R27 does for smoke zones. The application reconciles them with the schedules and, when a person
-- switches that source on and R21 has read tags, the drawings (invariant 5); the database only
-- keeps what the person entered. Insert-only: the latest row of a zone of a note is current, a
-- withdrawn row removes the zone. Emergency lighting is a safety installation: the feature
-- subject is marked fire safety, so only possible gaps are listed, never an item found.

-- 1. Table --------------------------------------------------------------------------------------------

-- Tags as the screens write them, each once, in a one-dimensional array: a nested array passed to
-- the function directly (never by the screens) would pass the R27 check and break the screen that
-- reads it (expert review). Covers smoke_zone too.
create or replace function public.smoke_tags_valid(p_tags text[]) returns boolean
language sql immutable set search_path = '' as $$
  select (cardinality(p_tags) = 0 or array_ndims(p_tags) = 1)
    and cardinality(p_tags) <= 100
    and coalesce(bool_and(t ~ '^[A-Z][A-Z0-9]{0,9}[-_./ ]?[0-9]{1,6}[A-Z]{0,2}$'), true)
    and count(distinct t) = cardinality(p_tags)
  from unnest(p_tags) t;
$$;

create table public.lighting_zone (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  zone text not null check (char_length(btrim(zone)) between 1 and 100),
  -- Tags as the screens write them, each once (the rule of R27's smoke zones).
  units text[] not null default '{}' check (public.smoke_tags_valid(units)),
  fragment_id uuid,
  passage text check (passage is null or char_length(btrim(passage)) between 1 and 2000),
  withdrawn boolean not null default false,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id),
  -- A zone names at least one unit and cites the note; a withdrawal names and cites nothing.
  check (withdrawn = (fragment_id is null)),
  check (withdrawn = (passage is null)),
  check (withdrawn = (cardinality(units) = 0)),
  unique (id, project_id)
);
create index lighting_zone_document_idx on public.lighting_zone (document_id, seq desc);

-- The note is a calculation note of the register in an electrical power work package; the passage
-- is an exact substring of one of its fragments.
create function public.lighting_zone_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.document d
    join public.register_entry e on e.id = d.register_entry_id
    join public.work_package w on w.id = e.work_package_id
    where d.id = new.document_id and d.type = 'execution_document'
      and e.kind = 'calculation_note' and w.trade = 'electrical_power'
  ) then
    raise exception 'document % is not an electrical power note of the register', new.document_id
      using errcode = 'AR071';
  end if;
  if not new.withdrawn and not exists (
    select 1 from public.fragment f
    where f.id = new.fragment_id and f.document_id = new.document_id
      and strpos(f.text, new.passage) > 0
  ) then
    raise exception 'the cited passage is not an exact substring of a fragment of this note'
      using errcode = 'AR071';
  end if;
  return new;
end;
$$;
create trigger lighting_zone_guard before insert on public.lighting_zone
for each row execute function public.lighting_zone_guard();

create trigger lighting_zone_refuse_update before update on public.lighting_zone
for each row execute function public.refuse_update();
create trigger lighting_zone_refuse_delete before delete on public.lighting_zone
for each row execute function public.refuse_delete();
create trigger lighting_zone_refuse_truncate before truncate on public.lighting_zone
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.lighting_zone
for each row execute function public.audit_row();

alter table public.lighting_zone enable row level security;
create policy second_factor on public.lighting_zone as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- Our accounts, within their work packages; a design office reads nothing of it.
create policy lighting_zone_select on public.lighting_zone for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())));

revoke all on public.lighting_zone from anon, authenticated;
grant select on public.lighting_zone to authenticated;
revoke insert, update, delete, truncate on public.lighting_zone from service_role;
revoke all on sequence public.lighting_zone_seq_seq from anon, authenticated;

-- 2. Function -----------------------------------------------------------------------------------------

-- A producer or checker of ours within the note's scope records a zone (a new version of a zone of
-- the same name replaces it) or withdraws a current one.
create function public.record_lighting_zone(
  p_document_id uuid,
  p_zone text,
  p_units text[],
  p_fragment_id uuid default null,
  p_passage text default null,
  p_withdrawn boolean default false
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project := public.require_note_checker(p_document_id);
  perform pg_advisory_xact_lock(
    hashtextextended('axr.lighting_zone:' || p_document_id::text || ':' || lower(btrim(p_zone)), 0));
  if p_withdrawn and not exists (
    select 1 from (
      select z.withdrawn from public.lighting_zone z
      where z.document_id = p_document_id and lower(btrim(z.zone)) = lower(btrim(p_zone))
      order by z.seq desc limit 1
    ) c where not c.withdrawn
  ) then
    raise exception 'zone % is not a current zone of this note', p_zone
      using errcode = 'check_violation';
  end if;
  insert into public.lighting_zone (project_id, document_id, zone, units, fragment_id, passage,
    withdrawn, author_id)
  values (v_project, p_document_id, btrim(p_zone),
    case when p_withdrawn then '{}' else coalesce(p_units, '{}') end,
    case when p_withdrawn then null else p_fragment_id end,
    case when p_withdrawn then null else p_passage end,
    p_withdrawn, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.lighting_zone_guard, public.record_lighting_zone
  from public, anon, authenticated;
grant execute on function public.record_lighting_zone to authenticated;

-- 3. Feedback on an item of the reconciliation (computed when read, like R27's) ---------------------

insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'lighting_reconciliation', 1, true, true);

alter table public.feedback drop constraint feedback_detail_computed;
alter table public.feedback add constraint feedback_detail_computed
  check ((subject_kind in ('duration_value', 'smoke_reconciliation_item',
    'lighting_reconciliation_item')) = (detail is not null));

-- send_feedback refuses it, as it refuses every computed result: require_scope_of returns.
do $$
declare
  v_def text;
  v_old constant text := E'when \'duration_value\', \'smoke_reconciliation_item\' then';
begin
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if position(v_old in v_def) = 0 then
    raise exception 'require_scope_of: expected its computed-result branch';
  end if;
  execute replace(v_def, v_old,
    E'when \'duration_value\', \'smoke_reconciliation_item\', \'lighting_reconciliation_item\' then');
end;
$$;

-- Whether a document belongs to a package of `p_trade`, or to none (a listing common to every
-- package): what a reconciliation of that trade reads (R27, R54).
create function public.document_in_trade(p_document_id uuid, p_trade public.trade) returns boolean
language sql stable security definer set search_path = '' as $$
  with packages as (
    select l.work_package_id from public.document_work_package l
    where l.document_id = p_document_id
    union
    select e.work_package_id from public.document d
    join public.register_entry e on e.id = d.register_entry_id
    where d.id = p_document_id and e.work_package_id is not null
  )
  select not exists (select 1 from packages)
    or exists (
      select 1 from packages p join public.work_package w on w.id = p.work_package_id
      where w.trade = p_trade);
$$;
revoke execute on function public.document_in_trade from public, anon, authenticated;

-- Same body as 20270105100100, the smoke control branch now serving both reconciliations: an item
-- of a note is checked against the zone of that note that lists it, in its own table; an extra
-- against a document of the reconciliation's trade (or common to every package); a whole list
-- against a project with a package of that trade (expert review).
create or replace function public.send_item_feedback(
  p_subject_kind public.result_kind,
  p_anchor_id uuid,
  p_locator jsonb,
  p_category public.feedback_category,
  p_comment text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_project uuid;
  v_key text;
  v_detail jsonb;
  v_id uuid;
  v_duration text;
  v_kind text;
  v_wp uuid;
  v_today date := (now() at time zone 'Europe/Paris')::date;
  v_value integer;
  v_level text;
  v_n integer;
  v_total integer;
  v_k integer;
  v_m integer;
  v_found boolean := false;
  v_list text;
  v_tag text;
  v_zone uuid;
  v_trade public.trade;
begin
  perform public.require_aal2();
  if auth.uid() is null or p_anchor_id is null or p_locator is null
     or jsonb_typeof(p_locator) <> 'object' then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  case p_subject_kind
    when 'duration_value' then
      -- A calibrated value as resolved_durations gives it to this caller (an external account
      -- reads none, a limited one its own packages and the common scope); an entered or
      -- overridden value is a person's, not a result.
      v_duration := p_locator ->> 'duration';
      v_kind := p_locator ->> 'kind';
      if coalesce(p_locator ->> 'work_package_id', '') !~ ('(' || v_uuid || ')|^$') then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
      v_wp := nullif(p_locator ->> 'work_package_id', '')::uuid;
      if not public.is_member(p_anchor_id) then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
      select true, r.value, r.level, r.n, r.total, r.window_k, r.minimum_m
      into v_found, v_value, v_level, v_n, v_total, v_k, v_m
      from public.resolved_durations(p_anchor_id, v_today) r
      where r.duration::text = v_duration and r.kind::text = v_kind
        and r.work_package_id is not distinct from v_wp
        and r.override_id is null and r.level in ('scope', 'kind', 'computed')
      limit 1;
      if not coalesce(v_found, false) then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
      v_project := p_anchor_id;
      v_key := 'duration_calibration';
      v_detail := jsonb_build_object('duration', v_duration, 'work_package_id', v_wp,
        'kind', v_kind, 'value', v_value, 'level', v_level, 'n', v_n, 'total', v_total,
        'window_k', v_k, 'minimum_m', v_m, 'as_of', v_today);
    when 'smoke_reconciliation_item', 'lighting_reconciliation_item' then
      -- A possible gap of a reconciliation (smoke control, R27; emergency lighting, R54), or the list itself (no tag) for a "missed": never
      -- an item found, which the screen counts and does not list (fire safety).
      v_list := p_locator ->> 'list';
      v_tag := p_locator ->> 'tag';
      if v_list is null or v_list not in ('not_sought', 'schedules_missing', 'schedules_extra',
          'drawings_missing', 'drawings_extra')
        or (v_tag is not null and v_tag !~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$')
        or coalesce(p_locator ->> 'zone_id', '') !~ ('(' || v_uuid || ')|^$') then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
      v_zone := nullif(p_locator ->> 'zone_id', '')::uuid;
      v_trade := case p_subject_kind
        when 'smoke_reconciliation_item' then 'smoke_control'
        else 'electrical_power' end;
      if v_tag is null then
        -- The list as a whole, of the project's reconciliation: the anchor is the project.
        if v_zone is not null then
          raise exception 'result not found' using errcode = 'insufficient_privilege';
        end if;
        v_project := p_anchor_id;
        if not exists (
            select 1 from public.work_package w
            where w.project_id = p_anchor_id and w.trade = v_trade) then
          raise exception 'result not found' using errcode = 'insufficient_privilege';
        end if;
      else
        -- An item: the note that lists it, or the schedule or drawing that shows it, read by the
        -- caller (one refusal whether it does not exist or is not readable).
        select d.project_id into v_project from public.document d where d.id = p_anchor_id;
        if v_project is null or not public.can_read_document(p_anchor_id) then
          raise exception 'result not found' using errcode = 'insufficient_privilege';
        end if;
        if v_list in ('not_sought', 'schedules_missing', 'drawings_missing') then
          -- An item of a calculation note: the zone of that note that lists the tag.
          if v_zone is null or not (
              (p_subject_kind = 'smoke_reconciliation_item' and exists (
                select 1 from public.smoke_zone z
                where z.id = v_zone and z.document_id = p_anchor_id
                  and v_tag = any (z.fans || z.devices)))
              or (p_subject_kind = 'lighting_reconciliation_item' and exists (
                select 1 from public.lighting_zone z
                where z.id = v_zone and z.document_id = p_anchor_id
                  and v_tag = any (z.units)))) then
            raise exception 'result not found' using errcode = 'insufficient_privilege';
          end if;
        elsif v_zone is not null or not public.document_in_trade(p_anchor_id, v_trade) then
          raise exception 'result not found' using errcode = 'insufficient_privilege';
        elsif v_list = 'drawings_extra' and not exists (
            select 1 from public.tag_occurrence o
            where o.document_id = p_anchor_id and o.tag = v_tag) then
          -- A tag read on that drawing.
          raise exception 'result not found' using errcode = 'insufficient_privilege';
        end if;
        -- schedules_extra: the listing's rows are parsed when the screen reads them, not stored,
        -- so the tag is kept as the person reported it, on a listing the caller reads.
      end if;
      v_key := case p_subject_kind
        when 'smoke_reconciliation_item' then 'smoke_reconciliation'
        else 'lighting_reconciliation' end;
      v_detail := jsonb_build_object('list', v_list, 'tag', v_tag, 'zone_id', v_zone,
        'anchor_id', p_anchor_id);
    else
      raise exception 'result not found' using errcode = 'insufficient_privilege';
  end case;
  if v_project is null or not public.is_member(v_project) then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.feedback (project_id, subject_kind, subject_id, subject_key, subject_version,
    category, comment, author_id, detail)
  values (v_project, p_subject_kind, p_anchor_id, v_key, 1, p_category,
    nullif(btrim(p_comment), ''), auth.uid(), v_detail)
  returning id into v_id;
  return v_id;
end;
$$;

