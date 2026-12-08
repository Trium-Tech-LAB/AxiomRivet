-- Audit lot 4 (J8): a calculation note could leave internal checking with one item and nothing
-- pending, whatever part of it had been read: the inventory advances twenty passages a run, and
-- nothing recorded which passages a run had examined.
--
-- Each passage a run examines is now recorded, whether it gave an item or not. The note's screen
-- counts the passages that hold a number and those examined, and the verification of the index
-- waits for the rest, or takes the checker's reason for verifying without it.

create table public.note_fragment_examined (
  document_id uuid not null,
  fragment_id uuid not null references public.fragment (id) on delete cascade,
  project_id uuid not null references public.project (id) on delete cascade,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (document_id, fragment_id),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade
);

create trigger note_fragment_examined_refuse_update before update
on public.note_fragment_examined for each row execute function public.refuse_update();
create trigger note_fragment_examined_refuse_delete before delete
on public.note_fragment_examined for each row execute function public.refuse_delete();
create trigger note_fragment_examined_refuse_truncate before truncate
on public.note_fragment_examined for each statement execute function public.refuse_truncate();

alter table public.note_fragment_examined enable row level security;
create policy second_factor on public.note_fragment_examined as restrictive for all
  to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- Read with the note: by whoever reads its document.
create policy note_fragment_examined_select on public.note_fragment_examined for select
  to authenticated using (document_id in (select d.id from public.document d));
revoke all on public.note_fragment_examined from anon, authenticated;
grant select on public.note_fragment_examined to authenticated;
revoke insert, update, delete, truncate on public.note_fragment_examined from service_role;

/**
 * Records the passages of a note a run examined: one of ours who proposes its inventory
 * (require_note_checker). A passage of another document is left out.
 */
create function public.record_note_examined(p_document_id uuid, p_fragment_ids uuid[])
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_count integer;
begin
  perform public.require_aal2();
  v_project := public.require_note_checker(p_document_id);
  insert into public.note_fragment_examined (document_id, fragment_id, project_id, author_id)
  select p_document_id, f.id, v_project, auth.uid()
  from public.fragment f
  where f.document_id = p_document_id and f.id = any (coalesce(p_fragment_ids, '{}'))
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function public.record_note_examined from public, anon;
grant execute on function public.record_note_examined to authenticated;

-- The passages of a note that hold a number, and those among them a run examined or an item
-- cites. Not exposed: read through note_coverage, and by the guard.
create function public.note_passages(p_document_id uuid)
returns table (with_number integer, examined integer)
language sql stable security definer set search_path = '' as $$
  select count(*)::integer,
    count(*) filter (where exists (
        select 1 from public.note_fragment_examined x
        where x.document_id = f.document_id and x.fragment_id = f.id)
      or exists (
        select 1 from public.note_item i
        where i.document_id = f.document_id and i.fragment_id = f.id))::integer
  from public.fragment f
  where f.document_id = p_document_id and f.text ~ '[0-9]';
$$;
revoke execute on function public.note_passages from public, anon, authenticated;

/** For each calculation note the caller reads: its passages with a number, and those examined. */
create function public.note_coverage(p_project_id uuid)
returns table (document_id uuid, with_number integer, examined integer)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select d.id, p.with_number, p.examined
  from public.document d
  join public.register_entry e on e.id = d.register_entry_id
  cross join lateral public.note_passages(d.id) p
  where d.project_id = p_project_id and d.type = 'execution_document'
    and e.kind = 'calculation_note' and public.can_read_note(d.id);
$$;
revoke execute on function public.note_coverage from public, anon;
grant execute on function public.note_coverage to authenticated;

-- The verification of an index of a calculation note waits for every passage with a number to be
-- examined, or takes the checker's reason, kept with the act.
create function public.note_coverage_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_left integer;
begin
  if new.kind <> 'verified' or not exists (
    select 1 from public.register_entry e
    where e.id = new.entry_id and e.kind = 'calculation_note') then
    return new;
  end if;
  select coalesce(sum(p.with_number - p.examined), 0) into v_left
  from public.document d cross join lateral public.note_passages(d.id) p
  where d.register_entry_id = new.entry_id and d.index_label = new.index_label
    and d.type = 'execution_document';
  if v_left > 0 and nullif(btrim(new.reason), '') is null then
    raise exception 'the calculation note of index % has % passages with a number that no run examined',
      new.index_label, v_left using errcode = 'AR115';
  end if;
  return new;
end;
$$;
revoke execute on function public.note_coverage_guard from public, anon, authenticated;
-- After note_verification_guard (triggers fire in the order of their names): a note not read
-- or with pending items is said first.
create trigger note_verification_guard_coverage before insert on public.register_index_event
for each row execute function public.note_coverage_guard();
