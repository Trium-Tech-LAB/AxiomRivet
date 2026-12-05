-- R27: the smoke zones of a smoke control note, each with the fans and operated safety devices the
-- note gives it, entered by a person of ours and cited from the note (invariant 2). The application
-- reconciles them with the schedules and, when R21 has read tags, the drawings (invariant 5); the
-- database only keeps what the person entered. Insert-only: the latest row of a zone of a note is
-- current, a withdrawn row removes the zone.

-- 1. Table --------------------------------------------------------------------------------------------

-- Tags as the screens write them (R21's tag_occurrence form), each once.
create function public.smoke_tags_valid(p_tags text[]) returns boolean
language sql immutable set search_path = '' as $$
  select cardinality(p_tags) <= 100
    and coalesce(bool_and(t ~ '^[A-Z][A-Z0-9]{0,9}[-_./ ]?[0-9]{1,6}[A-Z]{0,2}$'), true)
    and count(distinct t) = cardinality(p_tags)
  from unnest(p_tags) t;
$$;

create table public.smoke_zone (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  zone text not null check (char_length(btrim(zone)) between 1 and 100),
  fans text[] not null default '{}' check (public.smoke_tags_valid(fans)),
  devices text[] not null default '{}' check (public.smoke_tags_valid(devices)),
  fragment_id uuid,
  passage text check (passage is null or char_length(btrim(passage)) between 1 and 2000),
  withdrawn boolean not null default false,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id),
  -- A zone names at least one item and cites the note; a withdrawal names and cites nothing.
  check (withdrawn = (fragment_id is null)),
  check (withdrawn = (passage is null)),
  check (withdrawn = (cardinality(fans) + cardinality(devices) = 0)),
  check (not (fans && devices)),
  unique (id, project_id)
);
create index smoke_zone_document_idx on public.smoke_zone (document_id, seq desc);

-- The note is a calculation note of the register in a smoke control work package; the passage is
-- an exact substring of one of its fragments.
create function public.smoke_zone_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.document d
    join public.register_entry e on e.id = d.register_entry_id
    join public.work_package w on w.id = e.work_package_id
    where d.id = new.document_id and d.type = 'execution_document'
      and e.kind = 'calculation_note' and w.trade = 'smoke_control'
  ) then
    raise exception 'document % is not a smoke control note of the register', new.document_id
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
create trigger smoke_zone_guard before insert on public.smoke_zone
for each row execute function public.smoke_zone_guard();

create trigger smoke_zone_refuse_update before update on public.smoke_zone
for each row execute function public.refuse_update();
create trigger smoke_zone_refuse_delete before delete on public.smoke_zone
for each row execute function public.refuse_delete();
create trigger smoke_zone_refuse_truncate before truncate on public.smoke_zone
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.smoke_zone
for each row execute function public.audit_row();

alter table public.smoke_zone enable row level security;
create policy second_factor on public.smoke_zone as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- Our accounts, within their work packages; a design office reads nothing of it.
create policy smoke_zone_select on public.smoke_zone for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())));

revoke all on public.smoke_zone from anon, authenticated;
grant select on public.smoke_zone to authenticated;
revoke insert, update, delete, truncate on public.smoke_zone from service_role;
revoke all on sequence public.smoke_zone_seq_seq from anon, authenticated;

-- 2. Function -----------------------------------------------------------------------------------------

-- A producer or checker of ours within the note's scope records a zone (a new version of a zone of
-- the same name replaces it) or withdraws a current one.
create function public.record_smoke_zone(
  p_document_id uuid,
  p_zone text,
  p_fans text[],
  p_devices text[],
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
    hashtextextended('axr.smoke_zone:' || p_document_id::text || ':' || lower(btrim(p_zone)), 0));
  if p_withdrawn and not exists (
    select 1 from (
      select z.withdrawn from public.smoke_zone z
      where z.document_id = p_document_id and lower(btrim(z.zone)) = lower(btrim(p_zone))
      order by z.seq desc limit 1
    ) c where not c.withdrawn
  ) then
    raise exception 'zone % is not a current zone of this note', p_zone
      using errcode = 'check_violation';
  end if;
  insert into public.smoke_zone (project_id, document_id, zone, fans, devices, fragment_id,
    passage, withdrawn, author_id)
  values (v_project, p_document_id, btrim(p_zone),
    case when p_withdrawn then '{}' else coalesce(p_fans, '{}') end,
    case when p_withdrawn then '{}' else coalesce(p_devices, '{}') end,
    case when p_withdrawn then null else p_fragment_id end,
    case when p_withdrawn then null else p_passage end,
    p_withdrawn, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 3. Grants -------------------------------------------------------------------------------------------

revoke execute on function public.smoke_tags_valid, public.smoke_zone_guard,
  public.record_smoke_zone from public, anon, authenticated;
grant execute on function public.smoke_tags_valid, public.record_smoke_zone to authenticated;
