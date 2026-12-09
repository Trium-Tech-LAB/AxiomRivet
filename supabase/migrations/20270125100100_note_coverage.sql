-- Audit lot 4 (J8): a calculation note could leave internal checking with one item and nothing
-- pending, whatever part of it had been read: the inventory advances twenty passages a run, and
-- nothing recorded which passages a run had examined.
--
-- Each passage a run examines is now recorded, whether it gave an item or not. The note's screen
-- counts the passages that hold a number and those examined, and the verification of the index
-- waits for the rest, or takes the checker's reason for verifying without it.
--
-- Adversarial review (expert) before merge, fixed here: recording passages as examined is an act
-- (who, when, how many), audited; it is refused on a document that is not a calculation note of
-- the register; the passages examined that gave no item are counted apart, since a note whose
-- text makes the model return nothing reads as fully examined.

-- One act of examination: the passages a run went through for the first time.
create table public.note_examination (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  passages integer not null check (passages > 0),
  -- Digest of the identifiers of those passages, in order.
  content_digest text not null check (content_digest ~ '^[0-9a-f]{64}$'),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade
);
create index note_examination_document_idx on public.note_examination (document_id);

create table public.note_fragment_examined (
  document_id uuid not null,
  fragment_id uuid not null,
  project_id uuid not null references public.project (id) on delete cascade,
  examination_id uuid not null references public.note_examination (id) on delete cascade,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (document_id, fragment_id),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  foreign key (fragment_id, project_id) references public.fragment (id, project_id)
    on delete cascade
);
create index note_fragment_examined_examination_idx
  on public.note_fragment_examined (examination_id);

create trigger note_examination_refuse_update before update
on public.note_examination for each row execute function public.refuse_update();
create trigger note_examination_refuse_delete before delete
on public.note_examination for each row execute function public.refuse_delete();
create trigger note_examination_refuse_truncate before truncate
on public.note_examination for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.note_examination
for each row execute function public.audit_row();

create trigger note_fragment_examined_refuse_update before update
on public.note_fragment_examined for each row execute function public.refuse_update();
create trigger note_fragment_examined_refuse_delete before delete
on public.note_fragment_examined for each row execute function public.refuse_delete();
create trigger note_fragment_examined_refuse_truncate before truncate
on public.note_fragment_examined for each statement execute function public.refuse_truncate();

alter table public.note_examination enable row level security;
alter table public.note_fragment_examined enable row level security;
create policy second_factor on public.note_examination as restrictive for all
  to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy second_factor on public.note_fragment_examined as restrictive for all
  to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- Read with the note: by whoever reads its document.
create policy note_examination_select on public.note_examination for select
  to authenticated using (document_id in (select d.id from public.document d));
create policy note_fragment_examined_select on public.note_fragment_examined for select
  to authenticated using (document_id in (select d.id from public.document d));
revoke all on public.note_examination, public.note_fragment_examined from anon, authenticated;
grant select on public.note_examination, public.note_fragment_examined to authenticated;
revoke insert, update, delete, truncate on public.note_examination, public.note_fragment_examined
  from service_role;
revoke all on sequence public.note_examination_seq_seq from anon, authenticated;

/**
 * Records the passages of a calculation note a run examined: one of ours who proposes its
 * inventory (require_note_checker), on a calculation note of the register only. A passage of
 * another document, or one already recorded, is left out; the passages recorded for the first
 * time make one act, audited. Returns their number.
 */
create function public.record_note_examined(p_document_id uuid, p_fragment_ids uuid[])
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_new uuid[];
  v_examination uuid;
begin
  perform public.require_aal2();
  v_project := public.require_note_checker(p_document_id);
  if not exists (
    select 1 from public.document d
    join public.register_entry e on e.id = d.register_entry_id
    where d.id = p_document_id and d.type = 'execution_document'
      and e.kind = 'calculation_note') then
    raise exception 'document % is not a calculation note of the register', p_document_id
      using errcode = 'invalid_parameter_value';
  end if;
  -- Two runs on the same note are recorded one after the other.
  perform pg_advisory_xact_lock(726191, hashtext(p_document_id::text));
  select coalesce(array_agg(f.id order by f.id), '{}') into v_new
  from public.fragment f
  where f.document_id = p_document_id and f.id = any (coalesce(p_fragment_ids, '{}'))
    and not exists (
      select 1 from public.note_fragment_examined x
      where x.document_id = p_document_id and x.fragment_id = f.id);
  if cardinality(v_new) = 0 then
    return 0;
  end if;
  insert into public.note_examination (project_id, document_id, passages, content_digest,
    author_id)
  values (v_project, p_document_id, cardinality(v_new),
    encode(sha256(convert_to(array_to_string(v_new, ','), 'UTF8')), 'hex'), auth.uid())
  returning id into v_examination;
  insert into public.note_fragment_examined (document_id, fragment_id, project_id,
    examination_id, author_id)
  select p_document_id, f, v_project, v_examination, auth.uid() from unnest(v_new) f;
  return cardinality(v_new);
end;
$$;
revoke execute on function public.record_note_examined from public, anon;
grant execute on function public.record_note_examined to authenticated;

-- The passages of a note that hold a number; those among them a run examined or an item cites;
-- and those a run examined that no item cites (the run found nothing there, or what it found was
-- refused). Not exposed: read through note_coverage, and by the guard.
create function public.note_passages(p_document_id uuid)
returns table (with_number integer, examined integer, without_item integer)
language sql stable security definer set search_path = '' as $$
  select count(*)::integer,
    (count(*) filter (where p.recorded or p.cited))::integer,
    (count(*) filter (where p.recorded and not p.cited))::integer
  from public.fragment f
  cross join lateral (
    select exists (
        select 1 from public.note_fragment_examined x
        where x.document_id = f.document_id and x.fragment_id = f.id) as recorded,
      exists (
        select 1 from public.note_item i
        where i.document_id = f.document_id and i.fragment_id = f.id) as cited
    offset 0
  ) p
  where f.document_id = p_document_id and f.text ~ '[0-9]';
$$;
revoke execute on function public.note_passages from public, anon, authenticated;

/**
 * For each calculation note the caller reads: its passages with a number, those examined, and
 * those examined that gave no item.
 */
create function public.note_coverage(p_project_id uuid)
returns table (document_id uuid, with_number integer, examined integer, without_item integer)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select d.id, p.with_number, p.examined, p.without_item
  from public.document d
  join public.register_entry e on e.id = d.register_entry_id
  cross join lateral public.note_passages(d.id) p
  where d.project_id = p_project_id and d.type = 'execution_document'
    and e.kind = 'calculation_note' and public.can_read_note(d.id);
$$;
revoke execute on function public.note_coverage from public, anon;
grant execute on function public.note_coverage to authenticated;

-- The verification of an index of a calculation note waits for every passage with a number of
-- the file that is the note at that index (index_note_documents) to be examined, or takes the
-- checker's reason, kept with the act: a reason that holds a letter or a digit.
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
  from public.index_note_documents(new.entry_id, new.index_label) d
  cross join lateral public.note_passages(d) p;
  if v_left > 0 and coalesce(new.reason, '') !~ '[[:alnum:]]' then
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
