-- R79 to R85 (docs/ROADMAP.md, "Contract baseline review", maintainer 2026-12-08): a review run
-- over the contract baseline in force at a date, its reading sheet per document, its findings and
-- their triage, and the piece list the CCAP states.
--
-- Schema reviewed by the `expert` subagent before any code (2026-12-08). What it settled:
-- - Only a member with FULL access (owner, or an internal member with every work package and
--   every trade) who is the owner, an administrator or a change manager starts, advances and
--   triages a run, and only full-access members read it: a run reads the whole baseline, so a
--   limited member would read passages of work packages outside their scope.
-- - Findings, readings and counters are written by the server's own client (service role) with
--   the actor's id, after the server computed them, as check results are (record_check_result);
--   a member writes only the start, cancellation, extension, the piece list and the triage.
-- - One finding per object and kind in a run, every side as a source. Its key, computed here, is
--   a digest of its kind, its object and the full text of each source fragment (or the tag read,
--   or the piece's SHA-256), plus the SHA-256 of each counterpart piece an absence rests on; an
--   unchanged finding keeps its triage across runs (R84), a changed one comes back to triage.
-- - A run that finds no gap on values nobody validated (R82) keeps only a count: no row per
--   object, so no list of "examined, no gap" can ever be opened.
-- - The lease is the one updated table: operational, no audit, no grant; a token per claim.
--
-- Error codes: 42501 not allowed (or not found), 23514 a refused value, AR090 a run is already
-- open, AR091 the lease is held or lost, AR092 the run is closed.

-- 1. Types --------------------------------------------------------------------------------------

create type public.review_pass as enum (
  'reading', 'piece_list', 'cctp_dpgf', 'tags', 'indices',
  'requirements', 'differing_values', 'interfaces', 'tables'
);

create type public.review_finding_kind as enum (
  'piece_not_received', 'piece_not_listed', 'piece_index_differs',
  'article_without_row', 'row_without_article',
  'tag_gap', 'index_cited_differs',
  'differing_values', 'interface_gap', 'interface_overlap',
  'table_total', 'table_velocity', 'table_balance'
);

create type public.review_step_state as enum (
  'progress', 'done', 'stopped', 'cancelled', 'extended', 'finished'
);

create type public.review_triage as enum ('to_triage', 'dismissed', 'question', 'decided');

create type public.review_dismiss_reason as enum (
  'legitimate_difference', 'general_clause', 'covered_elsewhere', 'other'
);

-- The pass a kind of finding comes from.
create function public.finding_pass(p_kind public.review_finding_kind)
returns public.review_pass
language sql immutable set search_path = '' as $$
  select case p_kind
    when 'piece_not_received' then 'piece_list'
    when 'piece_not_listed' then 'piece_list'
    when 'piece_index_differs' then 'piece_list'
    when 'article_without_row' then 'cctp_dpgf'
    when 'row_without_article' then 'cctp_dpgf'
    when 'tag_gap' then 'tags'
    when 'index_cited_differs' then 'indices'
    when 'differing_values' then 'differing_values'
    when 'interface_gap' then 'interfaces'
    when 'interface_overlap' then 'interfaces'
    else 'tables'
  end::public.review_pass;
$$;

-- 2. Who: full access, and the owner, an administrator or a change manager --------------------

create function public.account_full_access(p_project_id uuid, p_user_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.project p where p.id = p_project_id and p.owner_id = p_user_id
  ) or exists (
    select 1 from public.party_member m join public.party y on y.id = m.party_id
    where m.project_id = p_project_id and m.user_id = p_user_id and m.revoked_at is null
      and y.kind = 'internal' and m.scope_all
      and not public.domain_limited(m.project_id, m.user_id)
  );
$$;

create function public.review_actor(p_project_id uuid, p_user_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user_id is not null
    and public.account_full_access(p_project_id, p_user_id)
    and (
      exists (select 1 from public.project p where p.id = p_project_id and p.owner_id = p_user_id)
      or public.account_has_role(p_project_id, p_user_id,
        array['administrator', 'change_manager']::public.project_role[])
    );
$$;

-- 3. Tables -----------------------------------------------------------------------------------

-- The piece list a CCAP (or commitment act) states, recorded by a person; the latest is in force.
create table public.piece_list (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  citation_fragment_id uuid,
  citation_passage text check (char_length(btrim(citation_passage)) between 1 and 4000),
  recorded_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  recorded_at timestamptz not null default now(),
  foreign key (citation_fragment_id, project_id) references public.fragment (id, project_id),
  check ((citation_fragment_id is null) = (citation_passage is null)),
  unique (id, project_id)
);

create table public.piece_list_line (
  list_id uuid not null,
  project_id uuid not null references public.project (id) on delete cascade,
  rank integer not null check (rank between 1 and 500),
  title text not null check (char_length(btrim(title)) between 1 and 300),
  piece_kind public.piece_kind not null,
  index_label text check (public.clean_label(index_label, 50)),
  dated_on date,
  primary key (list_id, rank),
  foreign key (list_id, project_id) references public.piece_list (id, project_id) on delete cascade
);

-- A person's match of a line with a piece of the baseline; the latest per line holds, a null
-- document says "not received".
create table public.piece_list_match (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  list_id uuid not null,
  rank integer not null,
  document_id uuid,
  recorded_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  recorded_at timestamptz not null default now(),
  foreign key (list_id, rank) references public.piece_list_line (list_id, rank) on delete cascade,
  foreign key (list_id, project_id) references public.piece_list (id, project_id) on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id)
);
create index piece_list_match_line_idx on public.piece_list_match (list_id, rank, seq desc);

create table public.baseline_review (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  effective_on date not null,
  passes public.review_pass[] not null
    check (cardinality(passes) between 1 and 9 and 'reading' = any (passes)),
  call_cap integer not null check (call_cap between 0 and 100000),
  previous_id uuid,
  piece_list_id uuid,
  precedence_order_id uuid,
  versions jsonb not null default '{}' check (jsonb_typeof(versions) = 'object'),
  started_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  started_at timestamptz not null default now(),
  foreign key (previous_id, project_id) references public.baseline_review (id, project_id),
  foreign key (piece_list_id, project_id) references public.piece_list (id, project_id),
  foreign key (precedence_order_id, project_id)
    references public.precedence_order (id, project_id),
  unique (id, project_id)
);

-- The work packages the model passes cover.
create table public.baseline_review_package (
  review_id uuid not null,
  project_id uuid not null references public.project (id) on delete cascade,
  work_package_id uuid not null,
  primary key (review_id, work_package_id),
  foreign key (review_id, project_id) references public.baseline_review (id, project_id)
    on delete cascade,
  foreign key (work_package_id, project_id) references public.work_package (id, project_id)
);

-- The pieces of the run, as in force at its date when it started.
create table public.baseline_review_document (
  review_id uuid not null,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  piece_kind public.piece_kind not null,
  primary key (review_id, document_id),
  foreign key (review_id, project_id) references public.baseline_review (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id)
);

-- What was read of each piece (R79's reading sheet).
create table public.baseline_review_reading (
  review_id uuid not null,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  pages integer check (pages >= 0),
  pages_without_text integer[] not null default '{}' check (cardinality(pages_without_text) <= 5000),
  fragments integer not null check (fragments >= 0),
  rows_read integer check (rows_read >= 0),
  rows_skipped integer check (rows_skipped >= 0),
  -- Why a piece could not be read at all (a stored file missing, a format refused).
  unreadable text check (unreadable in ('file_missing', 'format_refused', 'not_read_by_kind')),
  -- A drawing's tags read on its text layer with the project's pattern ({tag, page} each), for
  -- the tags pass; pages without a text layer are not sent to the OCR by a review.
  tags jsonb check (tags is null or (jsonb_typeof(tags) = 'array' and jsonb_array_length(tags) <= 20000)),
  actor_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (review_id, document_id),
  foreign key (review_id, document_id)
    references public.baseline_review_document (review_id, document_id) on delete cascade
);

-- Events of a run: a batch's counters, a pass done, a stop, a cancellation, an extension.
create table public.baseline_review_step (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  review_id uuid not null,
  project_id uuid not null references public.project (id) on delete cascade,
  pass public.review_pass,
  state public.review_step_state not null,
  reason text check (reason in ('call_cap', 'run_cap', 'no_provider', 'model_error',
    'not_allowed', 'nothing_to_do', 'not_sent', 'left_by_person', 'cancelled_by_person')),
  calls integer not null default 0 check (calls >= 0),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  extra_calls integer not null default 0 check (extra_calls between 0 and 100000),
  -- Counts only (no gap found on values nobody validated, unmatched articles...), never a list.
  counts jsonb not null default '{}' check (jsonb_typeof(counts) = 'object'),
  actor_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (review_id, project_id) references public.baseline_review (id, project_id)
    on delete cascade,
  check ((state in ('cancelled', 'extended', 'finished')) = (pass is null)),
  check ((state = 'extended') = (extra_calls > 0))
);
create index baseline_review_step_review_idx on public.baseline_review_step (review_id, seq);

-- One advancing screen at a time per project. Updated in place: operational state, not a record.
create table public.baseline_review_lease (
  project_id uuid primary key references public.project (id) on delete cascade,
  review_id uuid not null,
  holder uuid not null references auth.users (id) on delete cascade,
  token uuid not null,
  until timestamptz not null,
  foreign key (review_id, project_id) references public.baseline_review (id, project_id)
    on delete cascade
);

create table public.baseline_finding (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  review_id uuid not null,
  project_id uuid not null references public.project (id) on delete cascade,
  kind public.review_finding_kind not null,
  pass public.review_pass not null,
  object_key text not null check (char_length(object_key) between 1 and 300),
  finding_key text not null check (finding_key ~ '^[0-9a-f]{64}$'),
  key_version smallint not null default 1,
  work_package_id uuid,
  fire_safety boolean not null,
  -- Values, units, rule, assurance: never a state of a check (invariant 1).
  detail jsonb not null default '{}' check (
    jsonb_typeof(detail) = 'object' and not (detail ? 'state') and not (detail ? 'satisfied')
  ),
  actor_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (review_id, project_id) references public.baseline_review (id, project_id)
    on delete cascade,
  foreign key (work_package_id, project_id) references public.work_package (id, project_id),
  unique (review_id, kind, object_key),
  unique (id, project_id),
  check (pass = public.finding_pass(kind))
);
create index baseline_finding_key_idx on public.baseline_finding (project_id, finding_key);

-- A side of a finding: a passage of a fragment, a tag read on a drawing, or a whole piece.
create table public.baseline_finding_source (
  finding_id uuid not null,
  project_id uuid not null references public.project (id) on delete cascade,
  ordinal smallint not null check (ordinal between 0 and 49),
  document_id uuid not null,
  fragment_id uuid,
  passage text check (char_length(passage) between 1 and 4000),
  tag_occurrence_id uuid,
  primary key (finding_id, ordinal),
  foreign key (finding_id, project_id) references public.baseline_finding (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id),
  foreign key (tag_occurrence_id) references public.tag_occurrence (id),
  check ((fragment_id is null) = (passage is null)),
  check (fragment_id is null or tag_occurrence_id is null)
);

create table public.baseline_finding_triage (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  finding_id uuid not null,
  -- Copied from the finding by the guard: the triage holds for every run with the same key.
  finding_key text not null check (finding_key ~ '^[0-9a-f]{64}$'),
  status public.review_triage not null,
  reason public.review_dismiss_reason,
  comment text check (char_length(btrim(comment)) between 1 and 2000),
  requirement_version_id uuid,
  decided_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (finding_id, project_id) references public.baseline_finding (id, project_id),
  foreign key (requirement_version_id) references public.requirement_version (id),
  check ((status = 'dismissed') = (reason is not null)),
  check (reason is distinct from 'other' or comment is not null),
  check (requirement_version_id is null or status = 'decided'),
  check (status <> 'decided' or requirement_version_id is not null or comment is not null)
);
create index baseline_finding_triage_key_idx
  on public.baseline_finding_triage (project_id, finding_key, seq desc);

-- The provider's prices for the quote of R81, per model name (per million tokens), recorded by a
-- deployment administrator; the latest row of a model holds. A model without a price is quoted in
-- calls and tokens only, never at an invented cost.
create table public.model_price (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  model text not null check (char_length(btrim(model)) between 1 and 200),
  input_price_per_million text not null check (input_price_per_million ~ '^[0-9]{1,6}([.][0-9]{1,6})?$'),
  output_price_per_million text not null check (output_price_per_million ~ '^[0-9]{1,6}([.][0-9]{1,6})?$'),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  recorded_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  recorded_at timestamptz not null default now()
);
create index model_price_model_idx on public.model_price (model, seq desc);

-- 4. Guards ---------------------------------------------------------------------------------------

-- A finding: its pass, its fire safety mark and its key are the database's, never the caller's.
-- No role may insert a finding; record_baseline_finding, the only writer, sets the mark from every
-- package the finding concerns, and this guard adds its own package's.
create function public.baseline_finding_guard()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.pass := public.finding_pass(new.kind);
  new.fire_safety := coalesce(new.fire_safety, false) or (new.work_package_id is not null and (
    public.is_fire_safety_package(new.work_package_id)
    or public.is_smoke_package(new.work_package_id)
  ));
  return new;
end;
$$;
create trigger baseline_finding_guard before insert on public.baseline_finding
for each row execute function public.baseline_finding_guard();

-- A source: its piece belongs to the run, its passage is an exact substring of its fragment, and
-- its fragment or tag is of that piece.
create function public.baseline_finding_source_guard()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_review uuid;
  v_text text;
  v_document uuid;
begin
  select f.review_id into v_review from public.baseline_finding f where f.id = new.finding_id;
  if not exists (
    select 1 from public.baseline_review_document d
    where d.review_id = v_review and d.document_id = new.document_id
  ) then
    raise exception 'a source is a piece of the run' using errcode = 'check_violation';
  end if;
  if new.fragment_id is not null then
    select x.text, x.document_id into v_text, v_document
    from public.fragment x where x.id = new.fragment_id;
    if v_document is distinct from new.document_id or btrim(new.passage) = ''
      or position(new.passage in v_text) = 0 then
      raise exception 'a cited passage is an exact substring of a fragment of its piece'
        using errcode = 'check_violation';
    end if;
  end if;
  if new.tag_occurrence_id is not null and not exists (
    select 1 from public.tag_occurrence o
    where o.id = new.tag_occurrence_id and o.document_id = new.document_id
      and o.project_id = new.project_id
  ) then
    raise exception 'a tag source is a tag read on its piece' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger baseline_finding_source_guard before insert on public.baseline_finding_source
for each row execute function public.baseline_finding_source_guard();

-- A triage: the finding's key, read by a person allowed to triage; a decided requirement is a
-- validated, current version that person decided, citing a fragment the finding cites.
create function public.baseline_finding_triage_guard()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_finding public.baseline_finding;
begin
  select * into v_finding from public.baseline_finding f where f.id = new.finding_id;
  if v_finding.id is null or not public.review_actor(v_finding.project_id, auth.uid()) then
    raise exception 'finding not found' using errcode = 'insufficient_privilege';
  end if;
  new.project_id := v_finding.project_id;
  new.finding_key := v_finding.finding_key;
  new.decided_by := auth.uid();
  new.decided_at := now();
  if new.requirement_version_id is not null and not exists (
    select 1 from public.requirement_version v
    where v.id = new.requirement_version_id and v.project_id = v_finding.project_id
      and v.status = 'validated' and v.author_id = auth.uid()
      and not exists (
        select 1 from public.requirement_version w
        where w.requirement_id = v.requirement_id and w.seq > v.seq
      )
      and exists (
        select 1 from public.baseline_finding_source s
        where s.finding_id = v_finding.id
          and s.fragment_id = coalesce(v.fragment_id,
            (select r.fragment_id from public.requirement r where r.id = v.requirement_id))
      )
  ) then
    raise exception 'a decision cites a validated, current requirement version of its author on a source of the finding'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger baseline_finding_triage_guard before insert on public.baseline_finding_triage
for each row execute function public.baseline_finding_triage_guard();

-- 5. Insert-only, audit, row-level security ----------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['piece_list', 'piece_list_line', 'piece_list_match', 'baseline_review',
    'baseline_review_package', 'baseline_review_document', 'baseline_review_reading',
    'baseline_review_step', 'baseline_finding', 'baseline_finding_source',
    'baseline_finding_triage'] loop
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
    -- Full-access members only: a run reads the whole baseline.
    execute format('create policy %1$s_select on public.%1$s for select to authenticated
      using (project_id in (select public.full_projects()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%I from service_role', t);
  end loop;
end;
$$;

alter table public.baseline_review_lease enable row level security;
-- No policy grants a row and no role holds a privilege: only the definer functions touch it. The
-- second-factor policy is there all the same, as on every table (deny by default).
create policy second_factor on public.baseline_review_lease as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
revoke all on public.baseline_review_lease from anon, authenticated, service_role;

revoke all on sequence public.piece_list_seq_seq, public.piece_list_match_seq_seq,
  public.baseline_review_seq_seq, public.baseline_review_step_seq_seq,
  public.baseline_finding_seq_seq, public.baseline_finding_triage_seq_seq
  from anon, authenticated;

-- 6. What a member writes ------------------------------------------------------------------------

-- The piece list, with the citation of the clause that states it.
create function public.record_piece_list(
  p_project_id uuid, p_citation_fragment_id uuid, p_citation_passage text, p_lines jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_line jsonb;
  v_rank integer := 0;
begin
  perform public.require_aal2();
  if not public.review_actor(p_project_id, auth.uid()) then
    raise exception 'project not found' using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 1 and 500 then
    raise exception 'a piece list holds 1 to 500 lines' using errcode = 'check_violation';
  end if;
  if p_citation_fragment_id is not null and not exists (
    select 1 from public.fragment f
    where f.id = p_citation_fragment_id and f.project_id = p_project_id
      and f.phase in ('contract', 'change_order')
      and btrim(p_citation_passage) <> '' and position(p_citation_passage in f.text) > 0
  ) then
    raise exception 'the citation is an exact passage of a contract piece'
      using errcode = 'check_violation';
  end if;
  insert into public.piece_list (project_id, citation_fragment_id, citation_passage)
  values (p_project_id, p_citation_fragment_id, nullif(p_citation_passage, ''))
  returning id into v_id;
  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_rank := v_rank + 1;
    insert into public.piece_list_line (list_id, project_id, rank, title, piece_kind,
      index_label, dated_on)
    values (v_id, p_project_id, v_rank, btrim(v_line ->> 'title'),
      (v_line ->> 'piece_kind')::public.piece_kind, nullif(btrim(v_line ->> 'index_label'), ''),
      nullif(v_line ->> 'dated_on', '')::date);
  end loop;
  return v_id;
end;
$$;

-- A line matched with a piece of the baseline in force, or with none ("not received").
create function public.match_piece_list_line(p_list_id uuid, p_rank integer, p_document_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select l.project_id into v_project from public.piece_list l where l.id = p_list_id;
  if v_project is null or not public.review_actor(v_project, auth.uid())
    or not exists (select 1 from public.piece_list_line x where x.list_id = p_list_id and x.rank = p_rank)
  then
    raise exception 'line not found' using errcode = 'insufficient_privilege';
  end if;
  if p_document_id is not null and not exists (
    select 1 from public.document d
    where d.id = p_document_id and d.project_id = v_project and d.phase = 'contract'
  ) then
    raise exception 'a line matches a contract piece of its project'
      using errcode = 'check_violation';
  end if;
  insert into public.piece_list_match (project_id, list_id, rank, document_id)
  values (v_project, p_list_id, p_rank, p_document_id)
  returning id into v_id;
  return v_id;
end;
$$;

-- Whether a run is still open: neither finished nor cancelled.
create function public.review_open(p_review_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from public.baseline_review_step s
    where s.review_id = p_review_id and s.state in ('finished', 'cancelled')
  );
$$;

-- Starts a run: the pieces in force at its date, the passes, the model's work packages and cap.
-- A pass of the model is allowed only to a role that may record its proposals.
create function public.start_baseline_review(
  p_project_id uuid,
  p_effective_on date,
  p_passes public.review_pass[],
  p_work_package_ids uuid[],
  p_call_cap integer,
  p_versions jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_previous uuid;
  v_passes public.review_pass[];
begin
  perform public.require_aal2();
  if not public.review_actor(p_project_id, auth.uid()) then
    raise exception 'project not found' using errcode = 'insufficient_privilege';
  end if;
  -- One open run per project, serialised.
  perform pg_advisory_xact_lock(726190, hashtext(p_project_id::text));
  if exists (
    select 1 from public.baseline_review r
    where r.project_id = p_project_id and public.review_open(r.id)
  ) then
    raise exception 'a review is already open on this project' using errcode = 'AR090';
  end if;
  select array_agg(distinct x order by x) into v_passes
  from unnest(array_append(coalesce(p_passes, '{}'), 'reading'::public.review_pass)) x;
  if 'requirements' = any (v_passes) and not public.has_role(p_project_id,
      array['change_manager', 'approver', 'compliance_officer']::public.project_role[]) then
    raise exception 'only a change manager, an approver or a compliance officer proposes requirements'
      using errcode = 'insufficient_privilege';
  end if;
  if 'interfaces' = any (v_passes) and not public.has_role(p_project_id,
      array['change_manager', 'approver']::public.project_role[]) then
    raise exception 'only a change manager or an approver proposes interface items'
      using errcode = 'insufficient_privilege';
  end if;
  if (v_passes && array['requirements', 'interfaces']::public.review_pass[])
    and coalesce(cardinality(p_work_package_ids), 0) = 0 then
    raise exception 'a pass of the model covers chosen work packages'
      using errcode = 'check_violation';
  end if;
  select r.id into v_previous from public.baseline_review r
  where r.project_id = p_project_id order by r.seq desc limit 1;
  insert into public.baseline_review (project_id, effective_on, passes, call_cap, previous_id,
    piece_list_id, precedence_order_id, versions)
  values (p_project_id, coalesce(p_effective_on, current_date), v_passes,
    coalesce(p_call_cap, 0), v_previous,
    (select l.id from public.piece_list l where l.project_id = p_project_id order by l.seq desc limit 1),
    (select o.id from public.precedence_order o where o.project_id = p_project_id order by o.seq desc limit 1),
    coalesce(p_versions, '{}'))
  returning id into v_id;
  insert into public.baseline_review_package (review_id, project_id, work_package_id)
  select v_id, p_project_id, w.id from public.work_package w
  where w.project_id = p_project_id and w.id = any (coalesce(p_work_package_ids, '{}'));
  insert into public.baseline_review_document (review_id, project_id, document_id, sha256, piece_kind)
  select distinct on (b.document_id) v_id, p_project_id, b.document_id, d.sha256, b.piece_kind
  from public.baseline_in_force(p_project_id, coalesce(p_effective_on, current_date)) b
  join public.document d on d.id = b.document_id
  where d.phase in ('contract', 'change_order');
  return v_id;
end;
$$;

create function public.cancel_baseline_review(p_review_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
begin
  perform public.require_aal2();
  select r.project_id into v_project from public.baseline_review r where r.id = p_review_id;
  if v_project is null or not public.review_actor(v_project, auth.uid()) then
    raise exception 'review not found' using errcode = 'insufficient_privilege';
  end if;
  if not public.review_open(p_review_id) then
    raise exception 'the review is closed' using errcode = 'AR092';
  end if;
  insert into public.baseline_review_step (review_id, project_id, state, reason, actor_id)
  values (p_review_id, v_project, 'cancelled', 'cancelled_by_person', auth.uid());
end;
$$;

-- More calls for the model passes of an open run.
create function public.extend_baseline_review(p_review_id uuid, p_calls integer)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
begin
  perform public.require_aal2();
  select r.project_id into v_project from public.baseline_review r where r.id = p_review_id;
  if v_project is null or not public.review_actor(v_project, auth.uid()) then
    raise exception 'review not found' using errcode = 'insufficient_privilege';
  end if;
  if not public.review_open(p_review_id) then
    raise exception 'the review is closed' using errcode = 'AR092';
  end if;
  insert into public.baseline_review_step (review_id, project_id, state, extra_calls, actor_id)
  values (p_review_id, v_project, 'extended', p_calls, auth.uid());
end;
$$;

-- The lease of the screen that advances a run: a token per claim, 15 to 300 seconds.
create function public.claim_review_lease(p_review_id uuid, p_seconds integer)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_token uuid := gen_random_uuid();
  v_seconds integer := least(greatest(coalesce(p_seconds, 60), 15), 300);
begin
  perform public.require_aal2();
  select r.project_id into v_project from public.baseline_review r where r.id = p_review_id;
  if v_project is null or not public.review_actor(v_project, auth.uid()) then
    raise exception 'review not found' using errcode = 'insufficient_privilege';
  end if;
  if not public.review_open(p_review_id) then
    raise exception 'the review is closed' using errcode = 'AR092';
  end if;
  insert into public.baseline_review_lease (project_id, review_id, holder, token, until)
  values (v_project, p_review_id, auth.uid(), v_token, now() + make_interval(secs => v_seconds))
  on conflict (project_id) do update
    set review_id = excluded.review_id, holder = excluded.holder, token = excluded.token,
      until = excluded.until
    where public.baseline_review_lease.until < now();
  if not exists (
    select 1 from public.baseline_review_lease l where l.project_id = v_project and l.token = v_token
  ) then
    raise exception 'another screen is advancing this review' using errcode = 'AR091';
  end if;
  return v_token;
end;
$$;

create function public.release_review_lease(p_review_id uuid, p_token uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  update public.baseline_review_lease l set until = now() - interval '1 second'
  where l.review_id = p_review_id and l.token = p_token and l.holder = auth.uid();
end;
$$;

create function public.triage_baseline_finding(
  p_finding_id uuid,
  p_status public.review_triage,
  p_reason public.review_dismiss_reason default null,
  p_comment text default null,
  p_requirement_version_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  insert into public.baseline_finding_triage (project_id, finding_id, finding_key, status, reason,
    comment, requirement_version_id)
  select f.project_id, f.id, f.finding_key, p_status, p_reason, nullif(btrim(p_comment), ''),
    p_requirement_version_id
  from public.baseline_finding f where f.id = p_finding_id
  returning id into v_id;
  if v_id is null then
    raise exception 'finding not found' using errcode = 'insufficient_privilege';
  end if;
  return v_id;
end;
$$;

-- 7. What the server writes, for the actor, under the actor's lease -----------------------------

create function public.review_lease_held(p_actor_id uuid, p_review_id uuid, p_token uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
begin
  select r.project_id into v_project from public.baseline_review r where r.id = p_review_id;
  if v_project is null or not public.review_actor(v_project, p_actor_id) then
    raise exception 'review not found for this actor' using errcode = 'insufficient_privilege';
  end if;
  -- Every write under the lease renews it, so that a long batch keeps it; a lapsed one stays lost.
  update public.baseline_review_lease l
  set until = greatest(l.until, now() + interval '240 seconds')
  where l.project_id = v_project and l.review_id = p_review_id and l.token = p_token
    and l.holder = p_actor_id and l.until >= now();
  if not found then
    raise exception 'the lease of this review is not held' using errcode = 'AR091';
  end if;
  if not public.review_open(p_review_id) then
    raise exception 'the review is closed' using errcode = 'AR092';
  end if;
  return v_project;
end;
$$;

-- The heartbeat of a batch that writes nothing for a while (a model call): renews the lease.
create function public.renew_review_lease(p_actor_id uuid, p_review_id uuid, p_token uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.review_lease_held(p_actor_id, p_review_id, p_token);
end;
$$;

create function public.record_review_reading(
  p_actor_id uuid, p_review_id uuid, p_token uuid, p_document_id uuid,
  p_pages integer, p_pages_without_text integer[], p_fragments integer,
  p_rows_read integer, p_rows_skipped integer, p_unreadable text, p_tags jsonb default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid := public.review_lease_held(p_actor_id, p_review_id, p_token);
begin
  insert into public.baseline_review_reading (review_id, project_id, document_id, pages,
    pages_without_text, fragments, rows_read, rows_skipped, unreadable, tags, actor_id)
  values (p_review_id, v_project, p_document_id, p_pages, coalesce(p_pages_without_text, '{}'),
    p_fragments, p_rows_read, p_rows_skipped, p_unreadable, p_tags, p_actor_id)
  on conflict (review_id, document_id) do nothing;
end;
$$;

create function public.record_review_step(
  p_actor_id uuid, p_review_id uuid, p_token uuid, p_pass public.review_pass,
  p_state public.review_step_state, p_reason text, p_calls integer, p_input_tokens bigint,
  p_output_tokens bigint, p_counts jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid := public.review_lease_held(p_actor_id, p_review_id, p_token);
begin
  if p_state not in ('progress', 'done', 'stopped', 'finished') then
    raise exception 'the server records progress, a pass done, a stop or the end'
      using errcode = 'check_violation';
  end if;
  if p_state = 'done' and exists (
    select 1 from public.baseline_review_step s
    where s.review_id = p_review_id and s.pass = p_pass and s.state = 'done'
  ) then
    return;
  end if;
  insert into public.baseline_review_step (review_id, project_id, pass, state, reason, calls,
    input_tokens, output_tokens, counts, actor_id)
  values (p_review_id, v_project, case when p_state = 'finished' then null else p_pass end,
    p_state, p_reason, coalesce(p_calls, 0), coalesce(p_input_tokens, 0),
    coalesce(p_output_tokens, 0), coalesce(p_counts, '{}'), p_actor_id);
end;
$$;

-- A finding with its sources. Its key is computed here. A source is
-- {document_id, fragment_id?, passage?, tag_occurrence_id?}; p_counterparts are the pieces whose
-- content an absence rests on (their SHA-256 enters the key).
create function public.record_baseline_finding(
  p_actor_id uuid, p_review_id uuid, p_token uuid,
  p_kind public.review_finding_kind, p_object_key text, p_work_package_id uuid,
  p_detail jsonb, p_sources jsonb, p_counterparts uuid[] default '{}',
  p_packages uuid[] default '{}'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid := public.review_lease_held(p_actor_id, p_review_id, p_token);
  v_id uuid;
  v_source jsonb;
  v_ordinal integer := 0;
  v_digests text[];
  v_key text;
  v_fire boolean;
begin
  if jsonb_typeof(p_sources) <> 'array' or jsonb_array_length(p_sources) not between 1 and 50 then
    raise exception 'a finding has 1 to 50 sources' using errcode = 'check_violation';
  end if;
  if not exists (
    select 1 from public.baseline_review r
    where r.id = p_review_id and public.finding_pass(p_kind) = any (r.passes)
  ) then
    raise exception 'a finding comes from a pass of the run' using errcode = 'check_violation';
  end if;
  -- Each source's digest: its fragment's full text, its tag as read, or its piece's SHA-256.
  select array_agg(x.digest order by x.digest) into v_digests from (
    select case
      when s ->> 'fragment_id' is not null then
        encode(sha256(convert_to((select f.text from public.fragment f
          where f.id = (s ->> 'fragment_id')::uuid and f.project_id = v_project), 'UTF8')), 'hex')
      when s ->> 'tag_occurrence_id' is not null then
        encode(sha256(convert_to((select concat_ws('|', o.tag, o.page, o.found::text)
          from public.tag_occurrence o
          where o.id = (s ->> 'tag_occurrence_id')::uuid and o.project_id = v_project), 'UTF8')), 'hex')
      else (select d.sha256 from public.document d
        where d.id = (s ->> 'document_id')::uuid and d.project_id = v_project)
    end as digest
    from jsonb_array_elements(p_sources) s
    union all
    select d.sha256 from public.document d
    where d.project_id = v_project and d.id = any (coalesce(p_counterparts, '{}'))
  ) x;
  if exists (select 1 from unnest(v_digests) g where g is null) then
    raise exception 'a source is of this project' using errcode = 'check_violation';
  end if;
  -- An index comparison also rests on the index a person recorded on a piece (R43), which no
  -- source's digest holds: its detail (the indices compared) is part of the key, so a corrected
  -- index brings the finding back to triage.
  v_key := encode(sha256(convert_to(
    jsonb_build_array(p_kind::text, p_object_key, to_jsonb(v_digests),
      case when p_kind in ('index_cited_differs', 'piece_index_differs') then p_detail end
    )::text, 'UTF8')), 'hex');
  -- Fire safety (R5a): a package the finding names, or one a piece it cites is linked to (not the
  -- counterparts searched in vain: every drawing would mark every tag).
  select exists (
    select 1 from public.work_package w
    where w.project_id = v_project
      and (w.id = p_work_package_id or w.id = any (coalesce(p_packages, '{}'))
        or w.id in (
          select l.work_package_id from public.document_work_package l
          where l.document_id in (
            select (s ->> 'document_id')::uuid from jsonb_array_elements(p_sources) s
          )
        ))
      and (public.is_fire_safety_package(w.id) or public.is_smoke_package(w.id))
  ) into v_fire;
  insert into public.baseline_finding (review_id, project_id, kind, pass, object_key, finding_key,
    work_package_id, fire_safety, detail, actor_id)
  values (p_review_id, v_project, p_kind, public.finding_pass(p_kind), p_object_key, v_key,
    p_work_package_id, v_fire, coalesce(p_detail, '{}'), p_actor_id)
  on conflict (review_id, kind, object_key) do nothing
  returning id into v_id;
  if v_id is null then
    return null;
  end if;
  for v_source in select * from jsonb_array_elements(p_sources) loop
    insert into public.baseline_finding_source (finding_id, project_id, ordinal, document_id,
      fragment_id, passage, tag_occurrence_id)
    values (v_id, v_project, v_ordinal, (v_source ->> 'document_id')::uuid,
      (v_source ->> 'fragment_id')::uuid, v_source ->> 'passage',
      (v_source ->> 'tag_occurrence_id')::uuid);
    v_ordinal := v_ordinal + 1;
  end loop;
  return v_id;
end;
$$;

-- 8. Feedback on a finding (R5a): one subject per pass --------------------------------------------

insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'baseline_piece_list', 1, false, true),
  ('feature', 'baseline_cctp_dpgf', 1, false, true),
  ('feature', 'baseline_tags', 1, false, true),
  ('feature', 'baseline_indices', 1, false, true),
  ('feature', 'baseline_differing_values', 1, false, true),
  ('feature', 'baseline_interfaces', 1, false, true),
  ('feature', 'baseline_tables', 1, false, true);

do $$
declare
  v_def text;
  v_old constant text := E'    when \'remark_sort\' then';
begin
  v_def := pg_get_functiondef('public.send_feedback(public.result_kind, uuid, public.feedback_category, text)'::regprocedure);
  if position(v_old in v_def) = 0 then
    raise exception 'send_feedback: expected its remark_sort branch';
  end if;
  execute replace(v_def, v_old,
    E'    when \'baseline_finding\' then\n'
    || E'      select f.project_id, \'baseline_\' || f.pass::text, 1\n'
    || E'      into v_project, v_key, v_version\n'
    || E'      from public.baseline_finding f where f.id = p_subject_id;\n'
    || v_old);
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if position(E'    when \'fragment\' then' in v_def) = 0 then
    raise exception 'require_scope_of: expected its fragment branch';
  end if;
  execute replace(v_def, E'    when \'fragment\' then',
    E'    when \'baseline_finding\' then\n'
    || E'      select f.project_id, public.account_full_access(f.project_id, auth.uid())\n'
    || E'      into v_project, v_ok\n'
    || E'      from public.baseline_finding f where f.id = p_subject_id;\n'
    || E'    when \'fragment\' then');
end;
$$;

-- The price of a model, recorded by a deployment administrator.
create trigger model_price_refuse_update before update on public.model_price
for each row execute function public.refuse_update();
create trigger model_price_refuse_delete before delete on public.model_price
for each row execute function public.refuse_delete();
create trigger model_price_refuse_truncate before truncate on public.model_price
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.model_price
for each row execute function public.audit_row();
alter table public.model_price enable row level security;
create policy second_factor on public.model_price as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- A provider's list price is no secret: every internal account reads it for a quote; an external
-- account starts no review and reads none.
create policy model_price_select on public.model_price for select to authenticated
  using (not public.is_external_account());
revoke all on public.model_price from anon, authenticated;
grant select on public.model_price to authenticated;
revoke insert, update, delete, truncate on public.model_price from service_role;
revoke all on sequence public.model_price_seq_seq from anon, authenticated;

create function public.record_model_price(
  p_model text, p_input_price_per_million text, p_output_price_per_million text,
  p_currency text default 'USD'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'prices are recorded by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  insert into public.model_price (model, input_price_per_million, output_price_per_million, currency)
  values (btrim(p_model), btrim(p_input_price_per_million), btrim(p_output_price_per_million),
    coalesce(nullif(btrim(p_currency), ''), 'USD'))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.record_model_price from public, anon, authenticated;
grant execute on function public.record_model_price to authenticated;

-- 8b. Interface flags on a run's pieces (R81) ---------------------------------------------------
-- A review run at another date than today reads the flags of R38 on its own pieces: the caller
-- passes the documents the run captured; without them the flags read the baseline in force today.

drop function public.interface_flags(uuid);
create function public.interface_flags(p_project_id uuid, p_documents uuid[] default null)
returns table (
  item_id uuid, flag text, assigned uuid[], uncited_sides text[], citations jsonb, hidden integer,
  stale integer
)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  with items as (
    select v.* from (
      select distinct on (x.item_id) x.* from public.interface_item_version x
      where x.project_id = p_project_id
      order by x.item_id, x.seq desc
    ) v
    where v.review = 'validated'
      and v.item_id in (select public.readable_interface_items())
  ),
  in_force as (
    select u.document_id from unnest(coalesce(p_documents,
      array(select b.document_id from public.baseline_in_force(p_project_id) b))) as u(document_id)
  ),
  all_cited as (
    select i.item_id, i.side_a_work_package_id as a, i.side_b_work_package_id as b, c.id,
      c.document_id, c.fragment_id, c.passage, c.assigns_work_package_id as assigns,
      public.can_read_document(c.document_id) as readable,
      c.document_id in (select document_id from in_force) as in_force,
      coalesce(array(select l.work_package_id from public.document_work_package l
        where l.document_id = c.document_id), '{}') as packages
    from items i
    join public.interface_citation c on c.version_id = i.id
  ),
  cited as (
    select * from all_cited where in_force
  ),
  per_item as (
    select i.item_id,
      coalesce(array(select distinct c.assigns from cited c
        where c.item_id = i.item_id and c.assigns is not null), '{}') as assigned,
      array_remove(array[
        case when not exists (select 1 from cited c where c.item_id = i.item_id
          and i.side_a_work_package_id = any (c.packages)) then 'a' end,
        case when not exists (select 1 from cited c where c.item_id = i.item_id
          and i.side_b_work_package_id = any (c.packages)) then 'b' end
      ], null) as uncited_sides,
      coalesce((select jsonb_agg(jsonb_build_object(
          'id', c.id, 'documentId', c.document_id, 'fragmentId', c.fragment_id,
          'passage', c.passage, 'assigns', c.assigns,
          'side', case when c.a = any (c.packages) then 'a'
            when c.b = any (c.packages) then 'b'
            when cardinality(c.packages) = 0 then 'common' else 'other' end)
          order by c.id)
        from cited c where c.item_id = i.item_id and c.readable), '[]'::jsonb) as citations,
      (select count(*)::integer from cited c where c.item_id = i.item_id and not c.readable)
        as hidden,
      (select count(*)::integer from all_cited c where c.item_id = i.item_id and not c.in_force)
        as stale,
      exists (select 1 from cited c where c.item_id = i.item_id) as any_in_force
    from items i
  )
  -- An item whose every cited piece left the baseline says nothing on who holds the work: it is
  -- flagged 'stale' (cite again), never 'gap'.
  select p.item_id,
    case when not p.any_in_force then 'stale'
      when cardinality(p.assigned) = 0 then 'gap' else 'overlap' end,
    p.assigned, p.uncited_sides, p.citations, p.hidden, p.stale
  from per_item p
  where not p.any_in_force or cardinality(p.assigned) <> 1
  order by p.item_id;
$$;
revoke execute on function public.interface_flags from public, anon;
grant execute on function public.interface_flags to authenticated;

-- 9. Grants ----------------------------------------------------------------------------------------

revoke execute on function public.finding_pass, public.account_full_access, public.review_actor,
  public.review_open, public.review_lease_held, public.baseline_finding_guard,
  public.baseline_finding_source_guard, public.baseline_finding_triage_guard,
  public.record_piece_list, public.match_piece_list_line, public.start_baseline_review,
  public.cancel_baseline_review, public.extend_baseline_review, public.claim_review_lease,
  public.release_review_lease, public.triage_baseline_finding, public.record_review_reading,
  public.record_review_step, public.record_baseline_finding, public.renew_review_lease
  from public, anon, authenticated;
grant execute on function public.finding_pass, public.record_piece_list,
  public.match_piece_list_line, public.start_baseline_review, public.cancel_baseline_review,
  public.extend_baseline_review, public.claim_review_lease, public.release_review_lease,
  public.triage_baseline_finding
  to authenticated;
grant execute on function public.record_review_reading, public.record_review_step,
  public.record_baseline_finding, public.renew_review_lease to service_role;
