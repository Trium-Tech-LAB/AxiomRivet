-- R143 (docs/ROADMAP.md, "Documents added by the design office, read on arrival"), part 2: the
-- analyses run on a design office's deposit once the server read it, without a click.
--
-- A deposit read (`deposit_reading`, outcome `read`) queues the analyses of its entry's kind:
-- the equipment tags of a drawing (R21), the stated-against-stated checks of a calculation note's
-- tables by the rule engine and Lean on the values read (as R82: possible gaps only), and, when
-- the deployment's switch is on, the note's inventory proposed by the model (R19) and a
-- datasheet's comparison with the requirements we validated (R22; maintainer, 2026-12-16: the
-- design office sees each gap with the threshold and tolerance at stake). The server
-- advances the queue (`claim_arrival_analysis`, then the writers below, then
-- `finish_arrival_analysis`), each run leased by one process with a token; a run that fails is
-- retried three times and then left failed, with "Run again" for us (`request_arrival_analysis`).
--
-- Nobody of the internal party wrote these rows: they carry no author, and the analysis they
-- come from instead (`arrival_analysis_id`), on the tables our screens already read (note items,
-- passages examined, tag readings, datasheet comparisons). The design office reads, through
-- `design_office_findings`, every finding on its own index and the model's proposals as they
-- came out, never a row a person of the internal party wrote or a decision of ours.
--
-- Errors: AR286 (the run's lease is not held: another process claimed it, or it expired), AR287
-- (not a run of an index this account may run again), AR288 (a datasheet compared on arrival with
-- a requirement whose cited piece the design office does not read).

-- 1. Tables ---------------------------------------------------------------------------------------

create table public.arrival_analysis (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  entry_id uuid not null,
  file_id uuid not null references public.index_file (id) on delete cascade,
  document_id uuid not null,
  kind text not null check (kind in ('tags', 'note_tables', 'note_inventory',
    'datasheet_comparison')),
  -- The account whose deposit is analysed; never the author of what the analysis writes.
  depositor_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (document_id, kind),
  unique (id, project_id),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade
);
create index arrival_analysis_entry_idx on public.arrival_analysis (project_id, entry_id);
create index arrival_analysis_created_idx on public.arrival_analysis (created_at);

create table public.arrival_attempt (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  analysis_id uuid not null,
  entry_id uuid not null,
  outcome text not null check (outcome in ('started', 'done', 'not_applicable', 'requeued',
    'failed', 'waiting_cap', 'superseded', 'requested')),
  token uuid,
  lease_until timestamptz,
  -- A short code, never a message: a message could hold a file's words.
  error_code text check (error_code ~ '^[A-Za-z0-9_]{1,32}$'),
  counts jsonb not null default '{}' check (jsonb_typeof(counts) = 'object'),
  -- The person of the internal party who asked to run it again; nobody else is named here.
  author_id uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (analysis_id, project_id) references public.arrival_analysis (id, project_id)
    on delete cascade,
  check ((outcome = 'started') = (token is not null and lease_until is not null)),
  check ((outcome = 'requested') = (author_id is not null))
);
create index arrival_attempt_analysis_idx on public.arrival_attempt (analysis_id, seq desc);

create table public.arrival_finding (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  analysis_id uuid not null,
  entry_id uuid not null,
  document_id uuid not null,
  kind text not null check (kind in ('table_gap')),
  ordinal integer not null check (ordinal >= 0),
  -- Closed keys, no free text (arrival_finding_guard): what the engine computed on the values read.
  detail jsonb not null check (jsonb_typeof(detail) = 'object'),
  -- The passages of the deposited document each value rests on: [{fragment_id, passage}].
  sources jsonb not null check (jsonb_typeof(sources) = 'array' and jsonb_array_length(sources)
    between 1 and 50),
  created_at timestamptz not null default now(),
  unique (analysis_id, ordinal),
  unique (id, project_id),
  foreign key (analysis_id, project_id) references public.arrival_analysis (id, project_id)
    on delete cascade
);
create index arrival_finding_entry_idx on public.arrival_finding (project_id, entry_id);

-- The deployment's switch of the analyses with a model (on by default), set by a deployment
-- administrator; the reading and the analyses without a model cannot be turned off.
create table public.arrival_setting (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  model_analyses boolean not null,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

do $$
declare
  t text;
begin
  foreach t in array array['arrival_analysis', 'arrival_attempt', 'arrival_finding',
    'arrival_setting']
  loop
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
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%I from service_role', t);
  end loop;
  foreach t in array array['arrival_analysis', 'arrival_attempt', 'arrival_finding']
  loop
    execute format('create policy api_projects on public.%I as restrictive for all '
      'using ((select not public.is_api_session()) or public.api_reaches(project_id)) '
      'with check ((select not public.is_api_session()) or public.api_reaches(project_id))', t);
    -- Read by a person of the internal party who reads the entry, as part 1's tables; a design
    -- office reads its own through design_office_findings.
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %1$s_select on public.%1$s for select to authenticated '
      'using (project_id in (select public.full_projects()) '
      'or (project_id in (select public.limited_projects()) '
      'and entry_id in (select public.readable_entries())))', t);
  end loop;
end;
$$;
-- A run's lease token stays with the server: our accounts read every other column.
revoke select on public.arrival_attempt from authenticated;
grant select (id, seq, project_id, analysis_id, entry_id, outcome, lease_until, error_code,
  counts, author_id, created_at) on public.arrival_attempt to authenticated;
revoke all on sequence public.arrival_attempt_seq_seq, public.arrival_setting_seq_seq
  from anon, authenticated;

-- 2. The tables our screens read: a row the analysis wrote names it instead of an author ----------

do $$
declare
  t text;
begin
  foreach t in array array['note_item', 'note_examination', 'note_fragment_examined',
    'tag_reading', 'datasheet_comparison']
  loop
    execute format('alter table public.%I alter column author_id drop not null', t);
    execute format('alter table public.%I add column arrival_analysis_id uuid '
      'references public.arrival_analysis (id) on delete cascade', t);
    execute format('alter table public.%1$I add constraint %1$s_author_or_arrival '
      'check ((author_id is null) = (arrival_analysis_id is not null))', t);
  end loop;
end;
$$;

-- 3. Guards ---------------------------------------------------------------------------------------

/**
 * A finding rests on passages of the analysed document, exact substrings of its fragments
 * (invariant 2), and holds only what the engine computed: no free text.
 */
create function public.arrival_finding_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_analysis public.arrival_analysis;
  v_source jsonb;
begin
  select * into v_analysis from public.arrival_analysis a where a.id = new.analysis_id;
  if v_analysis.id is null or v_analysis.entry_id <> new.entry_id
     or v_analysis.document_id <> new.document_id or v_analysis.kind <> 'note_tables' then
    raise exception 'a finding belongs to its analysis' using errcode = 'check_violation';
  end if;
  for v_source in select * from jsonb_array_elements(new.sources) loop
    if jsonb_typeof(v_source) <> 'object' or (v_source - array['fragment_id', 'passage']) <> '{}'
       or not exists (
         select 1 from public.fragment f
         where f.id = (v_source ->> 'fragment_id')::uuid and f.document_id = new.document_id
           and char_length(v_source ->> 'passage') between 1 and 4000
           and strpos(f.text, v_source ->> 'passage') > 0) then
      raise exception 'a source is an exact passage of the analysed document'
        using errcode = 'AR071';
    end if;
  end loop;
  if (new.detail - array['rule', 'check', 'inputs', 'threshold', 'assurance', 'computed',
        'computedExact', 'computedUnit']) <> '{}'
     or jsonb_typeof(new.detail -> 'rule') <> 'string'
     or (new.detail ->> 'rule') !~ '^[a-z_]{1,40}$'
     or (new.detail ->> 'check') !~ '^[a-z_]{1,40}$'
     or coalesce(new.detail ->> 'assurance', '') not in ('formal_proof', 'calculation')
     or jsonb_typeof(new.detail -> 'inputs') <> 'array'
     or jsonb_array_length(new.detail -> 'inputs') > 50
     or exists (
       select 1 from jsonb_array_elements(new.detail -> 'inputs') i
       where jsonb_typeof(i) <> 'object' or (i - array['name', 'value', 'unit']) <> '{}'
         or (i ->> 'name') !~ '^[a-z_0-9.]{1,40}$'
         or (i ->> 'value') !~ '^[-+0-9.eE]{1,60}$'
         or char_length(coalesce(i ->> 'unit', '')) > 20)
     or jsonb_typeof(new.detail -> 'threshold') <> 'object'
     or ((new.detail -> 'threshold') - array['comparator', 'threshold', 'unit', 'tolerance']) <> '{}'
     or (new.detail -> 'computed' is not null and jsonb_typeof(new.detail -> 'computed') <> 'null'
       and (new.detail ->> 'computed') !~ '^[-+0-9.eE/]{1,200}$')
     or (new.detail -> 'computedExact' is not null
       and jsonb_typeof(new.detail -> 'computedExact') <> 'null'
       and coalesce(new.detail ->> 'computedExact', '') !~ '^-?[0-9]{1,90}/[0-9]{1,90}$')
     or (new.detail -> 'computedUnit' is not null
       and jsonb_typeof(new.detail -> 'computedUnit') <> 'null'
       and (jsonb_typeof(new.detail -> 'computedUnit') <> 'string'
         or char_length(new.detail ->> 'computedUnit') > 20)) then
    raise exception 'a finding holds what the engine computed, nothing else'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger arrival_finding_guard before insert on public.arrival_finding
for each row execute function public.arrival_finding_guard();

-- 4. Helpers --------------------------------------------------------------------------------------

/** Whether the analyses with a model run on deposits (on until an administrator turns them off). */
create function public.arrival_model_on() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.model_analyses from public.arrival_setting s order by s.seq desc
    limit 1), true);
$$;

/** Turns the analyses with a model on deposits on or off, for the whole deployment. */
create function public.set_arrival_model_analyses(p_on boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if public.is_api_session() or auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'a deployment administrator sets it' using errcode = 'insufficient_privilege';
  end if;
  if p_on is null then
    raise exception 'on or off' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.arrival_setting (model_analyses) values (p_on) returning id into v_id;
  return v_id;
end;
$$;

/**
 * Holds the run's lock and checks that its latest attempt is the caller's live lease. Every
 * writer calls it first: a process whose lease expired and was claimed again writes nothing.
 */
create function public.arrival_lease_held(p_analysis_id uuid, p_token uuid)
returns public.arrival_analysis
language plpgsql security definer set search_path = '' as $$
declare
  v_analysis public.arrival_analysis;
begin
  perform pg_advisory_xact_lock(hashtextextended('axr.arrival:' || p_analysis_id::text, 0));
  select * into v_analysis from public.arrival_analysis a where a.id = p_analysis_id;
  if v_analysis.id is null or p_token is null or not exists (
    select 1 from (
      select t.outcome, t.token, t.lease_until from public.arrival_attempt t
      where t.analysis_id = p_analysis_id order by t.seq desc limit 1) l
    where l.outcome = 'started' and l.token = p_token and l.lease_until > now()) then
    raise exception 'the run''s lease is not held' using errcode = 'AR286';
  end if;
  return v_analysis;
end;
$$;

-- 5. Queueing on a deposit read -------------------------------------------------------------------

create function public.queue_arrival_analyses() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_kind public.register_kind;
begin
  if new.outcome <> 'read' then
    return new;
  end if;
  select e.kind into v_kind from public.register_entry e where e.id = new.entry_id;
  insert into public.arrival_analysis (project_id, entry_id, file_id, document_id, kind,
    depositor_id)
  select new.project_id, new.entry_id, new.file_id, new.document_id, k, new.depositor_id
  from unnest(case v_kind
      when 'drawing' then array['tags']
      when 'calculation_note' then
        case when public.arrival_model_on() then array['note_tables', 'note_inventory']
          else array['note_tables'] end
      when 'datasheet' then
        case when public.arrival_model_on() then array['datasheet_comparison']
          else array[]::text[] end
      else array[]::text[] end) k
  on conflict (document_id, kind) do nothing;
  -- The same bytes read again as this document after another one: its runs left superseded go
  -- on, since the document is the entry's current one again.
  insert into public.arrival_attempt (project_id, analysis_id, entry_id, outcome)
  select a.project_id, a.id, a.entry_id, 'requeued'
  from public.arrival_analysis a
  where a.document_id = new.document_id
    and (select t.outcome from public.arrival_attempt t where t.analysis_id = a.id
         order by t.seq desc limit 1) = 'superseded'
    -- An older deposit read late stays superseded by the newer one.
    and not public.arrival_superseded(a.entry_id, a.document_id);
  return new;
end;
$$;
create trigger queue_arrival_analyses after insert on public.deposit_reading
for each row execute function public.queue_arrival_analyses();

-- 6. The server's queue ---------------------------------------------------------------------------

/**
 * Whether the entry's latest deposit read, latest by deposit and not by reading, is another
 * document than `p_document_id`.
 */
create function public.arrival_superseded(p_entry_id uuid, p_document_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  -- The latest by the order of the deposits, never of the readings: an older deposit read late
  -- (our "Read" after a failure, the timer) never takes the place of a newer one.
  select coalesce((
    select r.document_id is distinct from p_document_id from public.deposit_reading r
    join public.index_file f on f.id = r.file_id
    join public.register_index_event v on v.id = f.event_id
    where r.entry_id = p_entry_id and r.outcome = 'read'
    order by v.seq desc, r.seq desc limit 1), false);
$$;

/**
 * Claims the oldest run that may go now, under a lease of `p_seconds`: never run, run again in
 * parts, asked again by us, a lease expired (recorded as a failure), a failure retried after a
 * pause (three at most since the last "Run again"), a run past the monthly cap after an hour. A
 * run whose file is no longer its index's latest is superseded; a run with a model waits while
 * the switch is off. Only runs that may go are candidates, so runs that failed for good never
 * hold back the others. `p_document_id` and `p_model` narrow it to one document's runs
 * without a model, run within the deposit's request. Executed by the service role alone.
 */
create function public.claim_arrival_analysis(p_seconds integer default 900,
  p_document_id uuid default null, p_model boolean default true)
returns table (analysis_id uuid, kind text, project_id uuid, entry_id uuid, document_id uuid,
  token uuid)
language plpgsql security definer set search_path = '' as $$
declare
  v_candidate record;
  v_latest public.arrival_attempt;
  v_failures integer;
  v_expired boolean;
  v_token uuid;
begin
  if p_seconds is null or p_seconds not between 30 and 3600 then
    raise exception 'a lease of 30 s to 1 h' using errcode = 'invalid_parameter_value';
  end if;
  for v_candidate in
    select a.* from public.arrival_analysis a
    left join lateral (
      select t.outcome, t.created_at, t.lease_until from public.arrival_attempt t
      where t.analysis_id = a.id order by t.seq desc limit 1) l on true
    left join lateral (
      select count(*)::integer as n from public.arrival_attempt t
      where t.analysis_id = a.id and t.outcome = 'failed'
        and t.seq > coalesce((select max(r.seq) from public.arrival_attempt r
          where r.analysis_id = a.id and r.outcome = 'requested'), 0)) f on true
    where (a.kind not in ('note_inventory', 'datasheet_comparison')
        or (p_model and public.arrival_model_on()))
      and (p_document_id is null or a.document_id = p_document_id)
      and (l.outcome is null
        or l.outcome in ('requeued', 'requested')
        or (l.outcome = 'started' and l.lease_until <= now())
        or (l.outcome = 'failed' and f.n < 3
          and l.created_at <= now() - f.n * interval '5 minutes')
        or (l.outcome = 'waiting_cap' and l.created_at <= now() - interval '1 hour'))
    order by a.created_at, a.id
    limit 200
  loop
    if not pg_try_advisory_xact_lock(hashtextextended('axr.arrival:' || v_candidate.id::text, 0))
    then
      continue;
    end if;
    select * into v_latest from public.arrival_attempt t
    where t.analysis_id = v_candidate.id order by t.seq desc limit 1;
    -- Read again under the lock: another process may have claimed or ended it meanwhile.
    if v_latest.outcome in ('done', 'not_applicable', 'superseded')
       or (v_latest.outcome = 'started' and v_latest.lease_until > now()) then
      continue;
    end if;
    -- A later deposit of the entry was read as another document: its own analyses run, this one
    -- is left. The same bytes deposited again read as this very document, whose runs go on.
    if public.arrival_superseded(v_candidate.entry_id, v_candidate.document_id) then
      insert into public.arrival_attempt (project_id, analysis_id, entry_id, outcome)
      values (v_candidate.project_id, v_candidate.id, v_candidate.entry_id, 'superseded');
      continue;
    end if;
    v_expired := v_latest.outcome = 'started' and v_latest.lease_until <= now();
    if v_expired then
      insert into public.arrival_attempt (project_id, analysis_id, entry_id, outcome, error_code)
      values (v_candidate.project_id, v_candidate.id, v_candidate.entry_id, 'failed',
        'lease_expired')
      returning * into v_latest;
    end if;
    select count(*) into v_failures from public.arrival_attempt t
    where t.analysis_id = v_candidate.id and t.outcome = 'failed'
      and t.seq > coalesce((select max(r.seq) from public.arrival_attempt r
        where r.analysis_id = v_candidate.id and r.outcome = 'requested'), 0);
    -- A process that stopped is replaced at once; a run that failed waits a little longer each
    -- time before it is tried again.
    if v_latest.outcome = 'failed' and (v_failures >= 3 or (not v_expired
        and v_latest.created_at > now() - v_failures * interval '5 minutes'))
    then
      continue;
    end if;
    if v_latest.outcome = 'waiting_cap' and v_latest.created_at > now() - interval '1 hour'
    then
      continue;
    end if;
    v_token := gen_random_uuid();
    insert into public.arrival_attempt (project_id, analysis_id, entry_id, outcome, token,
      lease_until)
    values (v_candidate.project_id, v_candidate.id, v_candidate.entry_id, 'started', v_token,
      now() + make_interval(secs => p_seconds));
    return query select v_candidate.id, v_candidate.kind, v_candidate.project_id,
      v_candidate.entry_id, v_candidate.document_id, v_token;
    return;
  end loop;
end;
$$;

/**
 * Ends a run under its lease: done (with its findings), not applicable (no tag pattern, say),
 * requeued (more parts to run), failed or past the monthly cap. Counts are numbers only.
 */
create function public.finish_arrival_analysis(p_analysis_id uuid, p_token uuid,
  p_outcome text, p_error_code text default null, p_counts jsonb default '{}',
  p_findings jsonb default '[]')
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_analysis public.arrival_analysis;
  v_finding jsonb;
  v_ordinal integer;
begin
  v_analysis := public.arrival_lease_held(p_analysis_id, p_token);
  if p_outcome not in ('done', 'not_applicable', 'requeued', 'failed', 'waiting_cap') then
    raise exception 'a run ends done, not applicable, requeued, failed or waiting'
      using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_typeof(coalesce(p_counts, '{}')) <> 'object' or exists (
    select 1 from jsonb_each(coalesce(p_counts, '{}')) c
    where c.key !~ '^[A-Za-z]{1,40}$' or jsonb_typeof(c.value) <> 'number') then
    raise exception 'counts are numbers' using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_typeof(coalesce(p_findings, '[]')) <> 'array'
     or jsonb_array_length(coalesce(p_findings, '[]')) > 500
     or (p_outcome <> 'done' and jsonb_array_length(coalesce(p_findings, '[]')) > 0) then
    raise exception 'findings end a run done' using errcode = 'invalid_parameter_value';
  end if;
  select coalesce(max(f.ordinal) + 1, 0) into v_ordinal
  from public.arrival_finding f where f.analysis_id = p_analysis_id;
  for v_finding in select * from jsonb_array_elements(coalesce(p_findings, '[]')) loop
    insert into public.arrival_finding (project_id, analysis_id, entry_id, document_id, kind,
      ordinal, detail, sources)
    values (v_analysis.project_id, v_analysis.id, v_analysis.entry_id, v_analysis.document_id,
      v_finding ->> 'kind', v_ordinal, v_finding -> 'detail', v_finding -> 'sources');
    v_ordinal := v_ordinal + 1;
  end loop;
  insert into public.arrival_attempt (project_id, analysis_id, entry_id, outcome, error_code,
    counts)
  values (v_analysis.project_id, v_analysis.id, v_analysis.entry_id, p_outcome,
    case when p_outcome in ('failed', 'waiting_cap') then p_error_code end,
    coalesce(p_counts, '{}'));
end;
$$;

-- 7. Writers on the tables our screens read -------------------------------------------------------

/** An item of a note's inventory proposed by the model on arrival (R19), under the run's lease. */
create function public.record_arrival_note_item(p_analysis_id uuid, p_token uuid,
  p_quantity text, p_value text, p_unit text, p_inputs text[], p_fragment_id uuid,
  p_passage text, p_anchor jsonb, p_model text, p_prompt_version text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_analysis public.arrival_analysis;
  v_id uuid;
begin
  v_analysis := public.arrival_lease_held(p_analysis_id, p_token);
  if v_analysis.kind <> 'note_inventory' then
    raise exception 'not an inventory run' using errcode = 'AR286';
  end if;
  if exists (select 1 from unnest(coalesce(p_inputs, '{}')) n
             where char_length(btrim(n)) not between 1 and 100) then
    raise exception 'an input is named in 1 to 100 characters' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('axr.note:' || v_analysis.document_id::text, 0));
  insert into public.note_item (project_id, document_id, status, quantity, value, unit, inputs,
    fragment_id, passage, anchor, origin, model, prompt_version, author_id, arrival_analysis_id)
  values (v_analysis.project_id, v_analysis.document_id, 'proposed', btrim(p_quantity), p_value,
    nullif(btrim(p_unit), ''), coalesce(p_inputs, '{}'), p_fragment_id, p_passage, p_anchor,
    'llm', p_model, p_prompt_version, null, v_analysis.id)
  returning id into v_id;
  return v_id;
end;
$$;

/** The passages of a note the model answered on during a run on arrival (audit lot 4). */
create function public.record_arrival_note_examined(p_analysis_id uuid, p_token uuid,
  p_fragment_ids uuid[])
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_analysis public.arrival_analysis;
  v_new uuid[];
  v_examination uuid;
begin
  v_analysis := public.arrival_lease_held(p_analysis_id, p_token);
  if v_analysis.kind <> 'note_inventory' then
    raise exception 'not an inventory run' using errcode = 'AR286';
  end if;
  perform pg_advisory_xact_lock(726191, hashtext(v_analysis.document_id::text));
  select coalesce(array_agg(f.id order by f.id), '{}') into v_new
  from public.fragment f
  where f.document_id = v_analysis.document_id and f.id = any (coalesce(p_fragment_ids, '{}'))
    and not exists (
      select 1 from public.note_fragment_examined x
      where x.document_id = v_analysis.document_id and x.fragment_id = f.id);
  if cardinality(v_new) = 0 then
    return 0;
  end if;
  insert into public.note_examination (project_id, document_id, passages, content_digest,
    author_id, arrival_analysis_id)
  values (v_analysis.project_id, v_analysis.document_id, cardinality(v_new),
    encode(sha256(convert_to(array_to_string(v_new, ','), 'UTF8')), 'hex'), null, v_analysis.id)
  returning id into v_examination;
  insert into public.note_fragment_examined (document_id, fragment_id, project_id,
    examination_id, author_id, arrival_analysis_id)
  select v_analysis.document_id, f, v_analysis.project_id, v_examination, null, v_analysis.id
  from unnest(v_new) f;
  return cardinality(v_new);
end;
$$;

-- The reading of R21, split from its caller's checks so that a person and a run on arrival record
-- it the same way. Not exposed.
create function public.insert_tag_reading(p_project_id uuid, p_document_id uuid,
  p_pattern_id uuid, p_mode text, p_engine text, p_pages jsonb, p_occurrences jsonb,
  p_author_id uuid, p_arrival_analysis_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
  v_id uuid;
begin
  if p_pattern_id is distinct from (select p.id from public.tag_pattern p
      where p.project_id = p_project_id order by p.seq desc limit 1) then
    raise exception 'pattern % is not the project''s current one', p_pattern_id
      using errcode = 'AR003';
  end if;
  if jsonb_typeof(p_pages) is distinct from 'array' or jsonb_typeof(p_occurrences) is distinct from 'array'
     or jsonb_array_length(p_occurrences) > 20000 then
    raise exception 'pages and occurrences are arrays' using errcode = 'AR080';
  end if;
  v_count := jsonb_array_length(p_pages);
  -- Every page once, in order, with a known source and a reason for an unreadable one only.
  if v_count = 0 or exists (
    select 1 from jsonb_array_elements(p_pages) with ordinality x(p, n)
    where jsonb_typeof(x.p) is distinct from 'object'
      or x.p -> 'page' is distinct from to_jsonb(x.n)
      or coalesce(x.p ->> 'source', '') not in ('text_layer', 'ocr', 'unreadable')
      or (x.p ->> 'source' = 'unreadable')
        is distinct from (coalesce(x.p ->> 'reason', '') in ('no_text', 'ocr_failed', 'ocr_limit',
        'text_failed'))
      or (x.p ->> 'source' <> 'unreadable' and x.p ? 'reason' and x.p -> 'reason' <> 'null')
      or (p_mode = 'ocr' and x.p ->> 'source' = 'text_layer')
  ) then
    raise exception 'every page is listed once with its source' using errcode = 'AR080';
  end if;
  -- Every occurrence on a page read by its own source, with a finite rectangle.
  if exists (
    select 1 from jsonb_array_elements(p_occurrences) o
    left join jsonb_array_elements(p_pages) with ordinality x(p, n)
      on jsonb_typeof(o -> 'page') = 'number' and x.n = (o ->> 'page')::numeric
    where jsonb_typeof(o) is distinct from 'object'
      or x.p is null
      or x.p ->> 'source' is distinct from o ->> 'source'
      or jsonb_typeof(o -> 'rect') is distinct from 'array'
      or jsonb_array_length(o -> 'rect') <> 4
      or exists (select 1 from jsonb_array_elements(o -> 'rect') r
                 where jsonb_typeof(r) <> 'number' or abs((r #>> '{}')::numeric) > 1e6)
      or (o ->> 'source' = 'ocr') is distinct from (jsonb_typeof(o -> 'confidence') = 'number')
  ) then
    raise exception 'an occurrence is not on a page read by its source' using errcode = 'AR080';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_occurrences) o, public.tag_pattern t
    where t.id = p_pattern_id
      and not exists (
        select 1 from unnest(t.prefixes) f
        where (o ->> 'tag') ~ ('^' || f
          || case when t.separators[1] = '' then '' else '[' || t.separators[1] || ']' end
          || format('[0-9]{%s,%s}[A-Z]{0,%s}$', t.digits_min, t.digits_max, t.suffix_letters))
      )
  ) then
    raise exception 'an occurrence is not a tag written as the pattern writes it'
      using errcode = 'AR080';
  end if;
  insert into public.tag_reading (project_id, document_id, pattern_id, mode, engine, page_count,
    pages, occurrence_count, author_id, arrival_analysis_id)
  values (p_project_id, p_document_id, p_pattern_id, p_mode, p_engine, v_count,
    (select jsonb_agg(jsonb_build_object('page', (x.p ->> 'page')::integer,
       'source', x.p ->> 'source', 'reason', x.p ->> 'reason') order by x.n)
     from jsonb_array_elements(p_pages) with ordinality x(p, n)),
    jsonb_array_length(p_occurrences), p_author_id, p_arrival_analysis_id)
  returning id into v_id;
  insert into public.tag_occurrence (project_id, reading_id, document_id, page, tag, found, rect,
    source, confidence)
  select p_project_id, v_id, p_document_id, (o ->> 'page')::integer, o ->> 'tag', o ->> 'found',
    array(select (r #>> '{}')::double precision from jsonb_array_elements(o -> 'rect') r),
    o ->> 'source', (o ->> 'confidence')::real
  from jsonb_array_elements(p_occurrences) o;
  return v_id;
end;
$$;

create or replace function public.record_tag_reading(
  p_document_id uuid,
  p_pattern_id uuid,
  p_mode text,
  p_engine text,
  p_pages jsonb,
  p_occurrences jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('document', p_document_id);
  select d.project_id into v_project
  from public.document d join public.register_entry e on e.id = d.register_entry_id
  where d.id = p_document_id and d.type = 'execution_document' and e.kind = 'drawing';
  if v_project is null then
    raise exception 'document % is not a drawing of the register', p_document_id
      using errcode = 'AR080';
  end if;
  if auth.uid() is null
     or coalesce(public.access_level(v_project), 'none') not in ('full', 'limited') then
    raise exception 'only a person of the internal party reads tags'
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_role(v_project, array['producer', 'checker']::public.project_role[]);
  return public.insert_tag_reading(v_project, p_document_id, p_pattern_id, p_mode, p_engine,
    p_pages, p_occurrences, auth.uid(), null);
end;
$$;

/** The tags of a drawing read on arrival (R21), with the project's current pattern. */
create function public.record_arrival_tag_reading(p_analysis_id uuid, p_token uuid,
  p_pattern_id uuid, p_mode text, p_engine text, p_pages jsonb, p_occurrences jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_analysis public.arrival_analysis;
begin
  v_analysis := public.arrival_lease_held(p_analysis_id, p_token);
  if v_analysis.kind <> 'tags' then
    raise exception 'not a tag run' using errcode = 'AR286';
  end if;
  return public.insert_tag_reading(v_analysis.project_id, v_analysis.document_id, p_pattern_id,
    p_mode, p_engine, p_pages, p_occurrences, null, v_analysis.id);
end;
$$;

-- R22's record, split from its caller's checks as R21's. Not exposed.
create function public.insert_datasheet_comparison(p_document_id uuid,
  p_outcome public.datasheet_outcome, p_requirement_count integer, p_removed integer,
  p_model text, p_prompt_version text, p_rows jsonb, p_author_id uuid,
  p_arrival_analysis_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_document public.document;
  v_entry public.register_entry;
  v_id uuid;
  v_rows integer := coalesce(jsonb_array_length(p_rows), 0);
begin
  select d.* into v_document from public.document d where d.id = p_document_id;
  select e.* into v_entry from public.register_entry e where e.id = v_document.register_entry_id;
  if v_entry.id is null or v_entry.kind <> 'datasheet' then
    raise exception 'only a datasheet of the register is compared'
      using errcode = 'invalid_parameter_value';
  end if;
  -- The prompt version is the feature version the result is labelled and audited under.
  if not exists (
    select 1 from public.validation_subject s
    where s.kind = 'feature' and s.key = 'datasheet_comparison' and s.enabled
      and s.version = public.prompt_number(p_prompt_version)
  ) then
    raise exception 'unknown prompt version %', p_prompt_version
      using errcode = 'invalid_parameter_value';
  end if;
  if p_outcome is null or (p_outcome = 'compared') <> (v_rows > 0) then
    raise exception 'a comparison has rows exactly when its outcome is compared'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.lock_project_access(v_document.project_id);
  insert into public.datasheet_comparison (project_id, document_id, entry_id, work_package_id,
    outcome, requirement_count, removed, model, prompt_version, author_id, arrival_analysis_id)
  values (v_document.project_id, p_document_id, v_entry.id, v_entry.work_package_id, p_outcome,
    p_requirement_count, p_removed, p_model, p_prompt_version, p_author_id,
    p_arrival_analysis_id)
  returning id into v_id;
  insert into public.datasheet_row (project_id, comparison_id, ordinal, kind, fragment_id, passage,
    value, unit, requirement_id, requirement_version_id, requirement_passage, flag)
  select v_document.project_id, v_id, x.ordinal, x.kind, x.fragment_id, x.passage, x.value, x.unit,
    (select v.requirement_id from public.requirement_version v
     where v.id = x.requirement_version_id),
    x.requirement_version_id, x.requirement_passage, x.flag
  from rows from (jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as (
    kind public.datasheet_row_kind, fragment_id uuid, passage text, value text, unit text,
    requirement_version_id uuid, requirement_passage text, flag public.datasheet_flag
  )) with ordinality as x (kind, fragment_id, passage, value, unit, requirement_version_id,
    requirement_passage, flag, ordinal);
  return v_id;
end;
$$;

create or replace function public.record_datasheet_comparison(
  p_document_id uuid,
  p_outcome public.datasheet_outcome,
  p_requirement_count integer,
  p_removed integer,
  p_model text,
  p_prompt_version text,
  p_rows jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_document public.document;
  v_entry public.register_entry;
begin
  perform public.require_aal2();
  perform public.require_scope_of('document', p_document_id);
  select d.* into v_document from public.document d where d.id = p_document_id;
  select e.* into v_entry from public.register_entry e where e.id = v_document.register_entry_id;
  if v_entry.id is null or v_entry.kind <> 'datasheet' then
    raise exception 'only a datasheet of the register is compared'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.require_scope_of('register_entry', v_entry.id);
  if public.access_level(v_document.project_id) = 'external' then
    raise exception 'an external party compares no datasheet'
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_role(v_document.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  return public.insert_datasheet_comparison(p_document_id, p_outcome, p_requirement_count,
    p_removed, p_model, p_prompt_version, p_rows, auth.uid(), null);
end;
$$;

/**
 * Whether the design office that deposited the run's file reads a document, by the rule
 * `can_read_document` applies to an external party (step 57): a shareable piece linked to one of
 * its packages, or shared with its party. The analyses of its deposit rest only on what it reads
 * (maintainer, 2026-12-16). Internal; the service role reaches it through the run's lease.
 */
create function public.arrival_depositor_reads(p_analysis_id uuid, p_document_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select public.shareable_kind(d.type, d.piece_kind) and (
      (public.default_external_kind(d.type, d.piece_kind) and exists (
        select 1 from public.document_work_package l
        where l.document_id = d.id
          and l.work_package_id = any (public.member_packages(a.project_id, a.depositor_id)))
        and exists (select 1 from public.party_member m
          where m.project_id = a.project_id and m.user_id = a.depositor_id
            and m.revoked_at is null))
      or coalesce((
        select s.action = 'share' from public.document_share s
        where s.document_id = d.id and s.party_id = (
          select m.party_id from public.party_member m
          where m.project_id = a.project_id and m.user_id = a.depositor_id
            and m.revoked_at is null limit 1)
        order by s.seq desc limit 1), false))
    from public.arrival_analysis a
    join public.document d on d.id = p_document_id and d.project_id = a.project_id
    where a.id = p_analysis_id), false);
$$;

/** Of `p_document_ids`, those the run's depositor reads, under the run's lease. */
create function public.arrival_readable_documents(p_analysis_id uuid, p_token uuid,
  p_document_ids uuid[])
returns setof uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.arrival_lease_held(p_analysis_id, p_token);
  return query select x from unnest(coalesce(p_document_ids, '{}')) x
    where public.arrival_depositor_reads(p_analysis_id, x);
end;
$$;

/** A datasheet compared on arrival with the requirements we validated (R22). */
create function public.record_arrival_datasheet_comparison(p_analysis_id uuid, p_token uuid,
  p_outcome public.datasheet_outcome, p_requirement_count integer, p_removed integer,
  p_model text, p_prompt_version text, p_rows jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_analysis public.arrival_analysis;
begin
  v_analysis := public.arrival_lease_held(p_analysis_id, p_token);
  if v_analysis.kind <> 'datasheet_comparison' then
    raise exception 'not a datasheet run' using errcode = 'AR286';
  end if;
  -- Only requirements whose cited piece the design office reads (maintainer, 2026-12-16).
  if jsonb_typeof(coalesce(p_rows, '[]')) = 'array' and exists (
    select 1 from jsonb_array_elements(coalesce(p_rows, '[]')) r
    left join public.requirement_version v
      on v.id = (r.value ->> 'requirement_version_id')::uuid
    left join public.fragment f on f.id = v.fragment_id
    where r.value ->> 'requirement_version_id' is not null
      and (f.id is null or not public.arrival_depositor_reads(p_analysis_id, f.document_id))) then
    raise exception 'a requirement whose piece the design office does not read'
      using errcode = 'AR288';
  end if;
  return public.insert_datasheet_comparison(v_analysis.document_id, p_outcome,
    p_requirement_count, p_removed, p_model, p_prompt_version, p_rows, null, v_analysis.id);
end;
$$;

-- 8. "Run again", for us --------------------------------------------------------------------------

create function public.request_arrival_analysis(p_analysis_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_analysis public.arrival_analysis;
  v_id uuid;
begin
  perform public.require_aal2();
  if public.is_api_session() then
    raise exception 'asked on the screen' using errcode = 'insufficient_privilege';
  end if;
  select * into v_analysis from public.arrival_analysis a where a.id = p_analysis_id;
  if v_analysis.id is null
     or coalesce(public.access_level(v_analysis.project_id), 'none') not in ('full', 'limited')
     or not public.can_read_entry(v_analysis.entry_id) then
    raise exception 'not a run this account may ask again' using errcode = 'AR287';
  end if;
  perform public.require_role(v_analysis.project_id,
    array['producer', 'checker', 'change_manager']::public.project_role[]);
  perform pg_advisory_xact_lock(hashtextextended('axr.arrival:' || p_analysis_id::text, 0));
  -- Only a run that ended failed or past the cap: one running or done stays as it is.
  if coalesce((select t.outcome from public.arrival_attempt t where t.analysis_id = p_analysis_id
      order by t.seq desc limit 1), '') not in ('failed', 'waiting_cap') then
    raise exception 'not a run this account may ask again' using errcode = 'AR287';
  end if;
  insert into public.arrival_attempt (project_id, analysis_id, entry_id, outcome, author_id)
  values (v_analysis.project_id, v_analysis.id, v_analysis.entry_id, 'requested', auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 9. What the design office reads -----------------------------------------------------------------

/**
 * Every automatic analysis on the indices of the caller's own entries: its state, its counts,
 * every finding with the passages of its own document it rests on, and the model's proposals as
 * they came out. Never a row a person of the internal party wrote, nor a decision of ours, nor a
 * count of checks that found no gap.
 */
create function public.design_office_findings(p_project_id uuid)
returns table (analysis_id uuid, entry_id uuid, index_label text, kind text, state text,
  counts jsonb, findings jsonb, items jsonb, occurrences integer, differences jsonb,
  at timestamptz)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select a.id, a.entry_id, f.index_label, a.kind,
    case
      when l.outcome is null or l.outcome in ('started', 'requeued', 'requested') then 'running'
      when l.outcome in ('done', 'not_applicable') then l.outcome
      when l.outcome = 'waiting_cap' then 'waiting'
      when l.outcome = 'superseded' then 'superseded'
      else 'failed'
    end,
    -- Checks run and gaps found, only once a gap was found: never how many found none. The
    -- checks left unrun are always said, so a run never reads as complete when it was not.
    (case when l.outcome = 'done' and a.kind = 'note_tables'
        and coalesce((l.counts ->> 'gaps')::integer, 0) > 0 then jsonb_build_object(
        'checks', coalesce((l.counts ->> 'checks')::integer, 0),
        'gaps', coalesce((l.counts ->> 'gaps')::integer, 0))
      else '{}'::jsonb end)
    || (case when l.outcome = 'done' and coalesce((l.counts ->> 'notRun')::integer, 0) > 0
      then jsonb_build_object('notRun', (l.counts ->> 'notRun')::integer)
      else '{}'::jsonb end),
    coalesce((select jsonb_agg(jsonb_build_object('detail', x.detail, 'sources', x.sources)
        order by x.ordinal)
      from public.arrival_finding x where x.analysis_id = a.id), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('quantity', n.quantity, 'value', n.value,
        'unit', n.unit, 'passage', n.passage) order by n.seq)
      from public.note_item n
      where n.arrival_analysis_id = a.id and n.revises_id is null), '[]'::jsonb),
    (select r.occurrence_count from public.tag_reading r where r.arrival_analysis_id = a.id
     order by r.seq desc limit 1),
    -- A datasheet's gaps and values to compare against the requirements we validated, with the
    -- threshold and tolerance at stake (maintainer, 2026-12-16); never a row found within.
    coalesce((select jsonb_agg(jsonb_build_object('flag', x.flag, 'passage', x.passage,
        'value', x.value, 'unit', x.unit, 'requirement_passage', x.requirement_passage,
        'comparator', v.comparator, 'threshold', v.threshold, 'threshold_unit', v.unit,
        'tolerance', v.tolerance) order by x.ordinal)
      from public.datasheet_comparison c
      join public.datasheet_row x on x.comparison_id = c.id
      left join public.requirement_version v on v.id = x.requirement_version_id
      where c.id = (select z.id from public.datasheet_comparison z
          where z.arrival_analysis_id = a.id order by z.seq desc limit 1)
        and x.flag in ('gap', 'to_compare')
        -- Never a requirement resting on a piece the office does not read.
        and (x.requirement_version_id is null or exists (
          select 1 from public.fragment fr where fr.id = v.fragment_id
            and public.can_read_document(fr.document_id)))), '[]'::jsonb),
    coalesce(l.created_at, a.created_at)
  from public.arrival_analysis a
  join public.index_file f on f.id = a.file_id
  left join lateral (
    select t.outcome, t.counts, t.created_at from public.arrival_attempt t
    where t.analysis_id = a.id order by t.seq desc limit 1) l on true
  where a.project_id = p_project_id
    and public.access_level(p_project_id) = 'external'
    and a.entry_id in (select public.readable_entries())
    -- Only the document its latest deposit read: an earlier file's findings are not shown
    -- beside the corrected one's.
    and not public.arrival_superseded(a.entry_id, a.document_id)
  order by a.created_at, a.kind, a.id;
$$;

-- 10. A design office reads of its notes the items as they were proposed, never our decisions ------
-- (maintainer, 2026-12-16: "never a value, a decision or a comment of the internal party"). An
-- external caller reads each model item's first row, shown as proposed, never a later row nor a
-- line a person of ours added or carried over; the outcome of a check (step 57) only while the
-- value checked is still the one proposed and its result stands (not to revalidate), so that a
-- result never sits beside a value it was not computed on nor reads as current once stale. Our
-- own accounts read as before. `note_list` counts for it only what `note_items` shows it.

create or replace function public.note_items(p_document_id uuid)
returns table (item_id uuid, row_id uuid, seq bigint, status public.requirement_status,
  quantity text, value text, unit text, inputs text[], fragment_id uuid, passage text,
  anchor jsonb, origin text, model text, state text, outcome public.note_item_outcome_kind,
  reason text, decided_by uuid, check_id uuid, rule public.check_rule, object_label text,
  result_state text, assurance public.assurance_level, indicative boolean, input_name text,
  carried_from_index text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_external boolean;
begin
  perform public.require_aal2();
  if not public.can_read_note(p_document_id) then
    raise exception 'note % not found', p_document_id using errcode = 'insufficient_privilege';
  end if;
  v_external := public.access_level(
    (select d.project_id from public.document d where d.id = p_document_id)) = 'external';
  return query
  select n.item_id, n.id, n.seq,
    case when v_external then 'proposed'::public.requirement_status else n.status end,
    n.quantity, n.value, n.unit, n.inputs, n.fragment_id, n.passage, n.anchor, n.origin,
    n.model,
    case when not v_external then s.state when k.shown then 'checked' else 'proposed' end,
    case when v_external and not k.shown then null else o.kind end,
    case when v_external then null else o.reason end,
    case
      when v_external then null
      when o.id is not null then o.author_id
      when n.status <> 'proposed' then n.author_id
    end,
    case when k.shown then c.id end, case when k.shown then c.rule end,
    case when k.shown then c.object_label end,
    case when k.shown then public.displayed_result_state(r.check_id, r.state::text, r.rule,
      r.rule_version, r.requirement_version_id) end,
    case when k.shown and public.displayed_result_state(r.check_id, r.state::text, r.rule,
        r.rule_version, r.requirement_version_id) <> 'not_shown_fire_safety'
      then r.assurance end,
    case when k.shown then r.rule_version is not null
      and public.subject_status('rule', r.rule::text, r.rule_version) <> 'validated' end,
    case when k.shown then o.input_name end,
    case when v_external then null else (
      select a.index_label from public.note_item_carry y
      join public.document a on a.id = y.earlier_document_id
      where y.item_id = n.item_id and y.row_id = n.id) end
  from public.note_item_states(p_document_id) s
  join public.note_item latest on latest.id = s.row_id
  join public.note_item n on n.id = case when v_external then (select f.id from public.note_item f
    where f.item_id = s.item_id and f.revises_id is null) else s.row_id end
  left join public.note_item_outcome o on o.id = s.outcome_id
  left join public.rule_check c on c.id = s.check_id
  left join public.check_result r on r.id = s.result_id
  cross join lateral (select not v_external or (o.kind = 'check' and s.state = 'checked'
    and latest.value is not distinct from n.value
    and latest.unit is not distinct from n.unit) as shown) k
  where not v_external or n.origin = 'llm'
  order by n.seq;
end;
$$;

create or replace function public.note_list(p_project_id uuid)
returns table (document_id uuid, entry_id uuid, code text, title text, index_label text,
  file_name text, imported_at timestamptz, producer text, checked integer, reviewed integer,
  not_applicable integer, pending integer, rejected integer, items integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if public.access_level(p_project_id) = 'external' then
    -- What the office's own note_items shows it: no decision of ours, counted or not.
    return query
    select d.id, e.id, e.code, e.title, d.index_label, d.file_name, d.imported_at,
      (select y.name from public.register_entry_party a join public.party y on y.id = a.party_id
       where a.entry_id = e.id order by a.seq desc limit 1),
      coalesce(c.checked, 0), 0, 0, coalesce(c.pending, 0), 0, coalesce(c.items, 0)
    from public.document d
    join public.register_entry e on e.id = d.register_entry_id and e.kind = 'calculation_note'
    left join lateral (
      select count(*) filter (where x.state = 'checked')::integer as checked,
        count(*) filter (where x.state = 'proposed')::integer as pending,
        count(*)::integer as items
      from public.note_items(d.id) x
    ) c on true
    where d.project_id = p_project_id and d.type = 'execution_document'
      and public.can_read_note(d.id)
    order by e.code, d.imported_at;
    return;
  end if;
  return query
  select d.id, e.id, e.code, e.title, d.index_label, d.file_name, d.imported_at,
    (select y.name from public.register_entry_party a join public.party y on y.id = a.party_id
     where a.entry_id = e.id order by a.seq desc limit 1),
    coalesce(c.checked, 0), coalesce(c.reviewed, 0), coalesce(c.not_applicable, 0),
    coalesce(c.pending, 0), coalesce(c.rejected, 0), coalesce(c.items, 0)
  from public.document d
  join public.register_entry e on e.id = d.register_entry_id and e.kind = 'calculation_note'
  left join lateral (
    select count(*) filter (where s.state = 'checked')::integer as checked,
      count(*) filter (where s.state = 'reviewed')::integer as reviewed,
      count(*) filter (where s.state = 'not_applicable')::integer as not_applicable,
      count(*) filter (where public.is_note_pending(s.state))::integer as pending,
      count(*) filter (where s.state = 'rejected')::integer as rejected,
      count(*)::integer as items
    from public.note_item_states(d.id) s
  ) c on true
  where d.project_id = p_project_id and d.type = 'execution_document'
    and public.can_read_note(d.id)
  order by e.code, d.imported_at;
end;
$$;

-- 11. Feedback and sampled audit (continuous improvement) -----------------------------------------

insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'arrival_note_tables', 1, false, true);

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
    E'    when \'arrival_finding\' then\n'
    || E'      select f.project_id, \'arrival_note_tables\', 1\n'
    || E'      into v_project, v_key, v_version\n'
    || E'      from public.arrival_finding f where f.id = p_subject_id;\n'
    || v_old);
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if position(E'    when \'fragment\' then' in v_def) = 0 then
    raise exception 'require_scope_of: expected its fragment branch';
  end if;
  execute replace(v_def, E'    when \'fragment\' then',
    E'    when \'arrival_finding\' then\n'
    || E'      select f.project_id, public.account_full_access(f.project_id, auth.uid())\n'
    || E'      into v_project, v_ok\n'
    || E'      from public.arrival_finding f where f.id = p_subject_id;\n'
    || E'    when \'fragment\' then');
  v_def := pg_get_functiondef(
    'public.audit_population(uuid, timestamp with time zone, timestamp with time zone)'::regprocedure);
  if (length(v_def) - length(replace(v_def, 'p_period_end;', ''))) <> length('p_period_end;') then
    raise exception 'audit_population: expected one end of its query';
  end if;
  execute replace(v_def, 'p_period_end;',
    E'p_period_end\n'
    || E'  union all\n'
    || E'  -- R143: a possible gap the engine found on a design office''s note on arrival.\n'
    || E'  select \'arrival_finding\'::public.result_kind, f.id, s.kind, s.key, s.version,\n'
    || E'    \'finding\'::public.audit_stratum\n'
    || E'  from public.arrival_finding f\n'
    || E'  join public.validation_subject s on s.kind = \'feature\' and s.key = \'arrival_note_tables\'\n'
    || E'    and s.version = 1 and s.enabled\n'
    || E'  where f.project_id = p_project_id\n'
    || E'    and f.created_at >= p_period_start and f.created_at < p_period_end;');
end;
$$;

-- 12. Grants --------------------------------------------------------------------------------------

revoke execute on function public.arrival_finding_guard, public.arrival_model_on,
  public.set_arrival_model_analyses, public.arrival_lease_held, public.queue_arrival_analyses,
  public.claim_arrival_analysis, public.finish_arrival_analysis,
  public.record_arrival_note_item, public.record_arrival_note_examined,
  public.insert_tag_reading, public.record_arrival_tag_reading,
  public.insert_datasheet_comparison, public.record_arrival_datasheet_comparison,
  public.request_arrival_analysis, public.design_office_findings,
  public.arrival_depositor_reads, public.arrival_readable_documents, public.arrival_superseded
  from public, anon, authenticated, service_role;
grant execute on function public.claim_arrival_analysis, public.finish_arrival_analysis,
  public.arrival_readable_documents,
  public.record_arrival_note_item, public.record_arrival_note_examined,
  public.record_arrival_tag_reading, public.record_arrival_datasheet_comparison,
  public.arrival_model_on to service_role;
grant execute on function public.set_arrival_model_analyses, public.request_arrival_analysis,
  public.design_office_findings to authenticated;
