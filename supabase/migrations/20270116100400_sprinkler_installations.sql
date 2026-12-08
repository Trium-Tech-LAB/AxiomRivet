-- R68 (docs/RULES-SPRINKLER.md): the installations (valve sets) of a sprinkler work package, each
-- with the number of heads a document states for it, entered by a person of ours and cited from
-- the document (invariant 2), as R61 does for the safety zones of the fire safety system. A row
-- comes from the hydraulic calculation note (source `note`) or from the valve set schedule
-- (source `schedule`). The application reconciles the two with each other, with the schedules and
-- bills in force and, when a person switches that source on and R21 has read tags, with the
-- drawings (invariant 5); the database only keeps what the person entered. Head counts are never
-- compared with drawings: R21 reads equipment tags and a head carries none. Insert-only: the latest
-- row of an installation of a document is current, a withdrawn row removes it. Fire safety: the
-- feature subject is marked fire safety, so only possible gaps are listed, never an item found, and
-- the insurer's or certifier's approval is never implied.

-- 1. Table --------------------------------------------------------------------------------------------

-- An installation's key: NFKC, spaces collapsed, case folded, as the screen compares tags
-- (src/lib/sprinkler/reconcile.ts, installationKey), so that "PA 1" corrected replaces "pa  1".
create function public.installation_key(p text) returns text
language sql immutable set search_path = '' as $$
  select lower(regexp_replace(normalize(btrim(p), nfkc), '\s+', ' ', 'g'));
$$;

create table public.sprinkler_installation_row (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  -- Where the document comes from, derived from the register entry by the guard below.
  source text not null check (source in ('note', 'schedule')),
  -- The valve set as its document writes it, NFKC and its spaces collapsed, shaped as a tag so
  -- that a possible gap on it can always be reported (public.send_sprinkler_feedback).
  installation text not null check (installation = regexp_replace(normalize(btrim(installation), nfkc), '\s+', ' ', 'g')
    and installation ~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$'),
  -- The number of heads the document states for this installation; null when it states none.
  heads integer check (heads between 0 and 100000),
  fragment_id uuid,
  passage text check (passage is null or char_length(btrim(passage)) between 1 and 2000),
  withdrawn boolean not null default false,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id),
  -- A row cites the document; a withdrawal cites nothing and states no head.
  check (withdrawn = (fragment_id is null)),
  check (withdrawn = (passage is null)),
  check (not withdrawn or heads is null),
  unique (id, project_id)
);
create index sprinkler_installation_row_document_idx
  on public.sprinkler_installation_row (document_id, seq desc);

-- The document is an execution document of the register in a sprinkler work package: the hydraulic
-- calculation note (a calculation note) or the valve set schedule (a register entry of kind
-- `other`), nothing else (the most cautious reading); the source is the one the entry's kind gives,
-- and the passage is an exact substring of one of its fragments.
create function public.sprinkler_installation_row_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_source text;
begin
  select case e.kind when 'calculation_note' then 'note' when 'other' then 'schedule' end
  into v_source
  from public.document d
  join public.register_entry e on e.id = d.register_entry_id
  join public.work_package w on w.id = e.work_package_id
  where d.id = new.document_id and d.type = 'execution_document' and w.trade = 'sprinkler';
  if v_source is null or v_source <> new.source then
    raise exception 'document % is not a sprinkler calculation note or valve set schedule of the register as % ',
      new.document_id, new.source
      using errcode = 'AR071';
  end if;
  if not new.withdrawn and not exists (
    select 1 from public.fragment f
    where f.id = new.fragment_id and f.document_id = new.document_id
      and strpos(f.text, new.passage) > 0
  ) then
    raise exception 'the cited passage is not an exact substring of a fragment of this document'
      using errcode = 'AR071';
  end if;
  return new;
end;
$$;
create trigger sprinkler_installation_row_guard before insert on public.sprinkler_installation_row
for each row execute function public.sprinkler_installation_row_guard();

create trigger sprinkler_installation_row_refuse_update before update on public.sprinkler_installation_row
for each row execute function public.refuse_update();
create trigger sprinkler_installation_row_refuse_delete before delete on public.sprinkler_installation_row
for each row execute function public.refuse_delete();
create trigger sprinkler_installation_row_refuse_truncate before truncate on public.sprinkler_installation_row
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.sprinkler_installation_row
for each row execute function public.audit_row();

alter table public.sprinkler_installation_row enable row level security;
create policy second_factor on public.sprinkler_installation_row as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- Our accounts, within their work packages; a design office reads nothing of it.
create policy sprinkler_installation_row_select on public.sprinkler_installation_row
  for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())));

revoke all on public.sprinkler_installation_row from anon, authenticated;
grant select on public.sprinkler_installation_row to authenticated;
revoke insert, update, delete, truncate on public.sprinkler_installation_row from service_role;
revoke all on sequence public.sprinkler_installation_row_seq_seq from anon, authenticated;

-- 2. Function -----------------------------------------------------------------------------------------

-- A producer or checker of ours within the document's scope records a row (a new version of the
-- row of the same installation of the same document replaces it) or withdraws a current one.
-- `p_source` is optional: given, it is checked against the one the register entry gives.
create function public.record_sprinkler_installation_row(
  p_document_id uuid,
  p_installation text,
  p_heads integer default null,
  p_fragment_id uuid default null,
  p_passage text default null,
  p_withdrawn boolean default false,
  p_source text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
  v_source text;
  v_tag constant text :=
    regexp_replace(normalize(btrim(coalesce(p_installation, '')), nfkc), '\s+', ' ', 'g');
begin
  perform public.require_aal2();
  v_project := public.require_note_checker(p_document_id);
  select case e.kind when 'calculation_note' then 'note' when 'other' then 'schedule' end
  into v_source
  from public.document d
  join public.register_entry e on e.id = d.register_entry_id
  join public.work_package w on w.id = e.work_package_id
  where d.id = p_document_id and d.type = 'execution_document' and w.trade = 'sprinkler';
  if v_source is null or (p_source is not null and p_source <> v_source) then
    raise exception 'document % is not a sprinkler calculation note or valve set schedule of the register',
      p_document_id
      using errcode = 'AR071';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    'axr.sprinkler_installation_row:' || p_document_id::text || ':' || lower(v_tag), 0));
  if p_withdrawn and not exists (
    select 1 from (
      select r.withdrawn from public.sprinkler_installation_row r
      where r.document_id = p_document_id
        and public.installation_key(r.installation) = lower(v_tag)
      order by r.seq desc limit 1
    ) c where not c.withdrawn
  ) then
    raise exception 'installation % is not a current row of this document', p_installation
      using errcode = 'check_violation';
  end if;
  insert into public.sprinkler_installation_row (project_id, document_id, source, installation,
    heads, fragment_id, passage, withdrawn, author_id)
  values (v_project, p_document_id, v_source, v_tag,
    case when p_withdrawn then null else p_heads end,
    case when p_withdrawn then null else p_fragment_id end,
    case when p_withdrawn then null else p_passage end,
    p_withdrawn, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- The current rows of a project that the caller reads (the latest of each installation of each
-- document, a withdrawn one removing it), for the check of a report below.
create function public.sprinkler_current_rows(p_project uuid)
returns setof public.sprinkler_installation_row
language sql stable security definer set search_path = '' as $$
  select r.* from public.sprinkler_installation_row r
  where r.project_id = p_project and not r.withdrawn
    and public.can_read_document(r.document_id)
    and not exists (select 1 from public.sprinkler_installation_row l
      where l.document_id = r.document_id and l.seq > r.seq
        and public.installation_key(l.installation) = public.installation_key(r.installation));
$$;

revoke execute on function public.sprinkler_installation_row_guard, public.installation_key,
  public.record_sprinkler_installation_row, public.sprinkler_current_rows
  from public, anon, authenticated;
grant execute on function public.record_sprinkler_installation_row to authenticated;

-- 3. Feedback on an item of the reconciliation (computed when read, like R27's and R61's) ---------

insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'sprinkler_reconciliation', 1, true, true);

alter table public.feedback drop constraint feedback_detail_computed;
alter table public.feedback add constraint feedback_detail_computed
  check ((subject_kind in ('duration_value', 'smoke_reconciliation_item',
    'lighting_reconciliation_item', 'fire_detection_reconciliation_item',
    'sprinkler_reconciliation_item')) = (detail is not null));

-- send_feedback refuses it, as it refuses every computed result: require_scope_of returns.
do $$
declare
  v_def text;
  v_old constant text :=
    E'when \'duration_value\', \'smoke_reconciliation_item\', \'lighting_reconciliation_item\', \'fire_detection_reconciliation_item\' then';
begin
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if position(v_old in v_def) = 0 then
    raise exception 'require_scope_of: expected its computed-result branch';
  end if;
  execute replace(v_def, v_old,
    E'when \'duration_value\', \'smoke_reconciliation_item\', \'lighting_reconciliation_item\', \'fire_detection_reconciliation_item\', \'sprinkler_reconciliation_item\' then');
end;
$$;

-- A possible gap of the reconciliation, or one of its lists as a whole (no row, no tag) for a
-- "missed". The database checks that what is reported is what the caller reads, as the screen
-- lists it:
--   rows of a document: not_sought, schedules_missing, drawings_missing, heads_not_stated (the
--     row, its installation as written, the row stating no head);
--   installation_in_note_not_in_schedule, installation_in_schedule_not_in_note: the row of the
--     source named, and no current row of the other source for that installation although the
--     other source has rows;
--   heads_differ: the row of the note, and a current row of the schedule for the same installation
--     stating another head count;
--   schedules_extra, drawings_extra: a listing or drawing, its tag, no row.
create function public.send_sprinkler_feedback(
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
  v_row public.sprinkler_installation_row;
  v_other public.sprinkler_installation_row;
  v_id uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null or p_anchor_id is null or p_locator is null
     or jsonb_typeof(p_locator) <> 'object'
     or v_list is null or v_list not in ('not_sought', 'schedules_missing', 'schedules_extra',
       'drawings_missing', 'drawings_extra', 'installation_in_note_not_in_schedule',
       'installation_in_schedule_not_in_note', 'heads_differ', 'heads_not_stated')
     or (v_tag is not null and v_tag !~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$')
     or coalesce(p_locator ->> 'zone_id', '') !~ ('(' || v_uuid || ')|^$') then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  v_zone := nullif(p_locator ->> 'zone_id', '')::uuid;
  if v_zone is null and v_tag is null then
    -- The list as a whole, of the project's reconciliation: the anchor is the project.
    v_project := p_anchor_id;
    -- A sprinkler package the caller reads (expert review of 1.5: an account limited to another
    -- package sends nothing on it).
    if not exists (select 1 from public.work_package w
                   where w.project_id = p_anchor_id and w.trade = 'sprinkler'
                     and public.in_scope(p_anchor_id, w.id)) then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    end if;
  else
    select d.project_id into v_project from public.document d where d.id = p_anchor_id;
    if v_project is null or not public.can_read_document(p_anchor_id) then
      raise exception 'result not found' using errcode = 'insufficient_privilege';
    end if;
    if v_list in ('schedules_extra', 'drawings_extra') then
      if v_zone is not null or v_tag is null
          or not public.document_in_trade(p_anchor_id, 'sprinkler') then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
      if v_list = 'drawings_extra' and not exists (
          select 1 from public.tag_occurrence o
          where o.document_id = p_anchor_id and o.tag = v_tag) then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
    else
      -- An item of a row: the current row of its installation, never one a later row replaced.
      select * into v_row from public.sprinkler_current_rows(v_project) r
      where r.id = v_zone and r.document_id = p_anchor_id;
      if v_zone is null or v_tag is null or v_row.id is null or v_tag <> v_row.installation then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
      if v_list = 'heads_not_stated' and v_row.heads is not null then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
      if v_list in ('installation_in_note_not_in_schedule', 'installation_in_schedule_not_in_note')
         and (v_row.source <> (case v_list when 'installation_in_note_not_in_schedule'
                then 'note' else 'schedule' end)
              -- Compared only when each source has a current row; listed when the other holds none
              -- of this installation.
              or not exists (select 1 from public.sprinkler_current_rows(v_project) o
                where o.source <> v_row.source)
              or exists (select 1 from public.sprinkler_current_rows(v_project) o
                where o.source <> v_row.source
                  and public.installation_key(o.installation)
                    = public.installation_key(v_row.installation))) then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
      if v_list = 'heads_differ' then
        select * into v_other from public.sprinkler_current_rows(v_project) o
        where o.source = 'schedule' and v_row.source = 'note' and o.heads is not null
          and v_row.heads is not null and o.heads <> v_row.heads
          and public.installation_key(o.installation) = public.installation_key(v_row.installation)
        limit 1;
        if v_other.id is null then
          raise exception 'result not found' using errcode = 'insufficient_privilege';
        end if;
      end if;
    end if;
  end if;
  if v_project is null or not public.is_member(v_project)
     or public.access_level(v_project) not in ('full', 'limited') then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.feedback (project_id, subject_kind, subject_id, subject_key, subject_version,
    category, comment, author_id, detail)
  values (v_project, 'sprinkler_reconciliation_item', p_anchor_id,
    'sprinkler_reconciliation', 1, p_category, nullif(btrim(p_comment), ''), auth.uid(),
    jsonb_build_object('list', v_list, 'tag', v_tag, 'zone_id', v_zone, 'anchor_id', p_anchor_id))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.send_sprinkler_feedback from public, anon, authenticated;
grant execute on function public.send_sprinkler_feedback to authenticated;
