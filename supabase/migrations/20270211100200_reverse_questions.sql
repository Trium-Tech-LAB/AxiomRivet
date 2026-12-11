-- R116 (docs/ROADMAP.md, "Reverse questions and the code-mode API", 1.11): questions written per
-- passage at indexing. The deployment's model writes, for each fragment, at most 5 short questions
-- that the fragment answers, in the document's language. The three searches match a query against
-- the fragment's text and against its latest questions, and merge both lists by reciprocal rank
-- fusion; a fragment found through a question is returned as the fragment. A question is never
-- cited, never shown as a source, never sent to the answer model (invariant 2 unchanged).
--
-- Who writes: the server's own key only (`claim_reverse_question_call`, `record_reverse_questions`),
-- run after an import or by a deployment administrator's request, in the background; the database
-- decides which fragments a call may send (never a fragment of phase `reference`, the texts of
-- standards) and refuses everything while the deployment's switch `reverse_questions` is off.
-- Who reads: whoever reads the fragment (the fragment's read rule, applied on sets; the searches
-- also join the fragment under its own row-level security), so a design office never matches a
-- question of a fragment it cannot read. A remark's or a reply's fragment gets no question.
--
-- A call is leased for 10 minutes, under a lock per document taken before any time is read. A call
-- that ended without questions for a fragment, or that expired, counts as one failure of that
-- fragment (a passage the model answered with an empty list is done, not failed); a fragment that failed is sent alone next time, and one that failed twice is left out
-- and counted. The questions are keyed by fragment, prompt version, language and ordinal: nothing
-- is written twice.
--
-- Error codes: AR242 the switch is off; AR243 the call has ended already; AR244 the call expired,
-- or a later call holds one of its fragments.

-- 1. Calls --------------------------------------------------------------------------------------------

/** Whether one search arm is switched on (R115's switches); for the database's own guards. */
create function public.search_arm_on(p_arm public.search_arm) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select s.enabled from public.search_arm_setting s
    where s.arm = p_arm order by s.seq desc limit 1
  ), false);
$$;
revoke execute on function public.search_arm_on from public, anon, authenticated, service_role;

create table public.reverse_question_call (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null references public.document (id) on delete cascade,
  prompt_version integer not null check (prompt_version between 1 and 1000),
  -- The document's language when the call was claimed: a later correction (R16) starts a new set.
  language public.document_language not null,
  model text not null check (char_length(btrim(model)) between 1 and 200),
  -- The digest of the ordered ids of the fragments sent, for the audit chain (audit_row reads it):
  -- the chain names what went to the provider, one row per call.
  snapshot_digest text not null check (snapshot_digest ~ '^[0-9a-f]{64}$'),
  claimed_at timestamptz not null default clock_timestamp()
);
create index reverse_question_call_document_idx on public.reverse_question_call (document_id, seq);

create table public.reverse_question_call_fragment (
  call_id uuid not null references public.reverse_question_call (id) on delete cascade,
  call_seq bigint not null,
  fragment_id uuid not null references public.fragment (id) on delete cascade,
  primary key (call_id, fragment_id)
);
create index reverse_question_call_fragment_idx
  on public.reverse_question_call_fragment (fragment_id, call_seq desc);

create type public.reverse_question_outcome as enum ('written', 'failed', 'refused');

create table public.reverse_question_call_end (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  call_id uuid not null unique references public.reverse_question_call (id) on delete cascade,
  project_id uuid not null references public.project (id) on delete cascade,
  outcome public.reverse_question_outcome not null,
  questions integer not null default 0 check (questions >= 0),
  dropped integer not null default 0 check (dropped >= 0),
  -- The digest of the questions written, in order, for the audit chain (audit_row reads it).
  content_digest text check (content_digest ~ '^[0-9a-f]{64}$'),
  ended_at timestamptz not null default clock_timestamp(),
  check ((outcome = 'written') = (content_digest is not null))
);

-- 2. Questions ------------------------------------------------------------------------------------

-- One row per question. Not in the audit chain one by one (each audit row takes the chain's lock);
-- the call, its fragments and its end are, the end with the digest of what was written.
create table public.reverse_question (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  call_id uuid not null references public.reverse_question_call (id) on delete cascade,
  project_id uuid not null references public.project (id) on delete cascade,
  -- The fragment's document, so that the read policy decides on sets, not row by row.
  document_id uuid not null references public.document (id) on delete cascade,
  fragment_id uuid not null references public.fragment (id) on delete cascade,
  prompt_version integer not null check (prompt_version between 1 and 1000),
  language public.document_language not null,
  ordinal smallint not null check (ordinal between 1 and 5),
  question text not null check (char_length(question) between 1 and 200
    and question = btrim(question) and question !~ '[\x01-\x1f\x7f]'),
  search_text tsvector generated always as (case language
    when 'english' then to_tsvector('english'::regconfig, question)
    else to_tsvector('french'::regconfig, question) end) stored,
  unique (fragment_id, prompt_version, language, ordinal)
);
create index reverse_question_project_idx on public.reverse_question (project_id);

-- A passage the model answered with an empty list (a heading alone, a page number): done for that
-- version and language, and not a failure. A passage whose questions were all dropped has no row.
create table public.reverse_question_none (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  call_id uuid not null references public.reverse_question_call (id) on delete cascade,
  project_id uuid not null references public.project (id) on delete cascade,
  -- The fragment's document, so that the read policy decides on sets, not row by row.
  document_id uuid not null references public.document (id) on delete cascade,
  fragment_id uuid not null references public.fragment (id) on delete cascade,
  prompt_version integer not null check (prompt_version between 1 and 1000),
  language public.document_language not null,
  unique (fragment_id, prompt_version, language)
);

/** The fragment of a call belongs to the call's document and is never the text of a standard. */
create function public.reverse_question_fragment_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.reverse_question_call c
    join public.fragment f on f.id = new.fragment_id
    where c.id = new.call_id and c.seq = new.call_seq and f.document_id = c.document_id
      and f.project_id = c.project_id and f.phase <> 'reference'
      and f.comment_id is null and f.reply_id is null
  ) then
    raise exception 'a fragment of the call''s document, never the text of a standard'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke execute on function public.reverse_question_fragment_guard
  from public, anon, authenticated, service_role;
create trigger reverse_question_call_fragment_guard before insert
on public.reverse_question_call_fragment
for each row execute function public.reverse_question_fragment_guard();

/** A question belongs to a fragment its call holds, in the call's version and language. */
create function public.reverse_question_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.reverse_question_call c
    join public.reverse_question_call_fragment cf on cf.call_id = c.id
    where c.id = new.call_id and cf.fragment_id = new.fragment_id
      and c.project_id = new.project_id and c.document_id = new.document_id
      and c.prompt_version = new.prompt_version
      and c.language = new.language
  ) then
    raise exception 'a question of a fragment its call holds' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke execute on function public.reverse_question_guard
  from public, anon, authenticated, service_role;
create trigger reverse_question_guard before insert on public.reverse_question
for each row execute function public.reverse_question_guard();
create trigger reverse_question_none_guard before insert on public.reverse_question_none
for each row execute function public.reverse_question_guard();

do $$
declare
  v_table text;
begin
  foreach v_table in array array['reverse_question_call', 'reverse_question_call_fragment',
    'reverse_question_call_end', 'reverse_question', 'reverse_question_none']
  loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$I '
      'for each row execute function public.refuse_update()', v_table);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$I '
      'for each row execute function public.audit_refuse_delete()', v_table);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$I '
      'for each statement execute function public.refuse_truncate()', v_table);
    if v_table not in ('reverse_question', 'reverse_question_none',
      'reverse_question_call_fragment') then
      execute format('create trigger audit after insert on public.%I '
        'for each row execute function public.audit_row()', v_table);
    end if;
    execute format('alter table public.%I enable row level security', v_table);
    execute format('create policy second_factor on public.%I as restrictive for all '
      'to authenticated using ((select public.require_aal2())) '
      'with check ((select public.require_aal2()))', v_table);
    execute format('revoke all on public.%I from anon, authenticated, service_role', v_table);
  end loop;
end;
$$;

-- The fragment's own read rule, on sets: a fragment is read by a full member of its project
-- (owner included) or through a readable document (fragment_member_select, fragment_select). Its
-- restrictive rules do not apply to a fragment that has questions: never of phase `reference`,
-- never a remark's or a reply's (the guards). Row by row through the fragment, the policy cost
-- 2.4 s over 125 000 questions; tests/db/reverse-questions.test.ts compares both for each account.
create policy reverse_question_select on public.reverse_question for select to authenticated
  using (project_id in (select public.full_projects())
    or document_id in (select public.readable_documents()));
-- The searches read the words only: the text a model wrote is never handed to a caller.
grant select (id, call_id, project_id, document_id, fragment_id, prompt_version, language, ordinal,
  search_text) on public.reverse_question to authenticated;
-- The calls, their fragments and their ends: a deployment administrator's counts only.
create policy reverse_question_call_select on public.reverse_question_call for select
  to authenticated using ((select public.is_deployment_admin()));
create policy reverse_question_call_fragment_select on public.reverse_question_call_fragment
  for select to authenticated using ((select public.is_deployment_admin()));
create policy reverse_question_call_end_select on public.reverse_question_call_end for select
  to authenticated using ((select public.is_deployment_admin()));
-- Read as the questions are: a search tells a passage done from one still to write.
create policy reverse_question_none_select on public.reverse_question_none for select
  to authenticated using (project_id in (select public.full_projects())
    or document_id in (select public.readable_documents()));
grant select (id, call_id, project_id, document_id, fragment_id, prompt_version, language)
  on public.reverse_question_none to authenticated;
grant select (id, project_id, document_id, prompt_version, language, claimed_at)
  on public.reverse_question_call to authenticated;
grant select on public.reverse_question_call_fragment to authenticated;
grant select (call_id, project_id, outcome, questions, dropped, ended_at)
  on public.reverse_question_call_end to authenticated;
grant select on public.reverse_question_call, public.reverse_question_call_fragment,
  public.reverse_question_call_end, public.reverse_question, public.reverse_question_none
  to service_role;
do $$
declare
  v_sequence text;
begin
  foreach v_sequence in array array['reverse_question_call_seq_seq',
    'reverse_question_call_end_seq_seq', 'reverse_question_seq_seq',
    'reverse_question_none_seq_seq']
  loop
    execute format('revoke all on sequence public.%I from anon, authenticated, service_role',
      v_sequence);
  end loop;
end;
$$;

-- 3. The state of a fragment, claim and record ----------------------------------------------------

/** The lease of a call, in the database's own time. */
create function public.reverse_question_lease() returns interval
language sql immutable set search_path = '' as $$ select interval '10 minutes' $$;

/**
 * How many calls of a version and language a fragment went through without a question: a call
 * that ended (written or failed) with none for it, or that expired without an end. A refused call
 * (switch off, cap reached) is not the fragment's failure.
 */
create function public.reverse_question_failures(
  p_fragment_id uuid, p_prompt_version integer, p_language public.document_language
) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer
  from public.reverse_question_call_fragment cf
  join public.reverse_question_call c on c.id = cf.call_id
  left join public.reverse_question_call_end e on e.call_id = c.id
  where cf.fragment_id = p_fragment_id and c.prompt_version = p_prompt_version
    and c.language = p_language
    and not exists (
      select 1 from public.reverse_question q
      where q.call_id = c.id and q.fragment_id = cf.fragment_id)
    and not exists (
      select 1 from public.reverse_question_none n
      where n.call_id = c.id and n.fragment_id = cf.fragment_id)
    and ((e.outcome is not null and e.outcome <> 'refused')
      or (e.call_id is null and c.claimed_at <= clock_timestamp() - public.reverse_question_lease()));
$$;

/**
 * Claims one call for a document: up to `p_max` (at most 10) of its fragments that hold no
 * question of this version and language, are in no open call, and failed fewer than twice; a
 * fragment that failed once is claimed alone. The server's own key only, the switch on.
 */
create function public.claim_reverse_question_call(
  p_document_id uuid, p_prompt_version integer, p_model text, p_max integer
) returns table (call_id uuid, fragment_id uuid, text text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_project uuid;
  v_language public.document_language;
  v_max integer := least(greatest(coalesce(p_max, 1), 1), 10);
  v_ids uuid[];
  v_call uuid;
  v_seq bigint;
begin
  if p_prompt_version is null or p_prompt_version not between 1 and 1000 then
    raise exception 'a prompt version from 1 to 1000' using errcode = 'invalid_parameter_value';
  end if;
  if p_model is null or char_length(btrim(p_model)) not between 1 and 200 then
    raise exception 'a model' using errcode = 'invalid_parameter_value';
  end if;
  -- One claim or record per document at a time, before any time is read.
  perform pg_advisory_xact_lock(726213, hashtext(p_document_id::text));
  if not public.search_arm_on('reverse_questions') then
    raise exception 'the questions per passage are off on this deployment' using errcode = 'AR242';
  end if;
  select d.project_id, d.language into v_project, v_language
  from public.document d where d.id = p_document_id;
  if v_project is null then
    raise exception 'no such document' using errcode = 'invalid_parameter_value';
  end if;
  with candidates as (
    select f.id, f.ordinal,
      public.reverse_question_failures(f.id, p_prompt_version, v_language) as failures
    from public.fragment f
    where f.document_id = p_document_id and f.phase <> 'reference'
      and f.comment_id is null and f.reply_id is null
      and not exists (
        select 1 from public.reverse_question q
        where q.fragment_id = f.id and q.prompt_version = p_prompt_version
          and q.language = v_language)
      and not exists (
        select 1 from public.reverse_question_none n
        where n.fragment_id = f.id and n.prompt_version = p_prompt_version
          and n.language = v_language)
      and not exists (
        select 1 from public.reverse_question_call_fragment cf
        join public.reverse_question_call c on c.id = cf.call_id
        where cf.fragment_id = f.id and c.prompt_version = p_prompt_version
          and c.language = v_language
          and c.claimed_at > clock_timestamp() - public.reverse_question_lease()
          and not exists (
            select 1 from public.reverse_question_call_end e where e.call_id = c.id))
  ),
  eligible as (
    select c.* from candidates c where c.failures < 2
  ),
  first as (
    select e.failures from eligible e order by e.failures, e.ordinal limit 1
  )
  select array_agg(x.id order by x.ordinal) into v_ids
  from (
    select e.id, e.ordinal from eligible e, first
    where e.failures = first.failures
    order by e.ordinal
    limit case when (select f.failures from first f) > 0 then 1 else v_max end
  ) x;
  if v_ids is null then
    return;
  end if;
  insert into public.reverse_question_call (project_id, document_id, prompt_version, language,
    model, snapshot_digest)
  values (v_project, p_document_id, p_prompt_version, v_language, btrim(p_model),
    encode(sha256(convert_to(array_to_string(v_ids, ','), 'UTF8')), 'hex'))
  returning id, seq into v_call, v_seq;
  insert into public.reverse_question_call_fragment (call_id, call_seq, fragment_id)
  select v_call, v_seq, i from unnest(v_ids) as i;
  return query
    select v_call, f.id, f.text
    from unnest(v_ids) with ordinality as u(id, n)
    join public.fragment f on f.id = u.id
    order by u.n;
end;
$$;

/**
 * Records what a call returned, once: the questions of the fragments it holds, each kept only if
 * it is one line of 1 to 200 characters holding 2 to 16 distinct words the search reads, not a
 * repeat of another of the fragment's questions, at most 5 per fragment; everything else is dropped
 * and counted. `p_outcome` `failed` or `refused` ends the call without questions.
 */
create function public.record_reverse_questions(
  p_call_id uuid, p_items jsonb, p_outcome public.reverse_question_outcome default 'written'
) returns table (written integer, dropped integer)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_call public.reverse_question_call;
  v_config regconfig;
  v_item jsonb;
  v_fragment uuid;
  v_seen uuid[] := '{}';
  v_text text;
  v_words text[];
  v_kept text[][];
  v_written integer := 0;
  v_dropped integer := 0;
  v_ordinal integer;
  v_digest text;
begin
  select * into v_call from public.reverse_question_call c where c.id = p_call_id;
  if v_call.id is null then
    raise exception 'no such call' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(726213, hashtext(v_call.document_id::text));
  if exists (select 1 from public.reverse_question_call_end e where e.call_id = p_call_id) then
    raise exception 'the call has ended' using errcode = 'AR243';
  end if;
  if v_call.claimed_at <= clock_timestamp() - public.reverse_question_lease()
    or exists (
      select 1 from public.reverse_question_call_fragment mine
      join public.reverse_question_call_fragment later on later.fragment_id = mine.fragment_id
      join public.reverse_question_call c on c.id = later.call_id
      where mine.call_id = p_call_id and later.call_seq > v_call.seq
        and c.prompt_version = v_call.prompt_version and c.language = v_call.language)
  then
    raise exception 'the call expired' using errcode = 'AR244';
  end if;
  if p_outcome is null or p_outcome <> 'written' then
    insert into public.reverse_question_call_end (call_id, project_id, outcome)
    values (p_call_id, v_call.project_id, coalesce(p_outcome, 'failed'));
    return query select 0, 0;
    return;
  end if;
  v_config := case v_call.language when 'english' then 'english'::regconfig
    else 'french'::regconfig end;
  if jsonb_typeof(p_items) is distinct from 'array' then
    p_items := '[]'::jsonb;
  end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_fragment := null;
    begin
      v_fragment := (v_item ->> 'fragment_id')::uuid;
    exception when others then
      v_fragment := null;
    end;
    if v_fragment is null or v_fragment = any(v_seen) or not exists (
      select 1 from public.reverse_question_call_fragment cf
      where cf.call_id = p_call_id and cf.fragment_id = v_fragment)
      or jsonb_typeof(v_item -> 'questions') is distinct from 'array'
    then
      v_dropped := v_dropped + case when jsonb_typeof(v_item -> 'questions') = 'array'
        then jsonb_array_length(v_item -> 'questions') else 1 end;
      continue;
    end if;
    v_seen := v_seen || v_fragment;
    -- An empty list: the passage answers nothing, and is done.
    if jsonb_array_length(v_item -> 'questions') = 0 then
      insert into public.reverse_question_none (call_id, project_id, document_id, fragment_id,
        prompt_version, language)
      values (p_call_id, v_call.project_id, v_call.document_id, v_fragment,
        v_call.prompt_version, v_call.language);
      continue;
    end if;
    v_kept := '{}';
    v_ordinal := 0;
    for v_text in select value from jsonb_array_elements_text(v_item -> 'questions') loop
      v_text := btrim(regexp_replace(coalesce(v_text, ''), '\s+', ' ', 'g'));
      v_words := array(select distinct w from unnest(tsvector_to_array(to_tsvector(v_config,
        v_text))) as w order by w);
      if v_ordinal >= 5 or char_length(v_text) not between 1 and 200
        or v_text ~ '[\x01-\x1f\x7f]' or cardinality(v_words) not between 2 and 16
        or exists (select 1 from unnest(v_kept) as k where k = array_to_string(v_words, ' '))
      then
        v_dropped := v_dropped + 1;
        continue;
      end if;
      v_ordinal := v_ordinal + 1;
      v_kept := v_kept || array_to_string(v_words, ' ');
      insert into public.reverse_question (call_id, project_id, document_id, fragment_id,
        prompt_version, language, ordinal, question)
      values (p_call_id, v_call.project_id, v_call.document_id, v_fragment, v_call.prompt_version, v_call.language,
        v_ordinal, v_text);
      v_written := v_written + 1;
    end loop;
  end loop;
  select encode(sha256(convert_to(coalesce(string_agg(x.line, E'\n' order by x.line), ''),
      'UTF8')), 'hex')
    into v_digest
  from (
    select q.fragment_id::text || ':' || q.ordinal || ':' || q.question as line
    from public.reverse_question q where q.call_id = p_call_id
    union all
    select n.fragment_id::text || ':0:' from public.reverse_question_none n
    where n.call_id = p_call_id
  ) x;
  insert into public.reverse_question_call_end (call_id, project_id, outcome, questions, dropped,
    content_digest)
  values (p_call_id, v_call.project_id, 'written', v_written, v_dropped, v_digest);
  return query select v_written, v_dropped;
end;
$$;

/**
 * The documents that hold fragments still to write for a version, with their counts: for the
 * server's runner. A fragment that failed twice is not to write; it is counted apart.
 */
create function public.reverse_question_documents(p_prompt_version integer)
returns table (document_id uuid, project_id uuid, to_write bigint, failed bigint)
language sql stable security definer set search_path = '' as $$
  -- The failures of reverse_question_failures, counted on sets: only passages that went through
  -- a call are read (measured at 2.8 s per page for 25 000 passages when counted one by one).
  with failures as (
    select cf.fragment_id, c.language, count(*) as n
    from public.reverse_question_call_fragment cf
    join public.reverse_question_call c on c.id = cf.call_id
    left join public.reverse_question_call_end e on e.call_id = c.id
    where c.prompt_version = p_prompt_version
      and not exists (
        select 1 from public.reverse_question q
        where q.call_id = c.id and q.fragment_id = cf.fragment_id)
      and not exists (
        select 1 from public.reverse_question_none n
        where n.call_id = c.id and n.fragment_id = cf.fragment_id)
      and ((e.outcome is not null and e.outcome <> 'refused')
        or (e.call_id is null and c.claimed_at <= clock_timestamp() - public.reverse_question_lease()))
    group by cf.fragment_id, c.language
  )
  select d.id, d.project_id,
    count(*) filter (where coalesce(x.n, 0) < 2),
    count(*) filter (where coalesce(x.n, 0) >= 2)
  from public.document d
  join public.fragment f on f.document_id = d.id and f.phase <> 'reference'
    and f.comment_id is null and f.reply_id is null
  left join failures x on x.fragment_id = f.id and x.language = d.language
  where not exists (
    select 1 from public.reverse_question q
    where q.fragment_id = f.id and q.prompt_version = p_prompt_version
      and q.language = d.language)
    and not exists (
      select 1 from public.reverse_question_none n
      where n.fragment_id = f.id and n.prompt_version = p_prompt_version
        and n.language = d.language)
  group by d.id, d.project_id;
$$;

/** The counts of the status page and the search settings: a deployment administrator's. */
create function public.reverse_question_coverage(p_prompt_version integer)
returns table (fragments bigint, written bigint, to_write bigint, failed bigint, documents bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'the counts are a deployment administrator''s'
      using errcode = 'insufficient_privilege';
  end if;
  return query
    with eligible as (
      select count(*) as n from public.fragment f where f.phase <> 'reference'
        and f.comment_id is null and f.reply_id is null
    ),
    missing as (
      select * from public.reverse_question_documents(p_prompt_version)
    )
    select e.n,
      e.n - coalesce((select sum(m.to_write + m.failed) from missing m), 0)::bigint,
      coalesce((select sum(m.to_write) from missing m), 0)::bigint,
      coalesce((select sum(m.failed) from missing m), 0)::bigint,
      (select count(*) from missing m where m.to_write > 0)
    from eligible e;
end;
$$;

do $$
declare
  v_function text;
begin
  foreach v_function in array array['claim_reverse_question_call', 'record_reverse_questions',
    'reverse_question_documents', 'reverse_question_failures']
  loop
    execute format('revoke execute on function public.%I from public, anon, authenticated, '
      'service_role', v_function);
    execute format('grant execute on function public.%I to service_role', v_function);
  end loop;
  execute 'revoke execute on function public.reverse_question_coverage from public, anon, '
    'authenticated, service_role';
  execute 'grant execute on function public.reverse_question_coverage to authenticated';
end;
$$;

-- 4. What the searches read -------------------------------------------------------------------------

/**
 * The fragments of a project whose latest questions match a query: for each fragment, the
 * questions of the highest prompt version in the document's current language; its best rank, and
 * the most words of the query one single question holds. Read as the caller: the fragment's
 * row-level security decides.
 */
create function public.reverse_question_ranks(
  p_project_id uuid, p_fr tsquery, p_en tsquery,
  p_fr_words text[] default null, p_en_words text[] default null
) returns table (fragment_id uuid, rank real, words integer)
language sql stable set search_path = '' as $$
  -- The match first, on the project's questions alone; the version and the language of each
  -- matching row are checked after, on those rows only (measured at 125 000 questions).
  with hits as materialized (
    select q.fragment_id, q.prompt_version, q.language, q.search_text,
      case q.language when 'english' then ts_rank_cd(q.search_text, p_en)
        else ts_rank_cd(q.search_text, p_fr) end as rank
    from public.reverse_question q
    where q.project_id = p_project_id
      and ((q.language = 'french' and numnode(coalesce(p_fr, ''::tsquery)) > 0
          and q.search_text @@ p_fr)
        or (q.language = 'english' and numnode(coalesce(p_en, ''::tsquery)) > 0
          and q.search_text @@ p_en))
  )
  select h.fragment_id, max(h.rank)::real,
    max(case
      when (case h.language when 'english' then p_en_words else p_fr_words end) is null then 0
      else cardinality(array(
        select unnest(tsvector_to_array(h.search_text))
        intersect select unnest(case h.language when 'english' then p_en_words
          else p_fr_words end)))
    end)::integer
  from hits h
  join public.fragment f on f.id = h.fragment_id
  join public.document d on d.id = f.document_id
  where f.project_id = p_project_id and h.language = d.language
    -- Only the latest version of the fragment's questions in that language: a later version's
    -- questions, or its empty answer, supersede them.
    and not exists (
      select 1 from public.reverse_question x
      where x.fragment_id = h.fragment_id and x.language = h.language
        and x.prompt_version > h.prompt_version)
    and not exists (
      select 1 from public.reverse_question_none n
      where n.fragment_id = h.fragment_id and n.language = h.language
        and n.prompt_version > h.prompt_version)
  group by h.fragment_id;
$$;

/**
 * Whether fragments the caller reads may still get questions in its document's current language:
 * one that can hold questions (never a standard, a remark or a reply) and holds neither questions
 * nor an empty answer yet. Its text rank counts twice in a fused search, so that a passage not
 * written yet is not pushed down by written ones; a fragment the caller does not read is not returned.
 */
create function public.reverse_question_pending(p_fragment_ids uuid[])
returns table (fragment_id uuid, pending boolean)
language sql stable set search_path = '' as $$
  -- One call per search, on sets: called row by row, each call planned the read rules again.
  select f.id, f.phase <> 'reference' and f.comment_id is null and f.reply_id is null
    and not exists (
      select 1 from public.reverse_question q
      where q.fragment_id = f.id and q.language = d.language)
    and not exists (
      select 1 from public.reverse_question_none n
      where n.fragment_id = f.id and n.language = d.language)
  from public.fragment f
  join public.document d on d.id = f.document_id
  where f.id = any (p_fragment_ids);
$$;

do $$
declare
  v_function text;
begin
  foreach v_function in array array['reverse_question_ranks', 'reverse_question_pending'] loop
    execute format('revoke execute on function public.%I from public, anon, authenticated, '
      'service_role', v_function);
    execute format('grant execute on function public.%I to authenticated, service_role',
      v_function);
  end loop;
end;
$$;
create index reverse_question_fragment_idx
  on public.reverse_question (fragment_id, language, prompt_version);

-- 5. The three searches: unchanged without the arm, fused with it ---------------------------------

-- Each search becomes a PL/pgSQL function that runs its own earlier statement, word for word, when
-- the arm `reverse_questions` is not passed, and the fused statement when it is. The fusion is
-- reciprocal rank fusion (k = 60, as RRF_K in src/lib/search/config.ts) of the text hits and the
-- question hits, both under the search's own filters; a fragment that holds no question yet counts
-- its text rank twice, so a passage not yet indexed is not pushed down by indexed ones; the hits
-- found through a question alone take at most half of the limit; the rank returned is that of the
-- fused position.
create function pg_temp.dispatch(p_signature text, p_condition text, p_fused text)
returns void language plpgsql as $$
declare
  v_def text := pg_get_functiondef(p_signature::regprocedure);
  v_head text := split_part(v_def, 'AS $function$', 1);
  v_body text := split_part(split_part(v_def, 'AS $function$', 2), '$function$', 1);
begin
  if v_head !~ 'LANGUAGE sql' then
    raise exception '%: expected a SQL function', p_signature;
  end if;
  v_body := regexp_replace(v_body, ';\s*$', '');
  execute replace(v_head, 'LANGUAGE sql', 'LANGUAGE plpgsql') || 'AS $function$' || E'\n'
    || '#variable_conflict use_column' || E'\n' || 'begin' || E'\n'
    || '  if not (' || p_condition || ') then' || E'\n'
    || '    return query ' || v_body || ';' || E'\n'
    || '    return;' || E'\n'
    || '  end if;' || E'\n'
    || '  return query ' || p_fused || ';' || E'\n'
    || 'end;' || E'\n' || '$function$';
end;
$$;

-- A remark's candidates (step 6): the quoted articles as before, the search hits fused.
select pg_temp.dispatch(
  'public.search_fragments(uuid, text, text[], integer, public.search_arm[])',
  $c$'reverse_questions' = any(coalesce(p_arms, '{}'))$c$,
  $q$
  with terms as (
    select
      (select to_tsquery('french'::regconfig, string_agg(quote_literal(lexeme), ' | '))
        from unnest(to_tsvector('french'::regconfig,
          public.search_query_text(left(p_query, 5000), p_arms)))) as fr,
      (select to_tsquery('english'::regconfig, string_agg(quote_literal(lexeme), ' | '))
        from unnest(to_tsvector('english'::regconfig,
          public.search_query_text(left(p_query, 5000), p_arms)))) as en
  ),
  lim as (select least(greatest(p_limit, 1), 20) as n),
  -- How deep the lists are read: a fragment below this rank in both lists scores less than the
  -- n-th text hit (3 / (60 + k) < 1 / (60 + n)), so the n chosen are the same; a fragment within
  -- it in either list keeps both its terms.
  depth as (select 3 * lim.n + 150 as k from lim),
  question_ranks as materialized (
    select q.* from terms
    cross join lateral public.reverse_question_ranks(p_project_id, terms.fr, terms.en) q
  ),
  -- The question hits by fragment, read once per fragment (see search_project_fragments).
  qmap as (
    select coalesce(jsonb_object_agg(r.fragment_id::text, r.rank), '{}'::jsonb) as m
    from question_ranks r
  ),
  -- Materialized: each row keeps its two ranks, never the map they were read from.
  eligible as materialized (
    select f.id, f.document_id, f.ordinal,
      case d.language when 'english' then ts_rank_cd(f.search_english, terms.en)
        else ts_rank_cd(f.search, terms.fr) end as trank,
      ((d.language = 'french' and f.search @@ terms.fr)
        or (d.language = 'english' and f.search_english @@ terms.en)) as by_text,
      (qmap.m ->> f.id::text)::real as qrank
    from public.fragment f
    join public.document d on d.id = f.document_id
    cross join terms
    cross join qmap
    where f.project_id = p_project_id
      and f.phase in ('contract', 'change_order')
      and (f.phase = 'contract'
        or public.change_order_in_force(f.document_id, (now() at time zone 'utc')::date, now()))
      and (((d.language = 'french' and f.search @@ terms.fr)
          or (d.language = 'english' and f.search_english @@ terms.en))
        or qmap.m ? f.id::text)
  ),
  -- Both ranks by window over the one list, with no join between lists.
  listed as (
    select e.*,
      case when e.by_text then row_number() over (partition by e.by_text
        order by e.trank desc, e.document_id, e.ordinal) end as trn,
      case when e.qrank is not null then row_number() over (partition by e.qrank is not null
        order by e.qrank desc, e.document_id, e.ordinal) end as qrn
    from eligible e
  ),
  pairs as materialized (
    select l.id, l.document_id, l.ordinal, not coalesce(l.by_text, false) as question_only,
      l.trn, l.qrn
    from listed l
    cross join depth
    where l.trn <= depth.k or l.qrn <= depth.k
  ),
  weights as materialized (
    select w.fragment_id, w.pending
    from public.reverse_question_pending(array(
      select x.id from pairs x where x.trn is not null)) w
  ),
  fused as (
    select x.id, x.document_id, x.ordinal, x.question_only,
      coalesce((case when w.pending then 2.0 else 1.0 end) / (60 + x.trn), 0)
        + coalesce(1.0 / (60 + x.qrn), 0) as score
    from pairs x
    left join weights w on w.fragment_id = x.id
  ),
  capped as (
    select fu.*, row_number() over (partition by fu.question_only
      order by fu.score desc, fu.document_id, fu.ordinal) as k
    from fused fu
  ),
  ordered as (
    select c.id, row_number() over (order by c.score desc, c.document_id, c.ordinal) as pos
    from capped c cross join lim
    where not c.question_only or c.k <= greatest(lim.n / 2, 1)
  ),
  ranked as (
    select f.id, f.section_path, f.article, f.page, f.text,
      (1.0 / (60 + o.pos))::real as rank, false as quoted, f.document_id, f.ordinal
    from ordered o
    join public.fragment f on f.id = o.id
    cross join lim
    where o.pos <= lim.n
  ),
  quoted as (
    select f.id, f.section_path, f.article, f.page, f.text, 1::real as rank, true as quoted,
      f.document_id, f.ordinal
    from public.fragment f
    where f.project_id = p_project_id
      and f.phase in ('contract', 'change_order')
      and (f.phase = 'contract'
        or public.change_order_in_force(f.document_id, (now() at time zone 'utc')::date, now()))
      and exists (
        select 1 from unnest(p_articles) as a(number)
        where f.article = a.number or starts_with(f.article, a.number || '.')
      )
    order by f.document_id, f.ordinal
    limit 20
  )
  select distinct on (u.id) u.id, u.section_path, u.article, u.page, u.text, u.rank, u.quoted,
    d.piece_kind, f.sheet, f.row_number
  from (select * from quoted union all select * from ranked) as u
  join public.fragment f on f.id = u.id
  join public.document d on d.id = u.document_id
  order by u.id, u.quoted desc
  $q$
);

-- The search screen (R9). A query that excludes a word (a leading "-") or asks for a phrase (in
-- quotes) keeps full text alone: a question would match where the passage holds the excluded word.
-- A hyphen inside a word (CTA-01, coupe-feu) is no exclusion and keeps the arm.
select pg_temp.dispatch(
  'public.search_project_fragments(uuid, text, public.fragment_phase, uuid, public.piece_kind, date, integer, public.search_arm[])',
  $c$'reverse_questions' = any(coalesce(p_arms, '{}'))
    and left(p_query, 500) !~ '"' and left(p_query, 500) !~ '(^|\s)-\S'$c$,
  $q$
  with terms as (
    select public.search_glossary_query('french'::regconfig, left(p_query, 500),
        websearch_to_tsquery('french'::regconfig, left(p_query, 500)), p_arms) as fr,
      public.search_glossary_query('english'::regconfig, left(p_query, 500),
        websearch_to_tsquery('english'::regconfig, left(p_query, 500)), p_arms) as en
  ),
  current_baseline as (
    select b.document_id, b.effective_on
    from public.baseline_in_force(p_project_id, '9999-12-31') b
  ),
  at_date as (
    select b.document_id from public.baseline_in_force(p_project_id, p_effective_on) b
    where p_effective_on is not null
  ),
  lim as (select least(greatest(p_limit, 1), 100) as n),
  -- How deep each list is read (see search_fragments).
  depth as (select 3 * lim.n + 150 as k from lim),
  question_ranks as materialized (
    select q.* from terms
    cross join lateral public.reverse_question_ranks(p_project_id, terms.fr, terms.en) q
  ),
  -- The question hits by fragment, read once per fragment: a lookup, whatever the planner's
  -- estimate of either side (a nested loop over both was measured at 36 s for 125 000 questions).
  qmap as (
    select coalesce(jsonb_object_agg(r.fragment_id::text, jsonb_build_array(r.rank, r.words)),
      '{}'::jsonb) as m
    from question_ranks r
  ),
  -- Materialized: each row keeps its two ranks, never the map they were read from.
  eligible as materialized (
    select f.id, d.imported_at, f.ordinal,
      case d.language when 'english' then ts_rank_cd(f.search_english, terms.en)
        else ts_rank_cd(f.search, terms.fr) end as trank,
      ((d.language = 'french' and numnode(terms.fr) > 0 and f.search @@ terms.fr)
        or (d.language = 'english' and numnode(terms.en) > 0 and f.search_english @@ terms.en))
        as by_text,
      (qmap.m -> f.id::text ->> 0)::real as qrank
    from public.fragment f
    join public.document d on d.id = f.document_id and d.project_id = f.project_id
    cross join terms
    cross join qmap
    where f.project_id = p_project_id
      and (((d.language = 'french' and numnode(terms.fr) > 0 and f.search @@ terms.fr)
          or (d.language = 'english' and numnode(terms.en) > 0 and f.search_english @@ terms.en))
        or qmap.m ? f.id::text)
      and (p_phase is null or f.phase = p_phase)
      and (p_piece_kind is null or d.piece_kind = p_piece_kind)
      and (p_work_package_id is null
        or exists (select 1 from public.document_work_package l
          where l.document_id = d.id and l.work_package_id = p_work_package_id)
        or not exists (select 1 from public.document_work_package l where l.document_id = d.id))
      and (p_effective_on is null
        or (f.phase in ('contract', 'change_order') and d.id in (select a.document_id from at_date a))
        or (f.phase = 'site_meeting' and d.meeting_on <= p_effective_on)
        or f.phase in ('execution', 'review'))
  ),
  -- Both ranks by window over the one list, with no join between lists (a join was measured at
  -- 28 s for 125 000 questions).
  listed as (
    select e.*,
      case when e.by_text then row_number() over (partition by e.by_text
        order by e.trank desc, e.imported_at, e.ordinal) end as trn,
      case when e.qrank is not null then row_number() over (partition by e.qrank is not null
        order by e.qrank desc, e.imported_at, e.ordinal) end as qrn
    from eligible e
  ),
  pairs as materialized (
    select l.id, l.imported_at, l.ordinal, not l.by_text as question_only, l.trn, l.qrn
    from listed l
    cross join depth
    where l.trn <= depth.k or l.qrn <= depth.k
  ),
  weights as materialized (
    select w.fragment_id, w.pending
    from public.reverse_question_pending(array(
      select x.id from pairs x where x.trn is not null)) w
  ),
  fused as (
    select x.id, x.imported_at, x.ordinal, x.question_only,
      coalesce((case when w.pending then 2.0 else 1.0 end) / (60 + x.trn), 0)
        + coalesce(1.0 / (60 + x.qrn), 0) as score
    from pairs x
    left join weights w on w.fragment_id = x.id
  ),
  capped as (
    select fu.*, row_number() over (partition by fu.question_only
      order by fu.score desc, fu.imported_at, fu.ordinal) as k
    from fused fu
  ),
  chosen as (
    select c.id, row_number() over (order by c.score desc, c.imported_at, c.ordinal) as pos
    from capped c cross join lim
    where not c.question_only or c.k <= greatest(lim.n / 2, 1)
  )
  select f.id, d.id, d.file_name, d.piece_kind, d.piece_kind_label, f.phase, f.article, f.page,
    f.sheet, f.row_number, f.text,
    (1.0 / (60 + c.pos))::real,
    cb.effective_on,
    (select i.piece_index from public.intake_file i
      where i.project_id = d.project_id and i.sha256 = d.sha256 and i.piece_index is not null
      order by i.seq desc limit 1),
    array(select l.work_package_id from public.document_work_package l
      where l.document_id = d.id order by l.work_package_id),
    src.code, src.idx, src.review_code, src.dated_on, cb.document_id is not null
  from chosen c
  cross join lim
  join public.fragment f on f.id = c.id
  join public.document d on d.id = f.document_id and d.project_id = f.project_id
  left join current_baseline cb on cb.document_id = d.id
  left join lateral (
    select e.code, d.index_label as idx, null::text as review_code,
      (select max(v.occurred_on) from public.register_index_event v
        where v.entry_id = e.id and v.index_label = d.index_label and v.kind = 'deposited')
        as dated_on
    from public.register_entry e where e.id = d.register_entry_id
    union all
    select s.document_code, s.revision, r.review_code, r.returned_on
    from public.review_return r join public.submission s on s.id = r.submission_id
    where f.phase = 'review' and (
      r.id = (select m.return_id from public.return_remark m where m.comment_id = f.comment_id)
      or (f.comment_id is null and r.id = (select x.id from public.review_return x
        where x.document_id = d.id order by x.first_of_file desc, x.created_at, x.id limit 1))
      or r.id = (select p.review_return_id from public.reply p where p.id = f.reply_id))
    union all
    select d.meeting_number, null, null, d.meeting_on where d.type = 'site_minutes'
    limit 1
  ) src on true
  where c.pos <= lim.n
  order by c.pos
  $q$
);

-- The assistant (R43). The answer to a question that asks for a verdict (by coverage) never uses
-- the arm: it shows the passages holding the most words of the question, and a question written by
-- the model must never set that bar. Elsewhere a fragment found through a question is kept when one
-- single question holds as many of the query's words as the text would need; `matched` stays the
-- count of the query's words in the fragment's own text.
select pg_temp.dispatch(
  'public.assistant_search(uuid, text, public.fragment_phase[], public.piece_kind[], uuid, date, timestamp with time zone, integer, boolean, integer, public.search_arm[])',
  $c$'reverse_questions' = any(coalesce(p_arms, '{}')) and not coalesce(p_by_coverage, false)$c$,
  $q$
  with words as (
    select
      array(select distinct w.lexeme
        from unnest(to_tsvector('french'::regconfig,
          public.search_query_text(left(p_question, 2000), p_arms))) w
        where char_length(w.lexeme) > 1) as fr,
      array(select distinct w.lexeme
        from unnest(to_tsvector('english'::regconfig,
          public.search_query_text(left(p_question, 2000), p_arms))) w
        where char_length(w.lexeme) > 1) as en
  ),
  terms as (
    select w.fr, w.en,
      (select to_tsquery('simple'::regconfig, string_agg(quote_literal(l), ' | '))
        from unnest(w.fr) l) as q_fr,
      (select to_tsquery('simple'::regconfig, string_agg(quote_literal(l), ' | '))
        from unnest(w.en) l) as q_en
    from words w
  ),
  sources as (
    select s.* from public.assistant_sources(p_project_id, p_as_of, p_recorded_at, p_phases,
      p_piece_kinds, p_work_package_id) s
  ),
  question_ranks as materialized (
    select q.* from terms t
    cross join lateral public.reverse_question_ranks(p_project_id, t.q_fr, t.q_en, t.fr, t.en) q
  ),
  -- The question hits by fragment, read once per fragment: a lookup, whatever the planner's
  -- estimate of either side (a nested loop over both was measured at 36 s for 125 000 questions).
  qmap as (
    select coalesce(jsonb_object_agg(r.fragment_id::text, jsonb_build_array(r.rank, r.words)),
      '{}'::jsonb) as m
    from question_ranks r
  ),
  hits as (
    select f.id, f.document_id, f.text, f.ordinal, f.article as article_number, d.imported_at,
      case d.language when 'english' then ts_rank_cd(f.search_english, t.q_en)
        else ts_rank_cd(f.search, t.q_fr) end as rank,
      case d.language
        when 'english' then cardinality(array(
          select unnest(tsvector_to_array(f.search_english)) intersect select unnest(t.en)))
        else cardinality(array(
          select unnest(tsvector_to_array(f.search)) intersect select unnest(t.fr)))
      end as matched,
      f.phase, d.piece_kind, d.piece_kind_label, d.file_name, f.article, f.page, f.sheet,
      f.row_number, s.label_number, s.label_revision, s.label_date,
      ((d.language = 'french' and cardinality(t.fr) > 0 and f.search @@ t.q_fr)
        or (d.language = 'english' and cardinality(t.en) > 0 and f.search_english @@ t.q_en))
        as by_text,
      (qmap.m -> f.id::text ->> 0)::real as qrank, (qmap.m -> f.id::text ->> 1)::integer as qwords
    from public.fragment f
    join public.document d on d.id = f.document_id and d.project_id = f.project_id
    join sources s on s.document_id = d.id
    cross join terms t
    cross join qmap
    where f.project_id = p_project_id
      and (((d.language = 'french' and cardinality(t.fr) > 0 and f.search @@ t.q_fr)
          or (d.language = 'english' and cardinality(t.en) > 0 and f.search_english @@ t.q_en))
        or qmap.m ? f.id::text)
  ),
  lim as (select least(greatest(p_limit, 1), 8) as n),
  -- How deep each list is read (see search_fragments).
  depth as (select 3 * lim.n + 150 as k from lim),
  -- Both ranks by window over the one list, with no join between lists.
  listed as (
    select h.id, h.by_text and h.matched >= greatest(p_min_matched, 1) as in_text,
      coalesce(h.qwords, 0) >= greatest(p_min_matched, 1) and h.qrank is not null as in_questions,
      h.rank, h.qrank, h.imported_at, h.document_id, h.ordinal
    from hits h
  ),
  pairs as materialized (
    select l.id, not l.in_text as question_only, l.trn, l.qrn
    from (
      select l.id, l.in_text,
        case when l.in_text then row_number() over (partition by l.in_text
          order by l.rank desc, l.imported_at, l.document_id, l.ordinal) end as trn,
        case when l.in_questions then row_number() over (partition by l.in_questions
          order by l.qrank desc, l.imported_at, l.document_id, l.ordinal) end as qrn
      from listed l
    ) l
    cross join depth
    where l.trn <= depth.k or l.qrn <= depth.k
  ),
  weights as materialized (
    select w.fragment_id, w.pending
    from public.reverse_question_pending(array(
      select x.id from pairs x where x.trn is not null)) w
  ),
  fused as (
    select x.id, x.question_only,
      coalesce((case when w.pending then 2.0 else 1.0 end) / (60 + x.trn), 0)
        + coalesce(1.0 / (60 + x.qrn), 0) as score
    from pairs x
    left join weights w on w.fragment_id = x.id
  ),
  capped as (
    select fu.*, h.imported_at, h.document_id, h.ordinal,
      row_number() over (partition by fu.question_only
        order by fu.score desc, h.imported_at, h.document_id, h.ordinal) as k
    from fused fu join hits h on h.id = fu.id
  ),
  ranked as (
    select h.*, row_number() over (
      order by c.score desc, c.imported_at, c.document_id, c.ordinal) as rn
    from capped c
    join hits h on h.id = c.id
    cross join lim
    where not c.question_only or c.k <= greatest(lim.n / 2, 1)
  ),
  anchors as (
    select r.id, r.document_id, r.article_number, r.rn from ranked r cross join lim
    where r.rn <= lim.n and r.article_number ~ '^[0-9]+(\.[0-9]+)*$'
  ),
  others as (
    select f.id, f.document_id, f.text, f.ordinal, f.article as article_number, d.imported_at,
      case d.language when 'english' then ts_rank_cd(f.search_english, t.q_en)
        else ts_rank_cd(f.search, t.q_fr) end as rank,
      case d.language
        when 'english' then cardinality(array(
          select unnest(tsvector_to_array(f.search_english)) intersect select unnest(t.en)))
        else cardinality(array(
          select unnest(tsvector_to_array(f.search)) intersect select unnest(t.fr)))
      end as matched,
      f.phase, d.piece_kind, d.piece_kind_label, d.file_name, f.article, f.page, f.sheet,
      f.row_number, s.label_number, s.label_revision, s.label_date
    from public.fragment f
    join public.document d on d.id = f.document_id and d.project_id = f.project_id
    join sources s on s.document_id = d.id
    cross join terms t
    where f.project_id = p_project_id
      and f.document_id in (select a.document_id from anchors a)
      and f.text ~* '\marticles?\s+[0-9]'
  ),
  named as (
    select distinct on (c.id) c.*, a.rn as parent
    from anchors a
    join others c on c.document_id = a.document_id and c.id <> a.id
    where c.text ~* ('\marticles?\s+' || replace(a.article_number, '.', '\.')
        || '($|[^0-9.]|\.($|[^0-9]))')
      and not exists (
        select 1 from ranked r cross join lim where r.id = c.id and r.rn <= lim.n)
    order by c.id, a.rn
  ),
  extra as (
    select x.* from (
      select n.*, row_number() over (order by n.parent, n.ordinal) as i from named n
    ) x cross join lim
    where x.i <= 3 and x.parent <= lim.n - x.i
  ),
  chosen as (
    select r.id, r.document_id, r.text, r.rank, r.matched, r.phase, r.piece_kind,
      r.piece_kind_label, r.file_name, r.article, r.page, r.sheet, r.row_number, r.label_number,
      r.label_revision, r.label_date, r.rn::numeric as place
    from ranked r cross join lim
    where r.rn <= lim.n - (select count(*) from extra)
    union all
    select e.id, e.document_id, e.text, e.rank, e.matched, e.phase, e.piece_kind,
      e.piece_kind_label, e.file_name, e.article, e.page, e.sheet, e.row_number, e.label_number,
      e.label_revision, e.label_date, e.parent + e.i / 10.0
    from extra e
  )
  select c.id, c.document_id, c.text, c.rank, c.matched, c.phase, c.piece_kind,
    c.piece_kind_label, c.file_name, c.article, c.page, c.sheet, c.row_number, c.label_number,
    c.label_revision, c.label_date
  from chosen c
  order by c.place
  $q$
);
