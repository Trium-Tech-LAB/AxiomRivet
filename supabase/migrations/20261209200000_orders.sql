-- R13 (docs/ROADMAP.md; step 58 of docs/PLAN-v3.md): orders to an external party and their input
-- packages.
--
-- An order goes to an external design office: the register entries it covers (each assigned to
-- that party) with a due date entered by a person (source `manual`, decision D5; R40 calibrates
-- later), instructions written by a person, the formats expected (a PDF export with its text
-- layer for anything drawn in DWG), and an input package: the pieces sent, frozen as they were
-- (name, kind, SHA-256). No price, no amount, no rate anywhere (decision D3).
-- An account of the party acknowledges the order, and accepts or refuses the declared-hours clause
-- when the order carries one (R12): the hours field of a deposit exists only under an accepted
-- clause. A person records that a piece has a new revision (piece_revision); every order whose
-- package holds the earlier piece then shows "inputs changed since the order", naming it, on both
-- sides; nothing is resent silently. Accepted change orders join the alert with R35.
--
-- Readers: our accounts that read the whole project, and the accounts of the party the order goes
-- to. An internal account limited to some work packages reads no order (the prudent option: an
-- order spans entries and pieces of several packages). Everything is insert-only and audited.
--
-- Error codes: 42501 refusal; AR030 a party rule; AR031 a piece the party does not read; AR050 an
-- order rule (piece already revised, clause absent or already decided, order already
-- acknowledged).

-- 1. Types and tables -----------------------------------------------------------------------------

create type public.order_format as enum ('pdf_text_layer', 'xlsx', 'docx', 'dwg');
create type public.due_source as enum ('manual');
create type public.clause_decision as enum ('accepted', 'refused');

create table public.party_order (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  party_id uuid not null,
  instructions text not null check (char_length(btrim(instructions)) between 1 and 8000),
  -- A drawing in DWG is not read (CLAUDE.md): DWG is asked only with its PDF export.
  formats public.order_format[] not null check (cardinality(formats) between 1 and 4
    and array_position(formats, null) is null
    and ('dwg' <> all (formats) or 'pdf_text_layer' = any (formats))),
  hours_clause boolean not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (party_id, project_id) references public.party (id, project_id),
  unique (id, party_id)
);
create index party_order_project_idx on public.party_order (project_id, seq);
create index party_order_party_idx on public.party_order (party_id);

-- Each row carries the order's party, so that the policies read the row's own columns.
create table public.party_order_entry (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  party_id uuid not null,
  order_id uuid not null,
  entry_id uuid not null,
  due_on date not null,
  due_source public.due_source not null,
  foreign key (order_id, party_id) references public.party_order (id, party_id) on delete cascade,
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  unique (order_id, entry_id)
);
create index party_order_entry_entry_idx on public.party_order_entry (entry_id);

-- The input package: each piece as it was sent. Its digest is the stored piece's, checked below.
create table public.party_order_piece (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  party_id uuid not null,
  order_id uuid not null,
  document_id uuid not null,
  file_name text not null,
  piece_kind public.piece_kind,
  sha256 text not null,
  foreign key (order_id, party_id) references public.party_order (id, party_id) on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  unique (order_id, document_id)
);
create index party_order_piece_document_idx on public.party_order_piece (document_id);

create table public.party_order_ack (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  party_id uuid not null,
  order_id uuid not null unique,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (order_id, party_id) references public.party_order (id, party_id) on delete cascade
);

-- The party's answer to the declared-hours clause: once per order.
create table public.party_order_clause (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  party_id uuid not null,
  order_id uuid not null unique,
  decision public.clause_decision not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (order_id, party_id) references public.party_order (id, party_id) on delete cascade
);

-- A piece of the contract replaced by a later revision of the same kind. One next revision per
-- piece, and only the latest revision is revised again: the chain stays linear.
create table public.piece_revision (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null unique,
  revised_by_document_id uuid not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  foreign key (revised_by_document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  check (document_id <> revised_by_document_id)
);
create index piece_revision_revised_by_idx on public.piece_revision (revised_by_document_id);

-- The package holds the stored piece itself: same name, kind and digest as the document row.
create function public.party_order_piece_frozen() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.document d
    where d.id = new.document_id and d.sha256 = new.sha256 and d.file_name = new.file_name
      and d.piece_kind is not distinct from new.piece_kind
  ) then
    raise exception 'a package holds the stored piece as it is' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger party_order_piece_frozen before insert on public.party_order_piece
for each row execute function public.party_order_piece_frozen();

do $$
declare
  t text;
begin
  foreach t in array array['party_order', 'party_order_entry', 'party_order_piece',
    'party_order_ack', 'party_order_clause', 'piece_revision'] loop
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

-- 2. Reads: written by the functions below only ----------------------------------------------------

revoke all on public.party_order, public.party_order_entry, public.party_order_piece,
  public.party_order_ack, public.party_order_clause, public.piece_revision
  from anon, authenticated;
grant select on public.party_order, public.party_order_entry, public.party_order_piece,
  public.party_order_ack, public.party_order_clause, public.piece_revision to authenticated;
revoke insert, update, delete, truncate on public.party_order, public.party_order_entry,
  public.party_order_piece, public.party_order_ack, public.party_order_clause,
  public.piece_revision from service_role;

-- Our accounts that read the whole project, and the accounts of the order's party (an order goes
-- to an external party only, so my_parties() matches no internal account here).
do $$
declare
  t text;
begin
  foreach t in array array['party_order', 'party_order_entry', 'party_order_piece',
    'party_order_ack', 'party_order_clause'] loop
    execute format('create policy %1$s_select on public.%1$s for select to authenticated
      using (project_id in (select public.full_projects())
        or party_id in (select public.my_parties()))', t);
  end loop;
end;
$$;
-- A revision is read as both of its pieces are; never by an external party (the alert reaches it
-- through order_input_changes, naming only the piece it was sent).
create policy piece_revision_select on public.piece_revision for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())
      and revised_by_document_id in (select public.readable_documents())));

-- 3. Predicates -----------------------------------------------------------------------------------

/** What the party reads of a piece: party_read_list, for its active accounts together. */
create function public.party_reads_document(p_party_id uuid, p_document_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select public.shareable_kind(d.type, d.piece_kind) and (
      (public.default_external_kind(d.type, d.piece_kind) and exists (
        select 1 from public.document_work_package l
        join public.member_work_package w
          on w.project_id = d.project_id and w.work_package_id = l.work_package_id
        join public.party_member m on m.project_id = w.project_id and m.user_id = w.user_id
        where l.document_id = d.id and m.party_id = p_party_id and m.revoked_at is null))
      or coalesce((select s.action = 'share' from public.document_share s
        where s.document_id = d.id and s.party_id = p_party_id order by s.seq desc limit 1), false))
    from public.document d where d.id = p_document_id
  ), false);
$$;

/** A piece already replaced: by a recorded revision, or out of the baseline for a later index. */
create function public.piece_revised(p_document_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select exists (select 1 from public.piece_revision r where r.document_id = p_document_id)
    or coalesce((
      select b.superseded_by_document_id is not null from public.baseline_entry b
      where b.document_id = p_document_id order by b.seq desc limit 1
    ), false);
$$;

/** The latest order covering the entry, to the caller's party, carries the clause accepted. */
create function public.hours_clause_accepted(p_entry_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select o.hours_clause and o.party_id is not distinct from public.my_party(o.project_id)
      and exists (
        select 1 from public.party_order_clause c
        where c.order_id = o.id and c.decision = 'accepted'
      )
    from public.party_order o
    join public.party_order_entry x on x.order_id = o.id
    where x.entry_id = p_entry_id
    order by o.seq desc limit 1
  ), false);
$$;

-- 4. Our writes -----------------------------------------------------------------------------------

/**
 * Sends an order to an external party. p_entries: [{"entry_id": uuid, "due_on": "YYYY-MM-DD"}],
 * each an entry the party produces and one of its accounts reads, due today or later. p_document_ids:
 * the pieces of the input package, each one the party reads and not yet revised. Needs every work
 * package of the project.
 */
create function public.send_order(
  p_party_id uuid,
  p_entries jsonb,
  p_instructions text,
  p_formats public.order_format[],
  p_document_ids uuid[],
  p_hours_clause boolean default false
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_party public.party;
  v_today date := (now() at time zone 'Europe/Paris')::date;
  v_formats public.order_format[];
  v_bad uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select y.* into v_party from public.party y where y.id = p_party_id;
  perform public.require_role(v_party.project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_full_access(v_party.project_id);
  if v_party.kind = 'internal' then
    raise exception 'an order goes to an external party' using errcode = 'AR030';
  end if;
  if jsonb_typeof(p_entries) is distinct from 'array'
     or jsonb_array_length(p_entries) not between 1 and 200
     or exists (
       select 1 from jsonb_array_elements(p_entries) e
       where jsonb_typeof(e) <> 'object' or e ->> 'entry_id' is null or e ->> 'due_on' is null
     )
     or (select count(distinct e ->> 'entry_id') from jsonb_array_elements(p_entries) e)
        <> jsonb_array_length(p_entries) then
    raise exception 'an order covers 1 to 200 distinct entries, each with its due date'
      using errcode = 'invalid_parameter_value';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_entries) e where (e ->> 'due_on')::date < v_today
  ) then
    raise exception 'a due date is today or later' using errcode = 'invalid_parameter_value';
  end if;
  if p_document_ids is null or cardinality(p_document_ids) not between 1 and 200
     or array_position(p_document_ids, null) is not null
     or (select count(distinct x) from unnest(p_document_ids) x) <> cardinality(p_document_ids) then
    raise exception 'an input package holds 1 to 200 distinct pieces'
      using errcode = 'invalid_parameter_value';
  end if;
  v_formats := array(select distinct f from unnest(p_formats) f where f is not null order by 1);
  if cardinality(v_formats) = 0 or ('dwg' = any (v_formats) and 'pdf_text_layer' <> all (v_formats))
  then
    raise exception 'at least one format; DWG only with its PDF export with a text layer'
      using errcode = 'invalid_parameter_value';
  end if;
  if char_length(btrim(coalesce(p_instructions, ''))) not between 1 and 8000 then
    raise exception 'an order has its instructions' using errcode = 'invalid_parameter_value';
  end if;

  -- What the party reads must not change between the checks and the insert.
  perform public.lock_project_access(v_party.project_id);
  select (e ->> 'entry_id')::uuid into v_bad
  from jsonb_array_elements(p_entries) e
  left join public.register_entry r
    on r.id = (e ->> 'entry_id')::uuid and r.project_id = v_party.project_id
  where r.id is null
    or (select a.party_id from public.register_entry_party a
        where a.entry_id = r.id order by a.seq desc limit 1) is distinct from p_party_id
    or not exists (
      select 1 from public.member_work_package w
      join public.party_member m on m.project_id = w.project_id and m.user_id = w.user_id
      where w.project_id = r.project_id and w.work_package_id = r.work_package_id
        and m.party_id = p_party_id and m.revoked_at is null
    )
  limit 1;
  if v_bad is not null then
    raise exception 'entry % is not produced by this party in a package one of its accounts reads',
      v_bad using errcode = 'AR030';
  end if;
  select x into v_bad from unnest(p_document_ids) x
  left join public.document d on d.id = x and d.project_id = v_party.project_id
  where d.id is null or not public.party_reads_document(p_party_id, x)
  limit 1;
  if v_bad is not null then
    raise exception 'piece % is not read by this party', v_bad using errcode = 'AR031';
  end if;
  select x into v_bad from unnest(p_document_ids) x where public.piece_revised(x) limit 1;
  if v_bad is not null then
    raise exception 'piece % has a later revision: send that one', v_bad using errcode = 'AR050';
  end if;

  insert into public.party_order (project_id, party_id, instructions, formats, hours_clause,
    author_id)
  values (v_party.project_id, p_party_id, btrim(p_instructions), v_formats,
    coalesce(p_hours_clause, false), auth.uid())
  returning id into v_id;
  insert into public.party_order_entry (project_id, party_id, order_id, entry_id, due_on,
    due_source)
  select v_party.project_id, p_party_id, v_id, (e ->> 'entry_id')::uuid, (e ->> 'due_on')::date,
    'manual'
  from jsonb_array_elements(p_entries) e;
  insert into public.party_order_piece (project_id, party_id, order_id, document_id, file_name,
    piece_kind, sha256)
  select v_party.project_id, p_party_id, v_id, d.id, d.file_name, d.piece_kind, d.sha256
  from public.document d where d.id = any (p_document_ids);
  return v_id;
end;
$$;

/**
 * A person records that a piece of the contract has a later revision, of the same kind, already
 * imported. Every order whose package holds the earlier piece then shows its alert.
 */
create function public.record_piece_revision(p_document_id uuid, p_revised_by_document_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.document;
  v_new public.document;
  v_id uuid;
begin
  perform public.require_aal2();
  select d.* into v_old from public.document d where d.id = p_document_id;
  perform public.require_role(v_old.project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_full_access(v_old.project_id);
  select d.* into v_new from public.document d where d.id = p_revised_by_document_id;
  if v_new.id is null or v_new.project_id <> v_old.project_id or v_new.id = v_old.id
     or v_old.type <> 'specification' or v_new.type <> 'specification'
     or v_new.piece_kind is distinct from v_old.piece_kind then
    raise exception 'a piece is revised by another piece of the same kind on the project'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.lock_project_access(v_old.project_id);
  if public.piece_revised(v_old.id) or public.piece_revised(v_new.id) then
    raise exception 'only the latest revision of a piece is revised' using errcode = 'AR050';
  end if;
  insert into public.piece_revision (project_id, document_id, revised_by_document_id, author_id)
  values (v_old.project_id, v_old.id, v_new.id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 5. The party's writes ---------------------------------------------------------------------------

/** Raises 42501 unless the caller is an active account of the party the order goes to. */
create function public.require_order_party(p_order_id uuid) returns public.party_order
language plpgsql stable security definer set search_path = '' as $$
declare
  v_order public.party_order;
begin
  perform public.require_aal2();
  select o.* into v_order from public.party_order o where o.id = p_order_id;
  if v_order.id is null or public.my_party(v_order.project_id) is distinct from v_order.party_id
  then
    raise exception 'only an account of the party the order goes to does this'
      using errcode = 'insufficient_privilege';
  end if;
  return v_order;
end;
$$;

create function public.acknowledge_order(p_order_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_order public.party_order;
  v_id uuid;
begin
  perform public.require_aal2();
  v_order := public.require_order_party(p_order_id);
  perform pg_advisory_xact_lock(hashtextextended('axr.order:' || p_order_id::text, 0));
  if exists (select 1 from public.party_order_ack a where a.order_id = p_order_id) then
    raise exception 'this order is acknowledged already' using errcode = 'AR050';
  end if;
  insert into public.party_order_ack (project_id, party_id, order_id, author_id)
  values (v_order.project_id, v_order.party_id, p_order_id, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.decide_hours_clause(p_order_id uuid, p_decision public.clause_decision)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_order public.party_order;
  v_id uuid;
begin
  perform public.require_aal2();
  v_order := public.require_order_party(p_order_id);
  perform pg_advisory_xact_lock(hashtextextended('axr.order:' || p_order_id::text, 0));
  if not v_order.hours_clause or p_decision is null or exists (
    select 1 from public.party_order_clause c where c.order_id = p_order_id
  ) then
    raise exception 'this order has no declared-hours clause to decide' using errcode = 'AR050';
  end if;
  insert into public.party_order_clause (project_id, party_id, order_id, decision, author_id)
  values (v_order.project_id, v_order.party_id, p_order_id, p_decision, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 6. The alert, on both sides ---------------------------------------------------------------------

/**
 * "Inputs changed since the order": each piece of a package the caller reads that has a later
 * revision. Names the piece as it was sent, never its revision (which the party may not read).
 */
create function public.order_input_changes(p_project_id uuid)
returns table (order_id uuid, document_id uuid, file_name text, revised_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select p.order_id, p.document_id, p.file_name, r.created_at
  from public.party_order_piece p
  join public.party_order o on o.id = p.order_id
  -- A piece is never packaged once revised (send_order, under the project's lock): every
  -- revision of a packaged piece came after its order.
  join public.piece_revision r on r.document_id = p.document_id
  cross join lateral (select public.access_level(p_project_id) as level) l
  where p.project_id = p_project_id
    and (l.level = 'full'
      or (l.level = 'external' and o.party_id = public.my_party(p_project_id)))
  order by o.seq, p.file_name;
$$;

-- 7. Declared hours on a deposit (R12): only under the accepted clause of the entry's order --------

alter table public.index_file
  add column declared_hours numeric(6, 1)
    check (declared_hours is null or declared_hours between 0 and 10000);

-- Redefined from its latest body (20261207300000), every check kept; the hours come last.
drop function public.deposit_index_file(uuid, text, text, text, bigint);
create function public.deposit_index_file(
  p_entry_id uuid,
  p_index text,
  p_file_name text,
  p_sha256 text,
  p_byte_size bigint,
  p_declared_hours numeric default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_entry public.register_entry;
  v_state public.register_entry_state;
  v_index text := btrim(p_index);
  v_event uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project := public.require_entry_office(p_entry_id);
  perform public.lock_project_access(v_project);
  select * into v_entry from public.register_entry e where e.id = p_entry_id for no key update;
  select * into v_state from public.register_entry_state s where s.entry_id = p_entry_id;
  if v_state.step is distinct from 'drafting' then
    raise exception 'entry % is not awaiting an index', p_entry_id using errcode = 'AR005';
  end if;
  if v_state.next_index and not exists (
    select 1 from public.rework_package k
    where k.entry_id = p_entry_id and k.return_document_id = v_state.return_document_id
  ) then
    raise exception 'the remarks to rework of the last return are not sent yet'
      using errcode = 'AR005';
  end if;
  if v_index is null or not public.clean_label(v_index, 50) then
    raise exception 'an index is named' using errcode = 'invalid_parameter_value';
  end if;
  if exists (
    select 1 from public.submission s
    where s.project_id = v_project and s.document_code = v_entry.code and s.revision = v_index
  ) then
    raise exception 'index % of entry % was already deposited', v_index, p_entry_id
      using errcode = 'AR005';
  end if;
  if p_declared_hours is not null then
    if p_declared_hours not between 0 and 10000 or p_declared_hours <> round(p_declared_hours, 1)
    then
      raise exception 'hours between 0 and 10000, to a tenth' using errcode = 'invalid_parameter_value';
    end if;
    if not public.hours_clause_accepted(p_entry_id) then
      raise exception 'no accepted declared-hours clause on the order of entry %', p_entry_id
        using errcode = 'AR050';
    end if;
  end if;
  insert into public.register_index_event (project_id, entry_id, index_label, kind, author_id)
  values (v_project, p_entry_id, v_index, 'drafted', auth.uid())
  returning id into v_event;
  insert into public.index_file (project_id, entry_id, event_id, index_label, file_name, sha256,
    storage_path, byte_size, author_id, declared_hours)
  values (v_project, p_entry_id, v_event, v_index, btrim(p_file_name), p_sha256,
    v_project::text || '/' || p_sha256, p_byte_size, auth.uid(), p_declared_hours)
  returning id into v_id;
  return v_id;
end;
$$;

-- 8. Grants ---------------------------------------------------------------------------------------

revoke execute on function public.party_order_piece_frozen, public.party_reads_document,
  public.piece_revised, public.hours_clause_accepted, public.send_order,
  public.record_piece_revision, public.require_order_party, public.acknowledge_order,
  public.decide_hours_clause, public.order_input_changes, public.deposit_index_file
  from public, anon, authenticated;
grant execute on function public.send_order, public.record_piece_revision,
  public.acknowledge_order, public.decide_hours_clause, public.order_input_changes,
  public.deposit_index_file to authenticated;
