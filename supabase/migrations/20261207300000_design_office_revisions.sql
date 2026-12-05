-- R12 (docs/ROADMAP.md): the design office's own revisions, and remarks back to it.
--
-- An account of an external design office holds no project role (R11, D3). It writes through the
-- functions below only, each checking that the account is an active member of the party the
-- register entry is assigned to (register_entry_party) and holds the entry's work package:
--   - deposit_index_file: the file of a new index of its entry (the `drafted` act of R10), and
--     nothing else;
--   - reply_index_remark: a reply to one of our remarks on its index.
-- The contractor reviews a deposited index as the client reviews ours (the chains of v1 in the
-- other direction): our remarks on the index are sent with its return at verification or at
-- approval (return_index, the one path of a return, kept in one place for R12b's causes), the
-- office replies, a new index closes the loop; remarks raised again on a later return are linked
-- by a person (index_remark_link), as thread links are.
-- The project manager's remarks we accept at the sort (`rework`, R10) go to the office as one
-- package on the entry (send_rework_package), which opens its next index: the office deposits the
-- index after a client's return only once the package of that return is sent. Our sort, our
-- replies and our internal comments stay out of its reach (R11).
--
-- Error codes: 42501 refusal; AR005 wrong step (R10); AR030 a party rule (R11).

-- 1. Tables ---------------------------------------------------------------------------------------

-- The file of an index, deposited by the design office with its `drafted` act.
create table public.index_file (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  entry_id uuid not null,
  event_id uuid not null unique references public.register_index_event (id) on delete cascade,
  index_label text not null check (public.clean_label(index_label, 50)),
  file_name text not null check (char_length(btrim(file_name)) between 1 and 255
    and file_name !~ '[[:cntrl:]]'),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  storage_path text not null,
  byte_size bigint not null check (byte_size > 0),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  check (storage_path = project_id::text || '/' || sha256)
);
create index index_file_entry_idx on public.index_file (entry_id);

-- Our remark on an index, sent with its return (return_index).
create table public.index_remark (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  entry_id uuid not null,
  event_id uuid not null references public.register_index_event (id) on delete cascade,
  index_label text not null check (public.clean_label(index_label, 50)),
  ordinal integer not null check (ordinal >= 1),
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  unique (event_id, ordinal),
  unique (id, entry_id)
);
create index index_remark_entry_idx on public.index_remark (entry_id);

-- The design office's reply to one of our remarks. Several may follow one another.
create table public.index_remark_reply (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  entry_id uuid not null,
  remark_id uuid not null,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (remark_id, entry_id) references public.index_remark (id, entry_id)
    on delete cascade,
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade
);
create index index_remark_reply_remark_idx on public.index_remark_reply (remark_id, seq);

-- A person's decision on a proposed thread link: our remark on a later return of the entry raises
-- again one of an earlier return (as thread_link, v1). Latest row per pair wins. Ours only.
create table public.index_remark_link (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  entry_id uuid not null,
  from_remark_id uuid not null,
  to_remark_id uuid not null,
  decision public.link_decision not null,
  score real check (score between 0 and 1),
  evidence jsonb not null default '{}' check (jsonb_typeof(evidence) = 'object'),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (from_remark_id, entry_id) references public.index_remark (id, entry_id),
  foreign key (to_remark_id, entry_id) references public.index_remark (id, entry_id),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  check (from_remark_id <> to_remark_id)
);
create index index_remark_link_pair_idx on public.index_remark_link (from_remark_id, to_remark_id,
  seq desc);

-- The project manager's remarks accepted at the sort (`rework`), sent to the design office as one
-- package per client's return of the entry. R12a hook: the possible impacts a person keeps at the
-- sort will travel as rows of their own referencing rework_package (id, entry_id).
create table public.rework_package (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  entry_id uuid not null,
  return_document_id uuid not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (return_document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  unique (entry_id, return_document_id),
  unique (id, entry_id)
);

create table public.rework_package_remark (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  entry_id uuid not null,
  package_id uuid not null,
  comment_id uuid not null,
  foreign key (package_id, entry_id) references public.rework_package (id, entry_id)
    on delete cascade,
  foreign key (comment_id, project_id) references public.comment (id, project_id)
    on delete cascade,
  unique (package_id, comment_id)
);

-- A thread links two remarks of one entry, the earlier return first.
create function public.index_remark_link_in_order() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.index_remark f
    join public.register_index_event ef on ef.id = f.event_id
    join public.index_remark t on t.id = new.to_remark_id and t.entry_id = f.entry_id
    join public.register_index_event et on et.id = t.event_id
    where f.id = new.from_remark_id and ef.seq < et.seq
  ) then
    raise exception 'a thread links a remark to one of a later return of the same entry'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger index_remark_link_in_order before insert on public.index_remark_link
for each row execute function public.index_remark_link_in_order();

do $$
declare
  t text;
begin
  foreach t in array array['index_file', 'index_remark', 'index_remark_reply', 'index_remark_link',
    'rework_package', 'rework_package_remark'] loop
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

-- 2. Reads: the contractor's accounts as for the entry, the design office for its own entries.
-- Written by the functions below only.

revoke all on public.index_file, public.index_remark, public.index_remark_reply,
  public.index_remark_link, public.rework_package, public.rework_package_remark
  from anon, authenticated;
grant select on public.index_file, public.index_remark, public.index_remark_reply,
  public.index_remark_link, public.rework_package, public.rework_package_remark to authenticated;
revoke insert, update, delete, truncate on public.index_file, public.index_remark,
  public.index_remark_reply, public.index_remark_link, public.rework_package,
  public.rework_package_remark from service_role;

do $$
declare
  t text;
begin
  foreach t in array array['index_file', 'index_remark', 'index_remark_reply', 'rework_package',
    'rework_package_remark'] loop
    execute format('create policy %1$s_select on public.%1$s for select to authenticated
      using (project_id in (select public.full_projects())
        or entry_id in (select public.readable_entries()))', t);
  end loop;
end;
$$;
create policy index_remark_link_select on public.index_remark_link for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and entry_id in (select public.readable_entries())));

-- The stored file of an index: read as its row is (a full account reads the whole project folder).
create or replace function public.can_read_object(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select case
      when l.level is null then false
      when l.level = 'full' then true
      else exists (
          select 1 from public.document d
          where d.project_id = p.id and d.storage_path = p_name and public.can_read_document(d.id)
        )
        or (l.level = 'limited' and exists (
          select 1 from public.comment c
          where c.project_id = p.id and c.snapshot_path = p_name
            and public.in_scope(p.id, c.work_package_id)
            and public.can_read_document(c.document_id)
        ))
        or (l.level = 'external' and exists (
          select 1 from public.comment c
          where c.project_id = p.id and c.snapshot_path = p_name
            and c.id in (select public.external_remarks())
        ))
        or exists (
          select 1 from public.intake_file i
          where i.project_id = p.id and p.id::text || '/' || i.sha256 = p_name
            and public.can_read_intake(p.id, i.work_package_ids)
        )
        or exists (
          select 1 from public.index_file f
          where f.project_id = p.id and f.storage_path = p_name
            and f.entry_id in (select public.readable_entries())
        )
    end
    from public.project p
    cross join lateral (select public.access_level(p.id) as level) l
    where p.id::text = (storage.foldername(p_name))[1]
  ), false);
$$;

-- 3. The design office's writes ------------------------------------------------------------------

/** Raises 42501 unless the caller is an account of the external party producing the entry. */
create function public.require_entry_office(p_entry_id uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_project uuid := (select e.project_id from public.register_entry e where e.id = p_entry_id);
begin
  perform public.require_aal2();
  -- can_read_entry, for an external account: its party produces the entry, in its packages.
  if v_project is null or public.access_level(v_project) is distinct from 'external'
     or not public.can_read_entry(p_entry_id) then
    raise exception 'only the design office that produces this entry does this'
      using errcode = 'insufficient_privilege';
  end if;
  return v_project;
end;
$$;

/**
 * The design office deposits the file of a new index of its entry: the `drafted` act of R10,
 * authored by the office's account. After a client's return, only once the package of the
 * remarks to rework of that return is sent. The bytes are stored by the server at
 * `<project>/<sha256>` before this call.
 */
create function public.deposit_index_file(
  p_entry_id uuid,
  p_index text,
  p_file_name text,
  p_sha256 text,
  p_byte_size bigint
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
  insert into public.register_index_event (project_id, entry_id, index_label, kind, author_id)
  values (v_project, p_entry_id, v_index, 'drafted', auth.uid())
  returning id into v_event;
  insert into public.index_file (project_id, entry_id, event_id, index_label, file_name, sha256,
    storage_path, byte_size, author_id)
  values (v_project, p_entry_id, v_event, v_index, btrim(p_file_name), p_sha256,
    v_project::text || '/' || p_sha256, p_byte_size, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** The design office answers one of our remarks on an index of its entry. */
create function public.reply_index_remark(p_remark_id uuid, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_remark public.index_remark;
  v_id uuid;
begin
  perform public.require_aal2();
  select r.* into v_remark from public.index_remark r where r.id = p_remark_id;
  perform public.require_entry_office(v_remark.entry_id);
  perform public.lock_project_access(v_remark.project_id);
  insert into public.index_remark_reply (project_id, entry_id, remark_id, body, author_id)
  values (v_remark.project_id, v_remark.entry_id, p_remark_id, btrim(p_body), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * What the design office holds on its entries, from the recorded rows read in full (the view
 * read with the office's own rights counts no remark): the current index, who holds it, and
 * whether a new index is due from the office now.
 */
create function public.design_office_work(p_project_id uuid)
returns table (entry_id uuid, index_label text, holder text, due boolean)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select s.entry_id, s.index_label,
    case when w.waiting then 'us' else s.holder end,
    s.step = 'drafting' and not w.waiting
  from public.register_entry_state s
  cross join lateral (
    select s.next_index and not exists (
      select 1 from public.rework_package k
      where k.entry_id = s.entry_id and k.return_document_id = s.return_document_id
    ) as waiting
  ) w
  where s.project_id = p_project_id
    and public.access_level(p_project_id) = 'external'
    and s.entry_id in (select public.readable_entries())
  order by s.code;
$$;

-- 4. The contractor's writes ----------------------------------------------------------------------

/**
 * Returns the current index at verification or at approval, with its reason and our remarks to
 * its producer. The one path of a return (record_index_event refuses them): R12b adds its cause
 * here.
 */
create function public.return_index(
  p_entry_id uuid,
  p_kind public.index_event_kind,
  p_reason text,
  p_remarks text[] default '{}'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.register_entry;
  v_state public.register_entry_state;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('register_entry', p_entry_id);
  if p_kind is null or p_kind not in ('verification_returned', 'approval_returned') then
    raise exception 'an index is returned at verification or at approval'
      using errcode = 'invalid_parameter_value';
  end if;
  select * into v_entry from public.register_entry e where e.id = p_entry_id;
  perform public.require_role(v_entry.project_id, case p_kind
    when 'verification_returned' then array['checker'] else array['approver']
  end::public.project_role[]);
  if cardinality(p_remarks) > 200 or exists (
    select 1 from unnest(p_remarks) r where r is null or char_length(btrim(r)) not between 1 and 4000
  ) then
    raise exception 'each remark has a text of at most 4000 characters, 200 remarks at most'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.lock_project_access(v_entry.project_id);
  perform 1 from public.register_entry e where e.id = p_entry_id for no key update;
  select * into v_state from public.register_entry_state s where s.entry_id = p_entry_id;
  if v_state.step is distinct from
     (array['verification', 'approval'])[array_position(
       array['verification_returned', 'approval_returned']::public.index_event_kind[], p_kind)] then
    raise exception 'entry % is at step %, not ready for %', p_entry_id, v_state.step, p_kind
      using errcode = 'AR005';
  end if;
  insert into public.register_index_event (project_id, entry_id, index_label, kind, reason,
    author_id)
  values (v_entry.project_id, p_entry_id, v_state.index_label, p_kind, nullif(btrim(p_reason), ''),
    auth.uid())
  returning id into v_id;
  insert into public.index_remark (project_id, entry_id, event_id, index_label, ordinal, body,
    author_id)
  select v_entry.project_id, p_entry_id, v_id, v_state.index_label, r.ordinal, btrim(r.body),
    auth.uid()
  from unnest(coalesce(p_remarks, '{}')) with ordinality as r (body, ordinal);
  return v_id;
end;
$$;

/**
 * Sends the design office the remarks of the entry's last client return that we accepted at the
 * sort (`rework`), about this entry and in its work package, as one package: it opens the next
 * index.
 */
create function public.send_rework_package(p_entry_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.register_entry;
  v_state public.register_entry_state;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('register_entry', p_entry_id);
  select * into v_entry from public.register_entry e where e.id = p_entry_id;
  perform public.require_role(v_entry.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  perform public.lock_project_access(v_entry.project_id);
  perform 1 from public.register_entry e where e.id = p_entry_id for no key update;
  if coalesce((
    select y.kind = 'internal' from public.register_entry_party r
    join public.party y on y.id = r.party_id
    where r.entry_id = p_entry_id order by r.seq desc limit 1
  ), true) then
    raise exception 'this entry is produced by the contractor' using errcode = 'AR030';
  end if;
  select * into v_state from public.register_entry_state s where s.entry_id = p_entry_id;
  if not (v_state.step = 'drafting' and v_state.next_index) or exists (
    select 1 from public.rework_package k
    where k.entry_id = p_entry_id and k.return_document_id = v_state.return_document_id
  ) then
    raise exception 'entry % has no sorted return to send', p_entry_id using errcode = 'AR005';
  end if;
  insert into public.rework_package (project_id, entry_id, return_document_id, author_id)
  values (v_entry.project_id, p_entry_id, v_state.return_document_id, auth.uid())
  returning id into v_id;
  insert into public.rework_package_remark (project_id, entry_id, package_id, comment_id)
  select v_entry.project_id, p_entry_id, v_id, c.id
  from public.comment c
  where c.document_id = v_state.return_document_id
    and (c.work_package_id is null or c.work_package_id = v_entry.work_package_id)
    and (c.reviewed_document is null or c.reviewed_document = v_entry.code)
    and (
      select s.action from public.remark_sort s
      where s.comment_id = c.id and s.origin = 'human' order by s.seq desc limit 1
    ) = 'rework';
  return v_id;
end;
$$;

/** A person confirms or rejects a proposed thread link between two of our remarks. */
create function public.decide_index_remark_link(
  p_from_remark_id uuid,
  p_to_remark_id uuid,
  p_decision public.link_decision,
  p_score real default null,
  p_evidence jsonb default '{}'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_remark public.index_remark;
  v_id uuid;
begin
  perform public.require_aal2();
  select r.* into v_remark from public.index_remark r where r.id = p_from_remark_id;
  perform public.require_scope_of('register_entry', v_remark.entry_id);
  perform public.require_role(v_remark.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  insert into public.index_remark_link (project_id, entry_id, from_remark_id, to_remark_id,
    decision, score, evidence, author_id)
  values (v_remark.project_id, v_remark.entry_id, p_from_remark_id, p_to_remark_id, p_decision,
    p_score, coalesce(p_evidence, '{}'), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- A return goes through return_index only.
create or replace function public.record_index_event(
  p_entry_id uuid,
  p_kind public.index_event_kind,
  p_index text default null,
  p_occurred_on date default null,
  p_reason text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.register_entry;
  v_state public.register_entry_state;
  v_index text := btrim(p_index);
  v_expected text;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('register_entry', p_entry_id);
  if p_kind in ('verification_returned', 'approval_returned') then
    raise exception 'a return goes through return_index' using errcode = 'invalid_parameter_value';
  end if;
  select * into v_entry from public.register_entry e where e.id = p_entry_id;
  perform public.require_role(v_entry.project_id, case
    when p_kind = 'drafted' then array['producer']
    when p_kind = 'verified' then array['checker']
    when p_kind = 'approved' then array['approver']
    else array['producer', 'change_manager']
  end::public.project_role[]);
  -- One act at a time on an entry.
  perform 1 from public.register_entry e where e.id = p_entry_id for no key update;
  select * into v_state from public.register_entry_state s where s.entry_id = p_entry_id;

  if p_kind = 'drafted' then
    if v_state.step <> 'drafting' then
      raise exception 'entry % is not awaiting an index', p_entry_id using errcode = 'AR005';
    end if;
    if v_index is null or not public.clean_label(v_index, 50) then
      raise exception 'an index is named' using errcode = 'invalid_parameter_value';
    end if;
    -- An index that left the house never comes back under the same name.
    if exists (
      select 1 from public.register_index_event v
      where v.entry_id = p_entry_id and v.index_label = v_index and v.kind = 'deposited'
    ) or exists (
      select 1 from public.submission s
      where s.project_id = v_entry.project_id and s.document_code = v_entry.code
        and s.revision = v_index
    ) then
      raise exception 'index % of entry % was already deposited', v_index, p_entry_id
        using errcode = 'AR005';
    end if;
  else
    v_index := v_state.index_label;
    v_expected := case
      when p_kind = 'verified' then 'verification'
      when p_kind = 'approved' then 'approval'
      else 'deposit'
    end;
    if v_state.step is distinct from v_expected then
      raise exception 'entry % is at step %, not ready for %', p_entry_id, v_state.step, p_kind
        using errcode = 'AR005';
    end if;
  end if;

  if p_kind = 'deposited' then
    if p_occurred_on is null or p_occurred_on > (now() at time zone 'Europe/Paris')::date
       or p_occurred_on < (
         select (v.created_at at time zone 'UTC')::date from public.register_index_event v
         where v.entry_id = p_entry_id and v.index_label = v_index and v.kind = 'approved'
         order by v.seq desc limit 1
       ) then
      raise exception 'a deposit has its date, between its approval and today'
        using errcode = 'invalid_parameter_value';
    end if;
    -- The deposited index joins the revision chain of its code.
    insert into public.submission (project_id, document_code, revision, work_package_id)
    values (v_entry.project_id, v_entry.code, v_index, v_entry.work_package_id)
    on conflict (project_id, document_code, revision) do nothing;
  end if;

  insert into public.register_index_event (project_id, entry_id, index_label, kind, occurred_on,
    reason, author_id)
  values (v_entry.project_id, p_entry_id, v_index, p_kind,
    case when p_kind = 'deposited' then p_occurred_on end, nullif(btrim(p_reason), ''),
    auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 5. A new link only for an account that never wrote anything (R11 review, residual note): an
-- administrator who opened an office's account could otherwise deposit in the office's name.
-- Every write of an account is in the audit chain with the account as its actor.
create or replace function public.can_reissue_link(p_project_id uuid, p_user_id uuid)
returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  perform public.require_role(p_project_id, array['administrator']::public.project_role[]);
  perform public.require_full_access(p_project_id);
  perform public.lock_account_kind(p_user_id);
  return exists (
      select 1 from public.party_member m
      where m.project_id = p_project_id and m.user_id = p_user_id and m.revoked_at is null
    )
    and exists (select 1 from auth.users u where u.id = p_user_id and u.invited_at is not null)
    and not exists (select 1 from public.party_member m
                    where m.user_id = p_user_id and m.project_id <> p_project_id)
    and not exists (select 1 from public.project_member r where r.user_id = p_user_id)
    and not exists (select 1 from public.project p where p.owner_id = p_user_id)
    and not coalesce((select g.action = 'grant' from public.validator_grant g
      where g.user_id = p_user_id order by g.seq desc limit 1), false)
    and not coalesce((select g.action = 'grant' from public.deployment_admin_grant g
      where g.user_id = p_user_id order by g.seq desc limit 1), false)
    and not exists (select 1 from public.audit_event a where a.actor_id = p_user_id);
end;
$$;

-- 6. Grants ---------------------------------------------------------------------------------------

revoke execute on function public.index_remark_link_in_order, public.require_entry_office,
  public.deposit_index_file, public.reply_index_remark, public.design_office_work,
  public.return_index, public.send_rework_package, public.decide_index_remark_link
  from public, anon, authenticated;
grant execute on function public.deposit_index_file, public.reply_index_remark,
  public.design_office_work, public.return_index, public.send_rework_package,
  public.decide_index_remark_link to authenticated;
