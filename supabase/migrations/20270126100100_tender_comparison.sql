-- R87 (version 1.8): the tender documents as priced, set against the signed baseline.
--
-- A person pairs each piece of the tender documents with a piece of the contract baseline (the
-- same bytes pair by themselves). A reading compares the pairs at a date: the database works out
-- the state of each pair and the findings on whole pieces; the server, which read both sides
-- under the caller's own session, supplies the differences of articles and of rows, each tied to
-- a pair the database knows as different. No model is involved, the rule engine is not run, and
-- nothing here reads a price.
--
-- The tables carry the later passes too (pricing coverage R88, priced equipment R91) and the
-- register of R89: a finding has a pass, a kind, an object key that never names the baseline
-- piece (so that a piece replaced by a change order keeps the triage of what did not change) and
-- a key computed here from the text it rests on.
--
-- Access is the tender file's (R86): read by `tender_projects()`, written only through the
-- functions below, closed to the server's own key, audit rows hidden by `audit_event_tender`.

-- 1. Types ----------------------------------------------------------------------------------------

create type public.tender_pass as enum ('documents_as_priced');
create type public.tender_pair_decision as enum ('paired', 'no_counterpart', 'undecided');
create type public.tender_pair_state as enum
  ('identical', 'different', 'only_in_tender', 'only_in_baseline', 'undecided');
create type public.tender_finding_kind as enum (
  'piece_differs', 'piece_only_in_tender', 'piece_only_in_baseline',
  'article_only_in_tender', 'article_only_in_baseline', 'article_changed',
  'row_only_in_tender', 'row_only_in_baseline', 'row_quantity_changed',
  -- Listed, not a difference: a quantity the server could not read as one written number, and
  -- a row found by its number whose designation is not written the same on both sides.
  'quantity_not_compared', 'row_designation_differs'
);
create type public.tender_source_side as enum ('tender', 'baseline');

/** The pass a kind of finding belongs to. */
create function public.tender_finding_pass(p_kind public.tender_finding_kind)
returns public.tender_pass
language sql immutable set search_path = '' as $$
  select 'documents_as_priced'::public.tender_pass;
$$;

/** Whether a kind is listed for information, not as a difference to triage. */
create function public.tender_finding_informative(p_kind public.tender_finding_kind)
returns boolean
language sql immutable set search_path = '' as $$
  select p_kind in ('quantity_not_compared', 'row_designation_differs');
$$;

/**
 * A text as the comparison reads it: every run of white space, the non-breaking ones included,
 * is one space. The same rule as `normalText` of src/lib/tender/compare.ts, so that a clause
 * exported again with other spaces keeps its key.
 */
create function public.tender_normal_text(p_text text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(p_text,
    '[ \t\n\r\f\v\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+', ' ', 'g'), ' ');
$$;

/** A detail holds short written values and references, never a text or an object. */
create function public.tender_detail_ok(p_detail jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_detail) = 'object' and pg_column_size(p_detail) <= 4000
    and not exists (
      select 1 from jsonb_each(p_detail) e
      where char_length(e.key) > 40
        or jsonb_typeof(e.value) = 'object'
        or (jsonb_typeof(e.value) = 'string' and char_length(e.value #>> '{}') > 50)
        or (jsonb_typeof(e.value) = 'array' and exists (
          select 1 from jsonb_array_elements(e.value) x
          where jsonb_typeof(x) <> 'string' or char_length(x #>> '{}') > 50))
    );
$$;

/** Counts are whole numbers by name: no text, no score. */
create function public.tender_counts_ok(p_counts jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_counts) = 'object'
    and not exists (
      select 1 from jsonb_each(p_counts) e
      where e.key !~ '^[a-z][a-z_]{0,39}$' or jsonb_typeof(e.value) <> 'number'
        or (e.value #>> '{}') !~ '^[0-9]{1,9}$'
    );
$$;

-- 2. Tables ---------------------------------------------------------------------------------------

-- A person's decision on one piece of the tender documents. The latest row that still holds at
-- the date read is the decision (tender_pairs_at).
create table public.tender_pair (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  piece_id uuid not null,
  decision public.tender_pair_decision not null,
  document_id uuid,
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (piece_id, project_id) references public.tender_piece (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id),
  check ((decision = 'paired') = (document_id is not null))
);
create index tender_pair_piece_idx on public.tender_pair (piece_id, seq desc);

create table public.tender_reading (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  pass public.tender_pass not null,
  -- The baseline in force on this day, as recorded at `recorded_at` (R35).
  effective_on date not null,
  recorded_at timestamptz not null default now(),
  counts jsonb not null default '{}' check (public.tender_counts_ok(counts)),
  -- Over the keys of its findings: the audit row of the reading covers them.
  content_digest text not null check (content_digest ~ '^[0-9a-f]{64}$'),
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (id, project_id)
);
create index tender_reading_project_idx on public.tender_reading (project_id, pass, seq desc);

-- The pairs as a reading saw them. `undecided` is a tender piece nobody decided on, or a piece
-- of the baseline whose standing cannot be told while a tender piece is undecided.
create table public.tender_reading_pair (
  reading_id uuid not null,
  project_id uuid not null references public.project (id) on delete cascade,
  ordinal integer not null check (ordinal >= 0),
  state public.tender_pair_state not null,
  piece_id uuid,
  document_id uuid,
  -- The indices and the date recorded on both pieces, as short written values.
  detail jsonb not null default '{}' check (public.tender_detail_ok(detail)),
  primary key (reading_id, ordinal),
  unique (reading_id, piece_id),
  foreign key (reading_id, project_id) references public.tender_reading (id, project_id)
    on delete cascade,
  foreign key (piece_id, project_id) references public.tender_piece (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id),
  check (case state
    when 'identical' then piece_id is not null and document_id is not null
    when 'different' then piece_id is not null and document_id is not null
    when 'only_in_tender' then piece_id is not null and document_id is null
    when 'only_in_baseline' then piece_id is null and document_id is not null
    else (piece_id is null) <> (document_id is null) end)
);

create table public.tender_finding (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  reading_id uuid not null,
  project_id uuid not null references public.project (id) on delete cascade,
  pass public.tender_pass not null,
  kind public.tender_finding_kind not null,
  informative boolean not null,
  -- The pair the finding belongs to: a tender piece, a piece of the baseline, or both.
  piece_id uuid,
  document_id uuid,
  -- Composed here: the kind's family, the tender piece (or the baseline piece when there is no
  -- tender piece) and the article or row. Never the baseline piece of a pair.
  object_key text not null check (char_length(object_key) between 1 and 300),
  finding_key text not null check (finding_key ~ '^[0-9a-f]{64}$'),
  key_version smallint not null default 1,
  -- Written quantities, units, indices, an article number: never a text, never a state.
  detail jsonb not null default '{}' check (
    public.tender_detail_ok(detail) and not (detail ? 'state') and not (detail ? 'score')),
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (reading_id, kind, object_key),
  unique (id, project_id),
  foreign key (reading_id, project_id) references public.tender_reading (id, project_id)
    on delete cascade,
  foreign key (piece_id, project_id) references public.tender_piece (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id),
  check (piece_id is not null or document_id is not null),
  check (pass = public.tender_finding_pass(kind)),
  check (informative = public.tender_finding_informative(kind))
);
create index tender_finding_key_idx on public.tender_finding (project_id, finding_key);

-- A side of a finding: a whole piece, or a passage of one of its fragments.
create table public.tender_finding_source (
  finding_id uuid not null,
  project_id uuid not null references public.project (id) on delete cascade,
  ordinal smallint not null check (ordinal between 0 and 49),
  side public.tender_source_side not null,
  piece_id uuid,
  tender_fragment_id uuid,
  document_id uuid,
  fragment_id uuid,
  passage text check (char_length(passage) between 1 and 4000),
  primary key (finding_id, ordinal),
  foreign key (finding_id, project_id) references public.tender_finding (id, project_id)
    on delete cascade,
  foreign key (piece_id, project_id) references public.tender_piece (id, project_id)
    on delete cascade,
  foreign key (tender_fragment_id, project_id) references public.tender_fragment (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id),
  check (case side
    when 'tender' then piece_id is not null and document_id is null and fragment_id is null
      and (tender_fragment_id is null) = (passage is null)
    else document_id is not null and piece_id is null and tender_fragment_id is null
      and (fragment_id is null) = (passage is null) end)
);

-- 3. Insert-only, audit, row-level security -------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['tender_pair', 'tender_reading', 'tender_reading_pair',
    'tender_finding', 'tender_finding_source'] loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy second_factor on public.%I as restrictive for all to authenticated '
      'using ((select public.require_aal2())) with check ((select public.require_aal2()))', t);
    execute format('create policy %1$s_select on public.%1$s for select to authenticated
      using (project_id in (select public.tender_projects()))', t);
    execute format('revoke all on public.%I from anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  -- A reading's row holds the digest of its findings' keys, so the chain covers them.
  foreach t in array array['tender_pair', 'tender_reading'] loop
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
  end loop;
end;
$$;
revoke all on sequence public.tender_pair_seq_seq, public.tender_reading_seq_seq,
  public.tender_finding_seq_seq from anon, authenticated, service_role;

-- 4. The pairs at a date ---------------------------------------------------------------------------

/**
 * The pieces of the baseline a tender document can be set against: the contract pieces in force
 * on the day, as recorded at the instant. A change order is not one (nothing of it was priced),
 * nor a reference text.
 */
create function public.tender_baseline_pieces(
  p_project_id uuid, p_effective_on date, p_recorded_at timestamptz
) returns table (document_id uuid, sha256 text)
language sql stable security invoker set search_path = '' as $$
  select d.id, d.sha256
  from public.baseline_in_force(p_project_id, p_effective_on, p_recorded_at) b
  join public.document d on d.id = b.document_id
  where d.phase = 'contract'
    and d.piece_kind not in ('change_order', 'regulation', 'mandatory_standard',
      'voluntary_standard');
$$;

/**
 * The state of every pair at a date, for an account that reads the tender file; no row for
 * another. A tender piece whose bytes are those of a piece in force is identical to it, whatever
 * was decided. Otherwise only the rows from the latest one that is not a pairing count: the
 * latest pairing after it whose paired piece is in force at that date holds (a pairing with a
 * piece since replaced does not hold for a later date, and holds again for an earlier one); if
 * pairings were recorded after it and none holds, the piece is undecided, and what was decided
 * before them does not come back; with no pairing after it, that row is the decision. Without
 * one, the piece is undecided. A piece of the baseline that nothing is set against is only in
 * the baseline; the reading tells whether that can be said (no tender piece undecided).
 */
create function public.tender_pairs_at(
  p_project_id uuid,
  p_effective_on date default (now() at time zone 'utc')::date,
  p_recorded_at timestamptz default now()
) returns table (piece_id uuid, document_id uuid, state public.tender_pair_state)
language sql stable security invoker set search_path = '' as $$
  with force as (
    select b.document_id, b.sha256
    from public.tender_baseline_pieces(p_project_id, p_effective_on,
      least(p_recorded_at, now())) b
    where public.reads_tender(p_project_id)
  ), pieces as (
    select t.id, t.sha256, t.seq from public.tender_piece t
    where t.project_id = p_project_id and t.kind = 'tender_document'
      and t.created_at <= p_recorded_at
      and public.reads_tender(p_project_id)
  ), decided as (
    select p.id as piece_id, p.seq,
      (select f.document_id from force f where f.sha256 = p.sha256 limit 1) as same,
      d.decision, d.document_id
    from pieces p
    left join lateral (
      select r.decision, r.document_id from public.tender_pair r
      where r.piece_id = p.id and r.decided_at <= p_recorded_at
        and r.seq >= coalesce((select max(n.seq) from public.tender_pair n
          where n.piece_id = p.id and n.decided_at <= p_recorded_at
            and n.decision <> 'paired'), 0)
        and case when r.decision = 'paired'
          then r.document_id in (select f.document_id from force f)
          else not exists (select 1 from public.tender_pair l
            where l.piece_id = p.id and l.decided_at <= p_recorded_at
              and l.decision = 'paired' and l.seq > r.seq) end
      order by r.seq desc limit 1
    ) d on true
  ), tender_side as (
    select x.piece_id, x.seq,
      case when x.same is not null then x.same
        when x.decision = 'paired' then x.document_id end as document_id,
      case when x.same is not null then 'identical'
        when x.decision = 'paired' then 'different'
        when x.decision = 'no_counterpart' then 'only_in_tender'
        else 'undecided' end::public.tender_pair_state as state
    from decided x
  )
  select s.piece_id, s.document_id, s.state from (
    select t.piece_id, t.document_id, t.state, 0 as side, t.seq as rank, '' as tie
    from tender_side t
    union all
    select null, f.document_id, 'only_in_baseline'::public.tender_pair_state, 1, 0,
      f.document_id::text
    from force f
    where f.document_id not in (
      select t.document_id from tender_side t where t.document_id is not null)
  ) s
  order by s.side, s.rank, s.tie;
$$;

-- 5. A person's decision on a pair -----------------------------------------------------------------

/**
 * Records what a person decided for one piece of the tender documents: paired with a contract
 * piece of the project, without a counterpart in the baseline, or undecided again. By an account
 * that writes the tender file.
 */
create function public.record_tender_pair(
  p_piece_id uuid, p_decision public.tender_pair_decision, p_document_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select t.project_id into v_project_id from public.tender_piece t
  where t.id = p_piece_id and t.kind = 'tender_document';
  if v_project_id is null or not public.writes_tender(v_project_id) then
    raise exception 'piece % not found', p_piece_id using errcode = 'insufficient_privilege';
  end if;
  if p_decision is null or (p_decision = 'paired') <> (p_document_id is not null) then
    raise exception 'a pairing names a piece of the baseline, another decision names none'
      using errcode = 'invalid_parameter_value';
  end if;
  -- One at a time with a reading of the same project, which reads the latest decisions.
  perform pg_advisory_xact_lock(hashtextextended('tender_pair:' || v_project_id::text, 0));
  if p_document_id is not null and not exists (
    select 1 from public.document d
    where d.id = p_document_id and d.project_id = v_project_id and d.phase = 'contract'
      and d.piece_kind not in ('change_order', 'regulation', 'mandatory_standard',
        'voluntary_standard')
      and exists (select 1 from public.baseline_entry b where b.document_id = d.id)
  ) then
    raise exception 'a tender piece is paired with a contract piece of the project''s baseline'
      using errcode = 'check_violation';
  end if;
  -- The instant is taken once the lock is held: a reading that waited for this decision knows it.
  insert into public.tender_pair (project_id, piece_id, decision, document_id, decided_by,
    decided_at)
  values (v_project_id, p_piece_id, p_decision, p_document_id, auth.uid(), clock_timestamp())
  returning id into v_id;
  return v_id;
end;
$$;

-- 6. A reading --------------------------------------------------------------------------------------

/**
 * Records one reading of the tender documents against the baseline in force on a day. The
 * database works out the pairs and the findings on whole pieces; `p_findings` holds the
 * differences of articles and rows the server computed, each as
 *   { kind, piece_id, document_id, ref, detail,
 *     sources: [{ side, fragment_id, passage }], basis: [{ side, fragment_id }] }
 * and is accepted only for a pair this reading knows as different: an unconfirmed pair gives no
 * finding. A passage is an exact substring of its fragment, and every fragment named belongs to
 * the pair's piece on its side. The key of a finding is computed here, from the kind, the object
 * and the normalised text of every fragment of its basis; the side a finding says is absent is
 * not part of it. `p_compared` names the pairs the server compared, as
 * [{ piece_id, document_id }]: when they are not the pairs this reading knows as different, a
 * pair was decided meanwhile and nothing is recorded (AR121). A detail holds only the names
 * this pass writes; a written quantity or unit is the one of the row cited. A refusal names the
 * position of the finding, never a text.
 */
create function public.record_tender_reading(
  p_project_id uuid,
  p_pass public.tender_pass,
  p_effective_on date,
  p_findings jsonb default '[]',
  p_counts jsonb default '{}',
  p_compared jsonb default '[]'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := gen_random_uuid();
  v_now timestamptz;
  v_undecided integer;
  v_detail jsonb;
  v_pairs jsonb;
  v_rows jsonb := '[]';
  v_finding jsonb;
  v_position integer := 0;
  v_kind public.tender_finding_kind;
  v_piece uuid;
  v_document uuid;
  v_ref text;
  v_family text;
  v_absent public.tender_source_side;
  v_sources jsonb;
  v_basis jsonb;
  v_digests jsonb;
  v_object text;
  v_row jsonb;
  v_finding_id uuid;
  v_source jsonb;
  v_ordinal integer;
begin
  perform public.require_aal2();
  perform public.require_tender_writer(p_project_id);
  -- This function records the one pass it knows; a later pass has its own.
  if p_pass is null or p_pass::text <> 'documents_as_priced' or p_effective_on is null
      or p_effective_on > (now() at time zone 'utc')::date
      + 3650 then
    raise exception 'a reading has a pass and a day' using errcode = 'invalid_parameter_value';
  end if;
  -- Each finding is checked and stored by itself: 1500 is what fits, with a margin, in the few
  -- seconds a call of an account has (2000 took 3.4 s where this was measured, 5000 ran out).
  if jsonb_typeof(coalesce(p_findings, '[]')) <> 'array' or jsonb_array_length(p_findings) > 1500
      or jsonb_typeof(coalesce(p_compared, '[]')) <> 'array'
      or jsonb_array_length(p_compared) > 5000
      or not public.tender_counts_ok(coalesce(p_counts, '{}'))
      -- The counts this pass writes, by name: nothing else is stored beside them.
      or exists (select 1 from jsonb_object_keys(coalesce(p_counts, '{}')) k
        where k <> all (array['articles_compared', 'articles_identical',
          'unnumbered_unmatched_tender', 'unnumbered_unmatched_baseline', 'rows_compared',
          'rows_identical', 'quantities_not_compared', 'rows_designation_differs',
          'rows_unmatched_tender', 'rows_unmatched_baseline', 'pairs_not_compared'])) then
    raise exception 'findings are a list of at most 1500, counts are whole numbers by name'
      using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tender_pair:' || p_project_id::text, 0));
  -- Once the lock is held: every decision recorded before this reading is known at its instant.
  v_now := clock_timestamp();

  -- The pairs, worked out here, once. While a tender piece is undecided, a piece of the baseline
  -- that nothing is set against is not said to be only in the baseline.
  select coalesce(jsonb_agg(jsonb_build_object(
      'piece_id', x.piece_id, 'document_id', x.document_id, 'state', x.state::text,
      'piece_sha', t.sha256, 'document_sha', d.sha256,
      'detail', jsonb_strip_nulls(jsonb_build_object(
        'tender_index', t.piece_index, 'tender_dated_on', t.dated_on::text,
        'baseline_index', coalesce((select r.index_label from public.piece_reference r
          where r.document_id = d.id order by r.seq desc limit 1), d.index_label)))
    ) order by x.ordinality), '[]')
  into v_pairs
  from public.tender_pairs_at(p_project_id, p_effective_on, v_now) with ordinality x
  left join public.tender_piece t on t.id = x.piece_id
  left join public.document d on d.id = x.document_id;
  select count(*) into v_undecided from jsonb_array_elements(v_pairs) p
  where p ->> 'state' = 'undecided';
  if v_undecided > 0 then
    select jsonb_agg(case when p.value ->> 'state' = 'only_in_baseline'
        then p.value || jsonb_build_object('state', 'undecided') else p.value end
      order by p.ordinality)
    into v_pairs from jsonb_array_elements(v_pairs) with ordinality p;
  end if;

  -- The pairs the server compared are the pairs that differ here, or a pair was decided between
  -- its reading of them and this recording.
  if exists (select 1 from jsonb_array_elements(coalesce(p_compared, '[]')) c
      where coalesce(c ->> 'piece_id', '') !~ '^[0-9a-f-]{36}$'
        or coalesce(c ->> 'document_id', '') !~ '^[0-9a-f-]{36}$')
    or (select coalesce(jsonb_agg(q.x order by q.x), '[]') from (
        select (p ->> 'piece_id') || ':' || (p ->> 'document_id') as x
        from jsonb_array_elements(v_pairs) p where p ->> 'state' = 'different') q)
      is distinct from
      (select coalesce(jsonb_agg(q.x order by q.x), '[]') from (
        select distinct (c ->> 'piece_id') || ':' || (c ->> 'document_id') as x
        from jsonb_array_elements(coalesce(p_compared, '[]')) c) q) then
    raise exception 'the pairs changed since they were read' using errcode = 'AR121';
  end if;

  -- The findings on whole pieces.
  for v_row in select * from jsonb_array_elements(v_pairs) loop
    if v_row ->> 'state' not in ('different', 'only_in_tender', 'only_in_baseline') then
      continue;
    end if;
    v_kind := case v_row ->> 'state' when 'different' then 'piece_differs'
      when 'only_in_tender' then 'piece_only_in_tender' else 'piece_only_in_baseline' end;
    v_object := case when v_row ->> 'piece_id' is not null then 'piece:' || (v_row ->> 'piece_id')
      else 'document:' || (v_row ->> 'document_id') end;
    v_rows := v_rows || jsonb_build_object(
      'kind', v_kind, 'piece_id', v_row -> 'piece_id', 'document_id', v_row -> 'document_id',
      'object_key', v_object, 'detail', v_row -> 'detail',
      'finding_key', encode(sha256(convert_to(jsonb_build_array(v_kind::text, v_object,
        v_row -> 'piece_sha', v_row -> 'document_sha')::text, 'UTF8')), 'hex'),
      'sources', (
        select coalesce(jsonb_agg(s), '[]') from (
          select jsonb_build_object('side', 'tender', 'piece_id', v_row -> 'piece_id') as s
          where v_row ->> 'piece_id' is not null
          union all
          select jsonb_build_object('side', 'baseline', 'document_id', v_row -> 'document_id')
          where v_row ->> 'document_id' is not null
        ) q));
  end loop;

  -- The differences of articles and rows, each within a pair known as different.
  for v_finding in select * from jsonb_array_elements(coalesce(p_findings, '[]')) loop
    v_position := v_position + 1;
    begin
      v_kind := (v_finding ->> 'kind')::public.tender_finding_kind;
      v_piece := (v_finding ->> 'piece_id')::uuid;
      v_document := (v_finding ->> 'document_id')::uuid;
    exception when others then
      raise exception 'finding %: a kind and a pair', v_position using errcode = 'check_violation';
    end;
    v_ref := v_finding ->> 'ref';
    v_family := split_part(v_kind::text, '_', 1);
    if v_kind is null or public.tender_finding_pass(v_kind) <> p_pass
        or v_family not in ('article', 'row', 'quantity') then
      raise exception 'finding %: not a difference of this pass', v_position
        using errcode = 'check_violation';
    end if;
    if v_kind = 'quantity_not_compared' then
      v_family := 'row';
    end if;
    if not exists (
      select 1 from jsonb_array_elements(v_pairs) p
      where p ->> 'state' = 'different' and (p ->> 'piece_id')::uuid = v_piece
        and (p ->> 'document_id')::uuid = v_document
    ) then
      raise exception 'finding %: its pair is not a confirmed pair of two different pieces',
        v_position using errcode = 'check_violation';
    end if;
    if v_ref is null or (v_family = 'article' and v_ref !~ '^[0-9A-Z.]{1,100}$')
        or (v_family = 'row' and v_ref !~
          '^(n:[0-9A-Z.]{1,100}|nd:[0-9A-Z.]{1,100}:[0-9a-f]{32}|d:[0-9a-f]{32})$') then
      raise exception 'finding %: an article or a row reference', v_position
        using errcode = 'check_violation';
    end if;
    -- A detail holds the names this pass writes for the kind's family, and nothing else.
    v_detail := coalesce(v_finding -> 'detail', '{}');
    if not public.tender_detail_ok(v_detail)
        or exists (select 1 from jsonb_each(v_detail) e where case v_family
          when 'article' then
            (e.key = 'article' and (jsonb_typeof(e.value) <> 'string'
              or e.value #>> '{}' <> v_ref))
            or (e.key in ('tender_fragments', 'baseline_fragments')
              and (jsonb_typeof(e.value) <> 'number' or e.value #>> '{}' !~ '^[0-9]{1,6}$'))
            or e.key not in ('article', 'tender_fragments', 'baseline_fragments')
          else
            (e.key in ('tender_quantity', 'tender_unit', 'baseline_quantity', 'baseline_unit')
              and jsonb_typeof(e.value) not in ('string', 'null'))
            or (e.key = 'changed' and (jsonb_typeof(e.value) <> 'array'
              or exists (select 1 from jsonb_array_elements_text(e.value) c
                where c not in ('quantity', 'unit'))))
            or e.key not in ('tender_quantity', 'tender_unit', 'baseline_quantity',
              'baseline_unit', 'changed')
          end) then
      raise exception 'finding %: a detail of the names and short values of its kind', v_position
        using errcode = 'check_violation';
    end if;
    v_absent := case when v_kind::text like '%\_only\_in\_tender' then 'baseline'
      when v_kind::text like '%\_only\_in\_baseline' then 'tender' end;
    v_sources := coalesce(v_finding -> 'sources', '[]');
    v_basis := coalesce(v_finding -> 'basis', '[]');
    if jsonb_typeof(v_sources) <> 'array' or jsonb_typeof(v_basis) <> 'array'
        or jsonb_array_length(v_sources) not between 1 and 48
        or jsonb_array_length(v_basis) not between 1 and 2000 then
      raise exception 'finding %: sources and a basis', v_position using errcode = 'check_violation';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_sources || v_basis) s
      where jsonb_typeof(s) <> 'object' or coalesce(s ->> 'fragment_id', '') !~
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) then
      raise exception 'finding %: a source names a fragment', v_position
        using errcode = 'check_violation';
    end if;
    -- Every fragment named is of the pair's piece on its side; a passage is an exact substring.
    if exists (
      select 1 from jsonb_array_elements(v_sources || v_basis) s
      where s ->> 'side' is null or s ->> 'side' not in ('tender', 'baseline')
        or s ->> 'fragment_id' is null or s ->> 'side' = v_absent::text
        or (s ->> 'side' = 'tender' and not exists (
          select 1 from public.tender_fragment f
          where f.id = (s ->> 'fragment_id')::uuid and f.piece_id = v_piece
            and f.project_id = p_project_id
            and (not (s ? 'passage') or (s ->> 'passage' <> ''
              and position(s ->> 'passage' in f.text) > 0))))
        or (s ->> 'side' = 'baseline' and not exists (
          select 1 from public.fragment f
          where f.id = (s ->> 'fragment_id')::uuid and f.document_id = v_document
            and f.project_id = p_project_id
            and (not (s ? 'passage') or (s ->> 'passage' <> ''
              and position(s ->> 'passage' in f.text) > 0))))
    ) or exists (
      select 1 from jsonb_array_elements(v_sources) s
      where s ->> 'passage' is null or char_length(s ->> 'passage') > 4000
    ) then
      raise exception 'finding %: a source is a passage of a fragment of its pair', v_position
        using errcode = 'check_violation';
    end if;
    -- A written quantity or unit is the one of the row cited: the column a person mapped on the
    -- tender side, a part of the row's text on the signed side. Nothing else is written there.
    if v_family = 'row' and (
      exists (select 1 from jsonb_each(v_detail) e
        where e.key in ('tender_quantity', 'tender_unit') and jsonb_typeof(e.value) = 'string'
          and not exists (select 1 from jsonb_array_elements(v_sources) s
            join public.tender_fragment f on f.id = (s ->> 'fragment_id')::uuid
              and f.piece_id = v_piece
            where s ->> 'side' = 'tender' and e.value #>> '{}' = left(
              case e.key when 'tender_quantity' then f.quantity else f.unit end, 50)))
      or exists (select 1 from jsonb_each(v_detail) e
        where e.key in ('baseline_quantity', 'baseline_unit')
          and jsonb_typeof(e.value) = 'string'
          and not exists (select 1 from jsonb_array_elements(v_sources) s
            join public.fragment f on f.id = (s ->> 'fragment_id')::uuid
              and f.document_id = v_document
            where s ->> 'side' = 'baseline' and e.value #>> '{}' <> ''
              and position(e.value #>> '{}' in f.text) > 0))
    ) then
      raise exception 'finding %: a written quantity is the one of the row cited', v_position
        using errcode = 'check_violation';
    end if;
    -- A difference seen on both sides cites both.
    if v_absent is null and (
      not exists (select 1 from jsonb_array_elements(v_sources) s where s ->> 'side' = 'tender')
      or not exists (select 1 from jsonb_array_elements(v_sources) s where s ->> 'side' = 'baseline')
    ) then
      raise exception 'finding %: both sides are cited', v_position
        using errcode = 'check_violation';
    end if;
    select jsonb_agg(x.digest order by x.side, x.digest) into v_digests from (
      select distinct b ->> 'side' as side,
        encode(sha256(convert_to(public.tender_normal_text(
          case when b ->> 'side' = 'tender'
            then (select f.text from public.tender_fragment f
              where f.id = (b ->> 'fragment_id')::uuid and f.piece_id = v_piece)
            else (select f.text from public.fragment f
              where f.id = (b ->> 'fragment_id')::uuid and f.document_id = v_document)
          end), 'UTF8')), 'hex') as digest,
        b ->> 'fragment_id' as fragment
      from jsonb_array_elements(v_basis) b
    ) x;
    v_object := v_family || ':' || v_piece::text || ':' || v_ref;
    v_rows := v_rows || jsonb_build_object(
      'kind', v_kind, 'piece_id', v_piece, 'document_id', v_document, 'object_key', v_object,
      'detail', v_detail,
      'finding_key', encode(sha256(convert_to(
        jsonb_build_array(v_kind::text, v_object, v_digests)::text, 'UTF8')), 'hex'),
      -- The side said absent is cited as the whole piece of the pair.
      'sources', v_sources || case v_absent
        when 'baseline' then jsonb_build_array(
          jsonb_build_object('side', 'baseline', 'document_id', v_document))
        when 'tender' then jsonb_build_array(
          jsonb_build_object('side', 'tender', 'piece_id', v_piece))
        else '[]'::jsonb end);
  end loop;

  if exists (
    select 1 from jsonb_array_elements(v_rows) r
    group by r ->> 'kind', r ->> 'object_key' having count(*) > 1
  ) then
    raise exception 'two findings of one kind on one object' using errcode = 'unique_violation';
  end if;

  insert into public.tender_reading (id, project_id, pass, effective_on, recorded_at, counts,
    content_digest, created_by)
  values (v_id, p_project_id, p_pass, p_effective_on, v_now,
    coalesce(p_counts, '{}') || (
      select jsonb_object_agg(s.state, (select count(*) from jsonb_array_elements(v_pairs) p
        where p ->> 'state' = s.state))
      from unnest(array['identical', 'different', 'only_in_tender', 'only_in_baseline',
        'undecided']) s(state)),
    encode(sha256(convert_to(coalesce((
      select string_agg(r ->> 'finding_key', ',' order by r ->> 'finding_key')
      from jsonb_array_elements(v_rows) r), ''), 'UTF8')), 'hex'),
    auth.uid());

  insert into public.tender_reading_pair (reading_id, project_id, ordinal, state, piece_id,
    document_id, detail)
  select v_id, p_project_id, p.ordinality - 1, (p.value ->> 'state')::public.tender_pair_state,
    (p.value ->> 'piece_id')::uuid, (p.value ->> 'document_id')::uuid,
    coalesce(p.value -> 'detail', '{}')
  from jsonb_array_elements(v_pairs) with ordinality p;

  for v_row in select * from jsonb_array_elements(v_rows) loop
    v_kind := (v_row ->> 'kind')::public.tender_finding_kind;
    insert into public.tender_finding (reading_id, project_id, pass, kind, informative, piece_id,
      document_id, object_key, finding_key, detail, created_by)
    values (v_id, p_project_id, p_pass, v_kind, public.tender_finding_informative(v_kind),
      (v_row ->> 'piece_id')::uuid, (v_row ->> 'document_id')::uuid, v_row ->> 'object_key',
      v_row ->> 'finding_key', coalesce(v_row -> 'detail', '{}'), auth.uid())
    returning id into v_finding_id;
    v_ordinal := 0;
    for v_source in select * from jsonb_array_elements(v_row -> 'sources') loop
      insert into public.tender_finding_source (finding_id, project_id, ordinal, side, piece_id,
        tender_fragment_id, document_id, fragment_id, passage)
      values (v_finding_id, p_project_id, v_ordinal,
        (v_source ->> 'side')::public.tender_source_side,
        -- The piece and the document are the pair's own, whatever a source says of them.
        case when v_source ->> 'side' = 'tender' then (v_row ->> 'piece_id')::uuid end,
        case when v_source ->> 'side' = 'tender' then (v_source ->> 'fragment_id')::uuid end,
        case when v_source ->> 'side' = 'baseline' then (v_row ->> 'document_id')::uuid end,
        case when v_source ->> 'side' = 'baseline' then (v_source ->> 'fragment_id')::uuid end,
        v_source ->> 'passage');
      v_ordinal := v_ordinal + 1;
    end loop;
  end loop;
  return v_id;
end;
$$;

-- 7. Grants -----------------------------------------------------------------------------------------

revoke execute on function public.tender_finding_pass, public.tender_finding_informative,
  public.tender_normal_text, public.tender_detail_ok, public.tender_counts_ok,
  public.tender_baseline_pieces, public.tender_pairs_at, public.record_tender_pair,
  public.record_tender_reading
  from public, anon, authenticated, service_role;
grant execute on function public.tender_finding_pass, public.tender_finding_informative,
  public.tender_normal_text, public.tender_detail_ok, public.tender_counts_ok,
  public.tender_baseline_pieces, public.tender_pairs_at, public.record_tender_pair,
  public.record_tender_reading
  to authenticated;
