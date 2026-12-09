-- R86: the tender file, apart and restricted.
--
-- The file an offer was priced from (the tender documents as priced, the pricing study, the
-- take-offs, the quotes, the technical memo, the consultation's questions and answers) is kept
-- in tables and a storage bucket of its own. Nothing here lives in `document` or `fragment`, and
-- no contract table references a tender table: a citation of tender text by an assessment, a
-- reply, a requirement version, a check, a question or an equipment line cannot be written, and
-- no existing policy, search, index or prompt reads it.
--
-- Who reads it: the project's owner, an administrator of the project, and the internal members
-- with full access named one by one. Never an external design office, never a member limited to
-- some work packages or trades, not even a count. The server's own key reads no tender table.
-- A stored file is reached only through the server, after the access check: no policy lets a
-- session read, sign or write an object of the bucket.
--
-- No amount is read into a field: a row of a pricing study records whether its price cell is
-- filled, empty, a mention without a digit, or unread.

create type public.tender_kind as enum (
  'tender_document', 'pricing_study', 'takeoff', 'supplier_quote', 'subcontractor_quote',
  'technical_memo', 'consultation_qa', 'offer_letter', 'other'
);
create type public.tender_standing as enum ('internal', 'submitted');
create type public.tender_price_state as enum ('filled', 'empty', 'mention', 'unread');
create type public.tender_reader_cause as enum ('person', 'access_changed');

-- 1. Readers named one by one ------------------------------------------------------------------

-- Insert-only: the latest row of an account on a project says whether it is named.
create table public.tender_reader (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  action public.grant_action not null,
  -- `access_changed`: withdrawn by the database when the account stopped reading the whole
  -- project; it reads the tender file again only once named again.
  cause public.tender_reader_cause not null default 'person',
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (cause = 'person' or action = 'revoke')
);
create index tender_reader_account_idx on public.tender_reader (project_id, user_id, seq desc);
create index tender_reader_user_idx on public.tender_reader (user_id, seq desc);

create function public.tender_reader_named(p_project_id uuid, p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select r.action = 'grant' from public.tender_reader r
    where r.project_id = p_project_id and r.user_id = p_user_id
    order by r.seq desc limit 1
  ), false);
$$;

/** Whether an account reads the tender file of a project. Not callable by a session. */
create function public.account_reads_tender(p_project_id uuid, p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user_id is not null and (
    exists (select 1 from public.project p where p.id = p_project_id and p.owner_id = p_user_id)
    or (public.account_full_access(p_project_id, p_user_id)
      and (public.account_has_role(p_project_id, p_user_id,
          array['administrator']::public.project_role[])
        or public.tender_reader_named(p_project_id, p_user_id)))
  );
$$;

/** The projects whose tender file the caller reads: the set form, for the policies. */
create function public.tender_projects() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select p.id from public.project p where p.owner_id = (select auth.uid())
  union
  select m.project_id from public.party_member m
  where m.user_id = (select auth.uid()) and m.revoked_at is null
    and public.account_reads_tender(m.project_id, m.user_id);
$$;

create function public.reads_tender(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select public.account_reads_tender(p_project_id, (select auth.uid()));
$$;

/**
 * Whether the caller imports into the tender file and corrects it: a reader who is the owner, an
 * administrator, a change manager or a producer. Management and the compliance officer write
 * nothing, as everywhere.
 */
create function public.writes_tender(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select public.account_reads_tender(p_project_id, (select auth.uid())) and (
    exists (select 1 from public.project p
      where p.id = p_project_id and p.owner_id = (select auth.uid()))
    or public.account_has_role(p_project_id, (select auth.uid()),
      array['administrator', 'change_manager', 'producer']::public.project_role[]));
$$;

/** Whether the caller names the readers: the owner, or an administrator who reads. */
create function public.names_tender_readers(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select public.account_reads_tender(p_project_id, (select auth.uid())) and (
    exists (select 1 from public.project p
      where p.id = p_project_id and p.owner_id = (select auth.uid()))
    or public.account_has_role(p_project_id, (select auth.uid()),
      array['administrator']::public.project_role[]));
$$;

-- One message whatever the cause: it tells nothing of a project or of its tender file.
create function public.require_tender_writer(p_project_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if p_project_id is null or not public.writes_tender(p_project_id) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
end;
$$;

create function public.grant_tender_reader(p_project_id uuid, p_user_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if p_project_id is null or not public.names_tender_readers(p_project_id) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tender_reader:' || p_project_id::text, 0));
  -- Only an internal account that reads every work package: never an external design office, never
  -- an account limited to some work packages or trades.
  if p_user_id is null or not public.account_full_access(p_project_id, p_user_id) then
    raise exception 'a reader of the tender file is an internal member who reads the whole project'
      using errcode = 'AR120';
  end if;
  -- The owner and an administrator read it by what they are: naming one, oneself included, would
  -- leave a grant nobody sees, which would outlive the role.
  if public.tender_reader_named(p_project_id, p_user_id)
      or public.account_reads_tender(p_project_id, p_user_id) then
    raise exception 'this account already reads the tender file' using errcode = 'unique_violation';
  end if;
  insert into public.tender_reader (project_id, user_id, action, cause, created_by)
  values (p_project_id, p_user_id, 'grant', 'person', auth.uid())
  returning id into v_id;
  -- A change of the account's access committed while this insert waited (the audit trail writes
  -- one row at a time) ran its own recheck before this grant existed: looked at again here, in a
  -- new statement, so that no grant outlives the access it was given on. The other order, a
  -- grant committed first, is seen by that change's recheck (trigger tender_reader_follow).
  if not public.account_full_access(p_project_id, p_user_id) then
    raise exception 'a reader of the tender file is an internal member who reads the whole project'
      using errcode = 'AR120';
  end if;
  return v_id;
end;
$$;

create function public.withdraw_tender_reader(p_project_id uuid, p_user_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if p_project_id is null or not public.names_tender_readers(p_project_id) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tender_reader:' || p_project_id::text, 0));
  if not public.tender_reader_named(p_project_id, p_user_id) then
    raise exception 'this account is not named' using errcode = 'no_data_found';
  end if;
  insert into public.tender_reader (project_id, user_id, action, cause, created_by)
  values (p_project_id, p_user_id, 'revoke', 'person', auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * The accounts of the tender file, for the account that names them: who reads and why, and the
 * internal members with full access who could be named.
 */
create function public.tender_readers(p_project_id uuid)
returns table (user_id uuid, email text, reads boolean, basis text, named boolean,
  named_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  with people as (
    select p.owner_id as user_id from public.project p where p.id = p_project_id
    union
    select m.user_id from public.party_member m join public.party y on y.id = m.party_id
    where m.project_id = p_project_id and m.revoked_at is null and y.kind = 'internal'
  )
  select x.user_id, u.email::text,
    public.account_reads_tender(p_project_id, x.user_id),
    case
      when exists (select 1 from public.project p
        where p.id = p_project_id and p.owner_id = x.user_id) then 'owner'
      when not public.account_full_access(p_project_id, x.user_id) then 'limited'
      when public.account_has_role(p_project_id, x.user_id,
        array['administrator']::public.project_role[]) then 'administrator'
      when public.tender_reader_named(p_project_id, x.user_id) then 'named'
      else 'none'
    end,
    -- A grant under a role that reads anyway (a named member made administrator since) is
    -- shown, so that it can be withdrawn.
    public.tender_reader_named(p_project_id, x.user_id),
    (select r.created_at from public.tender_reader r
      where r.project_id = p_project_id and r.user_id = x.user_id and r.action = 'grant'
        and public.tender_reader_named(p_project_id, x.user_id)
      order by r.seq desc limit 1)
  from people x join auth.users u on u.id = x.user_id
  where public.names_tender_readers(p_project_id)
  order by u.email;
$$;

-- A named reader who stops reading the whole project is withdrawn: restoring the membership, the
-- scope or the trades does not bring the tender file back, a new grant does.
create function public.tender_reader_recheck(p_project_id uuid, p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.tender_reader_named(p_project_id, p_user_id)
      and not public.account_full_access(p_project_id, p_user_id) then
    insert into public.tender_reader (project_id, user_id, action, cause, created_by)
    values (p_project_id, p_user_id, 'revoke', 'access_changed', auth.uid());
  end if;
end;
$$;

create function public.tender_reader_follow() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
begin
  if tg_table_name = 'account_domain_change' then
    for v_project in
      select distinct r.project_id from public.tender_reader r where r.user_id = new.user_id
    loop
      perform public.tender_reader_recheck(v_project, new.user_id);
    end loop;
  elsif tg_table_name = 'project' then
    perform public.tender_reader_recheck(old.id, old.owner_id);
  elsif tg_op = 'DELETE' then
    perform public.tender_reader_recheck(old.project_id, old.user_id);
  else
    perform public.tender_reader_recheck(new.project_id, new.user_id);
  end if;
  return null;
end;
$$;

create trigger tender_reader_follow after insert or update on public.party_member
for each row execute function public.tender_reader_follow();
-- Losing a role that lifted the limit of the account's trades limits it again.
create trigger tender_reader_follow after delete on public.project_member
for each row execute function public.tender_reader_follow();
create trigger tender_reader_follow after insert on public.account_domain_change
for each row execute function public.tender_reader_follow();
create trigger tender_reader_follow after update of owner_id on public.project
for each row when (old.owner_id is distinct from new.owner_id)
execute function public.tender_reader_follow();

-- 2. Pieces and their text ---------------------------------------------------------------------

-- Insert-only. At most one piece per file content in a project's tender file; the same bytes may
-- also be a piece of the baseline, which is told at read time by the digest.
create table public.tender_piece (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  kind public.tender_kind not null,
  kind_label text check (public.clean_label(kind_label, 200)),
  -- For a piece of the tender documents as priced: what R8 reads of a contract piece.
  piece_kind public.piece_kind check (piece_kind not in
    ('change_order', 'regulation', 'mandatory_standard', 'voluntary_standard')),
  piece_index text check (piece_index ~ '^[A-Z0-9]{1,3}$'),
  dated_on date,
  file_name text not null check (char_length(btrim(file_name)) between 1 and 255),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  storage_path text not null,
  language public.document_language not null default 'french',
  -- Reconciliation (invariant 5): rows of a workbook read and skipped; pages of a PDF read and not.
  source_entry_count integer check (source_entry_count >= 0),
  skipped_entries jsonb not null default '[]' check (jsonb_typeof(skipped_entries) = 'array'),
  page_count integer check (page_count >= 0),
  pages_without_text integer[] not null default '{}',
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  check ((kind = 'other') = (kind_label is not null)),
  check ((kind = 'tender_document') = (piece_kind is not null)),
  check (piece_index is null or kind = 'tender_document'),
  check (storage_path = project_id::text || '/' || sha256),
  unique (project_id, sha256),
  unique (id, project_id)
);
create index tender_piece_project_idx on public.tender_piece (project_id, seq);

-- `internal` or `submitted`, recorded by a person and never proposed; a correction is another row.
create table public.tender_piece_standing (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  piece_id uuid not null,
  standing public.tender_standing not null,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (piece_id, project_id) references public.tender_piece (id, project_id)
    on delete cascade
);
create index tender_piece_standing_piece_idx on public.tender_piece_standing (piece_id, seq desc);

create table public.tender_piece_work_package (
  project_id uuid not null references public.project (id) on delete cascade,
  piece_id uuid not null,
  work_package_id uuid not null,
  primary key (piece_id, work_package_id),
  foreign key (piece_id, project_id) references public.tender_piece (id, project_id)
    on delete cascade,
  foreign key (work_package_id, project_id) references public.work_package (id, project_id)
);

-- The text of a piece, split as a contract piece's is. A row of a pricing study or of a take-off
-- also keeps its article, unit and quantity as written, and the state of its price cell.
create table public.tender_fragment (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  piece_id uuid not null,
  ordinal integer not null check (ordinal >= 0),
  section_path text[] not null default '{}',
  article text check (char_length(article) between 1 and 100),
  page integer check (page > 0),
  -- NFC so that a cited passage compares byte for byte with the fragment.
  text text not null check (char_length(text) > 0 and text is nfc normalized),
  sheet text,
  row_number integer check (row_number > 0),
  cell text,
  unit text check (char_length(unit) between 1 and 50),
  quantity text check (char_length(quantity) between 1 and 50),
  price_state public.tender_price_state,
  -- The cell's text when it holds no digit ("PM", "inclus"): never an amount.
  price_mention text check (char_length(price_mention) between 1 and 100
    -- A backstop for a row written by hand: the importer refuses every numeral of any script
    -- (rows.ts), this check only the plain digits.
    and price_mention !~ '[0-9]'),
  check ((price_state = 'mention') = (price_mention is not null)),
  check (price_state is null or row_number is not null),
  unique (piece_id, ordinal),
  unique (id, project_id),
  foreign key (piece_id, project_id) references public.tender_piece (id, project_id)
    on delete cascade
);
create index tender_fragment_project_idx on public.tender_fragment (project_id);

-- 3. Insert-only, audit, row-level security ----------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['tender_reader', 'tender_piece', 'tender_piece_standing',
    'tender_piece_work_package', 'tender_fragment'] loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy second_factor on public.%I as restrictive for all to authenticated '
      'using ((select public.require_aal2())) with check ((select public.require_aal2()))', t);
    -- Readers of the tender file only; writes go through the functions below.
    execute format('create policy %1$s_select on public.%1$s for select to authenticated
      using (project_id in (select public.tender_projects()))', t);
    execute format('revoke all on public.%I from anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  -- The chain records that a row was written, never its content; the text itself is not chained.
  foreach t in array array['tender_reader', 'tender_piece', 'tender_piece_standing'] loop
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
  end loop;
end;
$$;

-- An audit row of a tender table tells that a tender file exists, how many pieces it holds and
-- who was named: read only by an account that reads the tender file.
create policy audit_event_tender on public.audit_event as restrictive for select to authenticated
  using (table_name not like 'tender\_%'
    or project_id in (select public.tender_projects()));

-- 4. Storage: a bucket no session reads ---------------------------------------------------------

insert into storage.buckets (id, name, public) values ('tender', 'tender', false);

-- No permissive policy names the bucket, and this one refuses it whatever a later policy grants:
-- the server stores and serves the bytes itself, after `writes_tender` or `reads_tender` answered
-- for the caller's own session. No link to an object can be signed by a session.
create policy tender_objects_closed on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'tender') with check (bucket_id <> 'tender');

-- 5. Import -------------------------------------------------------------------------------------

/**
 * One piece with its standing, work packages and fragments, in one transaction. The bytes are
 * stored by the server under the digest before the call. Returns the piece.
 */
create function public.import_tender_piece(
  p_project_id uuid,
  p_file_name text,
  p_sha256 text,
  p_kind public.tender_kind,
  p_standing public.tender_standing,
  p_fragments jsonb,
  p_kind_label text default null,
  p_piece_kind public.piece_kind default null,
  p_piece_index text default null,
  p_dated_on date default null,
  p_work_package_ids uuid[] default '{}',
  p_source_entry_count integer default null,
  p_skipped_entries jsonb default '[]',
  p_page_count integer default null,
  p_pages_without_text integer[] default '{}',
  p_language public.document_language default 'french'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_piece_id uuid;
begin
  perform public.require_aal2();
  perform public.require_tender_writer(p_project_id);
  if p_standing is null then
    raise exception 'a person records whether the piece was internal or submitted'
      using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_array_length(coalesce(p_fragments, '[]')) > 200000
      or jsonb_array_length(coalesce(p_skipped_entries, '[]')) > 200000 then
    raise exception 'too many fragments for one piece' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.tender_piece (project_id, kind, kind_label, piece_kind, piece_index,
    dated_on, file_name, sha256, storage_path, language, source_entry_count, skipped_entries,
    page_count, pages_without_text, created_by)
  values (p_project_id, p_kind, p_kind_label, p_piece_kind, p_piece_index, p_dated_on,
    p_file_name, p_sha256, p_project_id::text || '/' || p_sha256, coalesce(p_language, 'french'),
    p_source_entry_count, coalesce(p_skipped_entries, '[]'), p_page_count,
    coalesce(p_pages_without_text, '{}'), auth.uid())
  returning id into v_piece_id;
  insert into public.tender_piece_standing (project_id, piece_id, standing, created_by)
  values (p_project_id, v_piece_id, p_standing, auth.uid());
  -- The composite key refuses a work package of another project.
  insert into public.tender_piece_work_package (project_id, piece_id, work_package_id)
  select p_project_id, v_piece_id, w
  from unnest(coalesce(p_work_package_ids, '{}')) as w group by w;
  insert into public.tender_fragment (project_id, piece_id, ordinal, section_path, article, page,
    text, sheet, row_number, cell, unit, quantity, price_state, price_mention)
  select p_project_id, v_piece_id, f.ordinal, coalesce(f.section_path, '{}'), f.article, f.page,
    f.text, f.sheet, f.row_number, f.cell, f.unit, f.quantity, f.price_state, f.price_mention
  from jsonb_to_recordset(coalesce(p_fragments, '[]')) as f(ordinal integer, section_path text[],
    article text, page integer, text text, sheet text, row_number integer, cell text, unit text,
    quantity text, price_state public.tender_price_state, price_mention text);
  return v_piece_id;
end;
$$;

/** A person corrects the standing of a piece: another row, the earlier ones stay readable. */
create function public.record_tender_standing(p_piece_id uuid, p_standing public.tender_standing)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select t.project_id into v_project_id from public.tender_piece t where t.id = p_piece_id;
  if v_project_id is null or not public.writes_tender(v_project_id) then
    raise exception 'piece % not found', p_piece_id using errcode = 'insufficient_privilege';
  end if;
  if p_standing is null then
    raise exception 'a standing' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.tender_piece_standing (project_id, piece_id, standing, created_by)
  values (v_project_id, p_piece_id, p_standing, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * Per piece, how many fragments were read and what the price cells of its rows hold. Counts
 * only, read under the caller's own row policies: an account that does not read the tender file
 * gets no row.
 */
create function public.tender_piece_counts(p_project_id uuid)
returns table (piece_id uuid, fragments bigint, filled bigint, empty bigint, mention bigint,
  unread bigint)
language sql stable security invoker set search_path = '' as $$
  select f.piece_id, count(*),
    count(*) filter (where f.price_state = 'filled'),
    count(*) filter (where f.price_state = 'empty'),
    count(*) filter (where f.price_state = 'mention'),
    count(*) filter (where f.price_state = 'unread')
  from public.tender_fragment f
  where f.project_id = p_project_id
  group by f.piece_id
$$;

revoke all on sequence public.tender_reader_seq_seq, public.tender_piece_seq_seq,
  public.tender_piece_standing_seq_seq from anon, authenticated, service_role;

-- 6. Privileges ---------------------------------------------------------------------------------

revoke execute on function public.tender_reader_named, public.account_reads_tender,
  public.tender_projects, public.reads_tender, public.writes_tender, public.names_tender_readers,
  public.require_tender_writer, public.grant_tender_reader, public.withdraw_tender_reader,
  public.tender_readers, public.tender_reader_recheck, public.tender_reader_follow,
  public.import_tender_piece, public.record_tender_standing, public.tender_piece_counts
  from public, anon, authenticated, service_role;
grant execute on function public.tender_projects, public.reads_tender, public.writes_tender,
  public.names_tender_readers, public.grant_tender_reader, public.withdraw_tender_reader,
  public.tender_readers, public.import_tender_piece, public.record_tender_standing,
  public.tender_piece_counts
  to authenticated;
