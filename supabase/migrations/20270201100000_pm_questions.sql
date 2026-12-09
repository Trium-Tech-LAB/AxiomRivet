-- R94 (docs/ROADMAP.md, "Daily exchanges", maintainer 2026-12-09): questions to the project
-- manager, with the relay of a design office's question.
--
-- A question to the project manager is raised by one of our accounts from exactly one source: a
-- passage of a fragment (an exact substring, invariant 2), a remark, a register entry, a finding
-- of the baseline review triaged `question`, or a question a design office asked us (the relay,
-- R14). It carries a body, a due date a person entered and its work packages. Its states are
-- inserted rows written by a person, never updates: `open` (written with the question, and again
-- to reopen it), `sent` with the date the person states, `answered` with the answer's text and
-- date, `closed`. When the answer arrived in a piece the project holds, the cited passage is a row
-- of its own, read only by those who read that piece.
--
-- The tool sends nothing: the questions are exported (Excel, or the project's own sheet).
--
-- An answer is never a contract source: it is a row of pm_question_event, not a fragment, so no
-- citation, requirement version or check can point at it (their foreign keys name fragment).
-- A person marks the latest answer as changing the contract or not; one marked as changing it,
-- with no change order linked (R35), is counted in the steering view until one is.
--
-- Readers and writers: our accounts with a role that already deals with a design office (R14:
-- administrator, change manager, producer, checker, approver). A full-access account reads every
-- question; a limited one reads a question whose every work package is one of its own (at least
-- one) and whose source it reads. A finding or a relayed question is read with full access only,
-- as the baseline review and R14's questions are. A design office reads nothing of these rows: it
-- reads only, for a question it asked, the dates "relayed to the project manager" and "answer
-- received", through pm_relay_states().
--
-- Error codes: 42501 refusal; 22023 an invalid value; 23514 a passage that is not an exact
-- substring of its fragment; AR200 a source the caller does not read or that cannot be the source
-- (a reference text, a finding not triaged `question`, a question we asked); AR201 a work package
-- outside the caller's scope; AR202 a state that does not follow the current one; AR203 a relay
-- already raised for that question; AR204 no answer to mark or to link.

-- 1. Types and tables -----------------------------------------------------------------------------

create type public.pm_question_source as enum (
  'passage', 'remark', 'entry', 'finding', 'relay'
);
create type public.pm_question_status as enum ('open', 'sent', 'answered', 'closed');

create table public.pm_question (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  -- The question's number in its project (Q-1, Q-2...), given under the project lock: the
  -- reference that finds its row again in the project's own question sheet.
  number integer not null check (number > 0),
  source public.pm_question_source not null,
  body text not null check (char_length(btrim(body)) between 1 and 8000),
  fragment_id uuid,
  passage text check (passage is null or (char_length(passage) between 1 and 4000
    and btrim(passage) <> '')),
  comment_id uuid,
  entry_id uuid,
  finding_id uuid,
  relayed_question_id uuid unique,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id)
    on delete cascade,
  foreign key (comment_id, project_id) references public.comment (id, project_id)
    on delete cascade,
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (finding_id, project_id) references public.baseline_finding (id, project_id)
    on delete cascade,
  foreign key (relayed_question_id) references public.question (id) on delete cascade,
  check (num_nonnulls(fragment_id, comment_id, entry_id, finding_id, relayed_question_id) = 1),
  check ((fragment_id is null) = (passage is null)),
  unique (project_id, number),
  check (
    case source
      when 'passage' then fragment_id is not null
      when 'remark' then comment_id is not null
      when 'entry' then entry_id is not null
      when 'finding' then finding_id is not null
      else relayed_question_id is not null
    end
  ),
  unique (id, project_id)
);
create index pm_question_project_idx on public.pm_question (project_id, seq);
create index pm_question_entry_idx on public.pm_question (entry_id) where entry_id is not null;

-- The work packages of a question, written with it.
create table public.pm_question_package (
  question_id uuid not null,
  project_id uuid not null references public.project (id) on delete cascade,
  work_package_id uuid not null,
  primary key (question_id, work_package_id),
  foreign key (question_id, project_id) references public.pm_question (id, project_id)
    on delete cascade,
  foreign key (work_package_id, project_id) references public.work_package (id, project_id)
    on delete cascade
);
create index pm_question_package_wp_idx on public.pm_question_package (work_package_id);

-- A state, written by a person. `stated_on`: the day the question was sent or answered, as the
-- person states it; null for `open` and `closed`. `due_on`: the due date a person entered, on each
-- `open` row (raised or reopened); the latest one is in force.
create table public.pm_question_event (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  question_id uuid not null,
  status public.pm_question_status not null,
  stated_on date,
  due_on date,
  body text check (body is null or char_length(btrim(body)) between 1 and 8000),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (question_id, project_id) references public.pm_question (id, project_id)
    on delete cascade,
  check ((status in ('sent', 'answered')) = (stated_on is not null)),
  check ((status = 'answered') = (body is not null)),
  check ((status = 'open') = (due_on is not null)),
  unique (id, project_id)
);
create index pm_question_event_question_idx on public.pm_question_event (question_id, seq desc);

-- The passage of a piece the answer arrived in: an exact substring of its fragment, read only by
-- an account that reads that piece.
create table public.pm_answer_source (
  event_id uuid primary key,
  project_id uuid not null references public.project (id) on delete cascade,
  fragment_id uuid not null,
  passage text not null check (char_length(passage) between 1 and 4000 and btrim(passage) <> ''),
  foreign key (event_id, project_id) references public.pm_question_event (id, project_id)
    on delete cascade,
  foreign key (fragment_id, project_id) references public.fragment (id, project_id)
    on delete cascade
);

-- Whether an answer changes the contract, as a person says; the latest row of an answer holds.
create table public.pm_answer_contract (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  question_id uuid not null,
  event_id uuid not null,
  changes_contract boolean not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (question_id, project_id) references public.pm_question (id, project_id)
    on delete cascade,
  foreign key (event_id, project_id) references public.pm_question_event (id, project_id)
    on delete cascade
);
create index pm_answer_contract_question_idx on public.pm_answer_contract (question_id, seq desc);

-- A change order attached to a question whose answer changes the contract; the latest row of a
-- (question, change order) pair holds.
create table public.pm_question_change_order (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  question_id uuid not null,
  document_id uuid not null,
  linked boolean not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (question_id, project_id) references public.pm_question (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.change_order (document_id, project_id)
    on delete cascade
);
create index pm_question_change_order_pair_idx
  on public.pm_question_change_order (question_id, document_id, seq desc);

-- Invariant 2, for the question and for the answer: an exact substring of the fragment.
create function public.pm_passage_in_fragment() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.fragment_id is not null and not exists (
    select 1 from public.fragment f
    where f.id = new.fragment_id and f.project_id = new.project_id
      and strpos(f.text, new.passage) > 0
  ) then
    raise exception 'the cited passage is not an exact substring of fragment %', new.fragment_id
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger pm_passage_in_fragment before insert on public.pm_question
for each row execute function public.pm_passage_in_fragment();
create trigger pm_passage_in_fragment before insert on public.pm_answer_source
for each row execute function public.pm_passage_in_fragment();

-- 2. Who -----------------------------------------------------------------------------------------

/** One of our accounts with a role that deals with a design office (R14's roles). */
create function public.pm_question_actor(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.access_level(p_project_id) in ('full', 'limited')
    and public.has_role(p_project_id, array['administrator', 'change_manager', 'producer',
      'checker', 'approver']::public.project_role[]);
$$;

/**
 * Whether the caller reads a fragment as its own policies let it: not a reference text (R17), of a
 * piece it reads, and, for a fragment of a remark or a reply, that remark or reply (the restrictive
 * policy fragment_review_source, which a definer function does not go through).
 */
create function public.pm_fragment_readable(p_project_id uuid, p_fragment_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select f.phase::text <> 'reference' and public.can_read_document(f.document_id)
      and (f.comment_id is null or coalesce((
        select public.in_scope(c.project_id, c.work_package_id)
          and public.can_read_document(c.document_id)
        from public.comment c where c.id = f.comment_id
      ), false))
      and (f.reply_id is null or public.access_level(f.project_id) = 'full'
        or f.reply_id in (select public.readable_replies()))
    from public.fragment f where f.id = p_fragment_id and f.project_id = p_project_id
  ), false);
$$;

/** Whether the caller reads the source of a question: the piece, the remark, the entry. */
create function public.pm_source_readable(
  p_project_id uuid, p_fragment_id uuid, p_comment_id uuid, p_entry_id uuid, p_finding_id uuid,
  p_relayed_question_id uuid
) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select case
    when p_fragment_id is not null then public.pm_fragment_readable(p_project_id, p_fragment_id)
    when p_comment_id is not null then coalesce((
      select public.in_scope(c.project_id, c.work_package_id)
        and public.can_read_document(c.document_id)
      from public.comment c where c.id = p_comment_id and c.project_id = p_project_id
    ), false)
    when p_entry_id is not null then public.can_read_entry(p_entry_id)
    -- A finding of the baseline review and a design office's question: full access only.
    else public.access_level(p_project_id) = 'full'
  end;
$$;

/**
 * Whether the caller reads a question: an actor, with full access, or limited and every package
 * of the question its own (at least one), and the source read.
 */
create function public.pm_question_readable(p_question_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select public.pm_question_actor(q.project_id)
      and (
        public.access_level(q.project_id) = 'full'
        or (
          exists (select 1 from public.pm_question_package k where k.question_id = q.id)
          and not exists (
            select 1 from public.pm_question_package k
            where k.question_id = q.id
              and not (k.work_package_id = any (public.my_work_packages(q.project_id)))
          )
        )
      )
      and public.pm_source_readable(q.project_id, q.fragment_id, q.comment_id, q.entry_id,
        q.finding_id, q.relayed_question_id)
    from public.pm_question q where q.id = p_question_id
  ), false);
$$;

-- 3. Policies ------------------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['pm_question', 'pm_question_package', 'pm_question_event',
    'pm_answer_source', 'pm_answer_contract', 'pm_question_change_order'] loop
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
    execute format('grant select on public.%I to authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%I from service_role', t);
  end loop;
end;
$$;

create policy pm_question_select on public.pm_question for select to authenticated
  using (public.pm_question_readable(id));
create policy pm_question_package_select on public.pm_question_package for select
  to authenticated using (public.pm_question_readable(question_id));
create policy pm_question_event_select on public.pm_question_event for select to authenticated
  using (public.pm_question_readable(question_id));
create policy pm_answer_contract_select on public.pm_answer_contract for select
  to authenticated using (public.pm_question_readable(question_id));
create policy pm_question_change_order_select on public.pm_question_change_order for select
  to authenticated using (public.pm_question_readable(question_id)
    and document_id in (select public.readable_documents()));
-- The answer's passage: a reader of the question who also reads the piece it is cited from.
create policy pm_answer_source_select on public.pm_answer_source for select to authenticated
  using (
    exists (
      select 1 from public.pm_question_event e
      where e.id = pm_answer_source.event_id and public.pm_question_readable(e.question_id)
    )
    and public.pm_source_readable(project_id, fragment_id, null, null, null, null)
  );

-- 4. Functions -----------------------------------------------------------------------------------

/** The latest state of a question (`open` is always written first). */
create function public.pm_question_status_of(p_question_id uuid)
returns public.pm_question_status
language sql stable security definer set search_path = '' as $$
  select e.status from public.pm_question_event e
  where e.question_id = p_question_id order by e.seq desc limit 1;
$$;

/** Raises unless the caller reads the question and may write on it; returns its project. */
create function public.require_pm_question(p_question_id uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_project uuid;
begin
  perform public.require_aal2();
  select q.project_id into v_project from public.pm_question q where q.id = p_question_id;
  if v_project is null or not public.pm_question_readable(p_question_id) then
    raise exception 'question % is not read by this account', p_question_id
      using errcode = 'insufficient_privilege';
  end if;
  return v_project;
end;
$$;

/**
 * Raises a question to the project manager from exactly one source, with its work packages and a
 * due date today or later in Paris. For a relay, p_relayed_question_id is a question a design
 * office asked us.
 */
create function public.raise_pm_question(
  p_project_id uuid,
  p_body text,
  p_due_on date,
  p_work_package_ids uuid[],
  p_fragment_id uuid default null,
  p_passage text default null,
  p_comment_id uuid default null,
  p_entry_id uuid default null,
  p_finding_id uuid default null,
  p_relayed_question_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_source public.pm_question_source;
  v_packages uuid[] := coalesce(p_work_package_ids, '{}');
  v_mine uuid[];
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.lock_project_access(p_project_id);
  if not public.pm_question_actor(p_project_id) then
    raise exception 'this account raises no question to the project manager'
      using errcode = 'insufficient_privilege';
  end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 8000 then
    raise exception 'a question has its text' using errcode = 'invalid_parameter_value';
  end if;
  if p_due_on is null or p_due_on < (now() at time zone 'Europe/Paris')::date then
    raise exception 'a due date is today or later' using errcode = 'invalid_parameter_value';
  end if;
  if num_nonnulls(p_fragment_id, p_comment_id, p_entry_id, p_finding_id,
       p_relayed_question_id) <> 1
     or (p_fragment_id is null) <> (p_passage is null) then
    raise exception 'a question has exactly one source' using errcode = 'invalid_parameter_value';
  end if;
  v_source := case
    when p_fragment_id is not null then 'passage'
    when p_comment_id is not null then 'remark'
    when p_entry_id is not null then 'entry'
    when p_finding_id is not null then 'finding'
    else 'relay'
  end;

  if not public.pm_source_readable(p_project_id, p_fragment_id, p_comment_id, p_entry_id,
      p_finding_id, p_relayed_question_id) then
    raise exception 'this account does not read the source of the question' using errcode = 'AR200';
  end if;
  if p_finding_id is not null and coalesce((
    select t.status from public.baseline_finding f
    join public.baseline_finding_triage t
      on t.project_id = f.project_id and t.finding_key = f.finding_key
    where f.id = p_finding_id and f.project_id = p_project_id
    order by t.seq desc limit 1
  )::text, '') <> 'question' then
    raise exception 'only a finding triaged as a question is raised' using errcode = 'AR200';
  end if;
  if p_relayed_question_id is not null then
    if not exists (
      select 1 from public.question q
      where q.id = p_relayed_question_id and q.project_id = p_project_id
        and q.asked_by = 'party'
    ) then
      raise exception 'only a question a design office asked is relayed' using errcode = 'AR200';
    end if;
    -- Our side of that question: R14's own rule.
    if public.question_side_in_scope(p_relayed_question_id) <> 'contractor' then
      raise exception 'our side relays a question' using errcode = 'insufficient_privilege';
    end if;
    if exists (select 1 from public.pm_question q where q.relayed_question_id = p_relayed_question_id)
    then
      raise exception 'this question is relayed already' using errcode = 'AR203';
    end if;
  end if;

  -- The work packages: of the project; for a limited account, its own and at least one.
  if exists (
    select 1 from unnest(v_packages) w(id)
    where not exists (
      select 1 from public.work_package p where p.id = w.id and p.project_id = p_project_id
    )
  ) then
    raise exception 'a work package of another project' using errcode = 'AR201';
  end if;
  -- At least one, in a project that has work packages: a question with none would be read by no
  -- limited account.
  if cardinality(v_packages) = 0 and exists (
    select 1 from public.work_package p where p.project_id = p_project_id
  ) then
    raise exception 'a question names its work packages' using errcode = 'AR201';
  end if;
  if public.access_level(p_project_id) <> 'full' then
    v_mine := public.my_work_packages(p_project_id);
    if cardinality(v_packages) = 0 or not (v_packages <@ v_mine) then
      raise exception 'a question names work packages of this account only' using errcode = 'AR201';
    end if;
  end if;

  insert into public.pm_question (project_id, number, source, body, fragment_id, passage,
    comment_id, entry_id, finding_id, relayed_question_id, author_id)
  values (p_project_id,
    coalesce((select max(q.number) from public.pm_question q where q.project_id = p_project_id), 0)
      + 1,
    v_source, btrim(p_body), p_fragment_id, p_passage, p_comment_id,
    p_entry_id, p_finding_id, p_relayed_question_id, auth.uid())
  returning id into v_id;
  insert into public.pm_question_package (question_id, project_id, work_package_id)
  select distinct v_id, p_project_id, w from unnest(v_packages) w;
  insert into public.pm_question_event (project_id, question_id, status, due_on, author_id)
  values (p_project_id, v_id, 'open', p_due_on, auth.uid());
  return v_id;
end;
$$;

/**
 * Records a state of a question, as a person states it:
 * - `sent` (from `open`): the day it was sent, today or earlier;
 * - `answered` (from `open` or `sent`): the answer's text and day, today or earlier, and, when it
 *   arrived in a piece the project holds, the passage cited from it;
 * - `closed` (from any state but `closed`);
 * - `open` (from `answered` or `closed`): reopened, with a new due date today or later.
 * A stated day is not before the question was raised, and an answer not before it was sent.
 */
create function public.record_pm_question_state(
  p_question_id uuid,
  p_status public.pm_question_status,
  p_stated_on date default null,
  p_body text default null,
  p_fragment_id uuid default null,
  p_passage text default null,
  p_due_on date default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_current public.pm_question_status;
  v_floor date;
  v_id uuid;
begin
  perform public.require_aal2();
  select q.project_id into v_project from public.pm_question q where q.id = p_question_id;
  perform public.lock_project_access(v_project);
  v_project := public.require_pm_question(p_question_id);
  v_current := public.pm_question_status_of(p_question_id);
  if p_status is null or not (
    (p_status = 'sent' and v_current = 'open')
    or (p_status = 'answered' and v_current in ('open', 'sent'))
    or (p_status = 'closed' and v_current <> 'closed')
    or (p_status = 'open' and v_current in ('answered', 'closed'))
  ) then
    raise exception 'state % does not follow %', p_status, v_current using errcode = 'AR202';
  end if;
  -- Not before the question was raised; an answer not before the latest day it was sent.
  select greatest(
    (select (q.created_at at time zone 'Europe/Paris')::date from public.pm_question q
     where q.id = p_question_id),
    case when p_status = 'answered' then (
      select e.stated_on from public.pm_question_event e
      where e.question_id = p_question_id and e.status = 'sent' order by e.seq desc limit 1
    ) end
  ) into v_floor;
  if p_status in ('sent', 'answered') and (
    p_stated_on is null or p_stated_on > (now() at time zone 'Europe/Paris')::date
    or p_stated_on < v_floor
  ) then
    raise exception 'the day is stated, not in the future and not before the question'
      using errcode = 'invalid_parameter_value';
  end if;
  if (p_status = 'open') <> (p_due_on is not null)
     or p_due_on < (now() at time zone 'Europe/Paris')::date then
    raise exception 'a reopened question has a due date today or later, and only it'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_status = 'answered' and char_length(btrim(coalesce(p_body, ''))) not between 1 and 8000
  then
    raise exception 'an answer has its text' using errcode = 'invalid_parameter_value';
  end if;
  if (p_fragment_id is null) <> (p_passage is null)
     or (p_fragment_id is not null and p_status <> 'answered') then
    raise exception 'a passage is cited for an answer only' using errcode = 'invalid_parameter_value';
  end if;
  if p_fragment_id is not null
     and not public.pm_source_readable(v_project, p_fragment_id, null, null, null, null) then
    raise exception 'this account does not read the piece of the answer' using errcode = 'AR200';
  end if;

  insert into public.pm_question_event (project_id, question_id, status, stated_on, due_on, body,
    author_id)
  values (v_project, p_question_id, p_status,
    case when p_status in ('sent', 'answered') then p_stated_on end, p_due_on,
    case when p_status = 'answered' then btrim(p_body) end, auth.uid())
  returning id into v_id;
  if p_fragment_id is not null then
    insert into public.pm_answer_source (event_id, project_id, fragment_id, passage)
    values (v_id, v_project, p_fragment_id, p_passage);
  end if;
  return v_id;
end;
$$;

/** Marks the latest answer of a question as changing the contract or not. */
create function public.mark_pm_answer_contract(p_question_id uuid, p_changes_contract boolean)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_event uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select q.project_id into v_project from public.pm_question q where q.id = p_question_id;
  perform public.lock_project_access(v_project);
  v_project := public.require_pm_question(p_question_id);
  if p_changes_contract is null then
    raise exception 'yes or no' using errcode = 'invalid_parameter_value';
  end if;
  select e.id into v_event from public.pm_question_event e
  where e.question_id = p_question_id and e.status = 'answered' order by e.seq desc limit 1;
  if v_event is null then
    raise exception 'question % has no answer', p_question_id using errcode = 'AR204';
  end if;
  insert into public.pm_answer_contract (project_id, question_id, event_id, changes_contract,
    author_id)
  values (v_project, p_question_id, v_event, p_changes_contract, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * Links (or unlinks) a change order to a question whose latest answer a person marked as changing
 * the contract. The roles that link a remark to a change order (R35) do it.
 */
create function public.link_pm_question_change_order(
  p_question_id uuid, p_document_id uuid, p_linked boolean default true
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_linked boolean := coalesce(p_linked, true);
  v_id uuid;
begin
  perform public.require_aal2();
  select q.project_id into v_project from public.pm_question q where q.id = p_question_id;
  perform public.lock_project_access(v_project);
  v_project := public.require_pm_question(p_question_id);
  perform public.require_role(v_project,
    array['administrator', 'change_manager']::public.project_role[]);
  if not exists (
    select 1 from public.change_order c
    where c.document_id = p_document_id and c.project_id = v_project
  ) or not public.can_read_document(p_document_id) then
    raise exception 'change order % not found', p_document_id
      using errcode = 'insufficient_privilege';
  end if;
  if v_linked and coalesce((
    select m.changes_contract from public.pm_answer_contract m
    where m.question_id = p_question_id
      and m.event_id = (
        select e.id from public.pm_question_event e
        where e.question_id = p_question_id and e.status = 'answered'
        order by e.seq desc limit 1
      )
    order by m.seq desc limit 1
  ), false) is not true then
    raise exception 'only an answer marked as changing the contract takes a change order'
      using errcode = 'AR204';
  end if;
  insert into public.pm_question_change_order (project_id, question_id, document_id, linked,
    author_id)
  values (v_project, p_question_id, p_document_id, v_linked, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * For each question of a design office the caller reads as a side of it (R14), the two dates the
 * office reads of a relay: the day our side relayed it to the project manager (Paris), and the
 * day the answer was received, while the latest state is an answer or a closing after one. No
 * text, no state, no package: nothing else of the question to the project manager.
 */
create function public.pm_relay_states(p_project_id uuid)
returns table (question_id uuid, relayed_on date, answer_received_on date)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_level text;
  v_party uuid;
begin
  perform public.require_aal2();
  v_level := public.access_level(p_project_id);
  if v_level = 'external' then
    v_party := public.my_party(p_project_id);
  elsif not (v_level = 'full' and public.has_role(p_project_id, array['administrator',
      'change_manager', 'producer', 'checker', 'approver']::public.project_role[])) then
    return;
  end if;
  return query
  select q.id,
    (p.created_at at time zone 'Europe/Paris')::date,
    case when public.pm_question_status_of(p.id) in ('answered', 'closed') then (
      select e.stated_on from public.pm_question_event e
      where e.question_id = p.id and e.status = 'answered' order by e.seq desc limit 1
    ) end
  from public.question q
  join public.pm_question p on p.relayed_question_id = q.id
  where q.project_id = p_project_id
    and (
      v_level = 'full'
      or (
        q.party_id = v_party
        and (q.entry_id is null or public.can_read_entry(q.entry_id))
        and (q.fragment_id is null or public.pm_fragment_readable(q.project_id, q.fragment_id))
      )
    );
end;
$$;

/**
 * Whether a question the caller reads has a change order linked now (the latest row of a pair is
 * linked), whether or not the caller reads that change order: the count of answers changing the
 * contract without one is then the same for every reader of the question.
 */
create function public.pm_question_has_change_order(p_question_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select public.pm_question_readable(p_question_id) and exists (
    select 1 from (
      select distinct on (l.document_id) l.linked
      from public.pm_question_change_order l
      where l.question_id = p_question_id
      order by l.document_id, l.seq desc
    ) latest where latest.linked
  );
$$;

/**
 * The register entries of a project that wait for an answer of the project manager: a question
 * the caller reads (our accounts only), raised from the entry or relayed from a design office's
 * question about it, is `open` or `sent`, and the caller reads the entry too. A question the
 * caller cannot read never shows through this badge. Derived from the rows, never typed; ids only.
 */
create function public.pm_waiting_entries(p_project_id uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select distinct e.id
  from public.pm_question p
  left join public.question r on r.id = p.relayed_question_id
  join public.register_entry e on e.id = coalesce(p.entry_id, r.entry_id)
  where p.project_id = p_project_id
    and public.pm_question_readable(p.id)
    and public.pm_question_status_of(p.id) in ('open', 'sent')
    and public.can_read_entry(e.id);
$$;

-- The project's own question sheet, when the project manager imposes one: which column takes our
-- reference of the question (required, to find its row again), its text (required), its source,
-- its due date, the day it was sent and its state, each with the header text it had, so that a
-- sheet whose layout changed is refused rather than filled in the wrong column (as R7 for replies).
-- Insert-only: the latest row of a project is the mapping in force.
create function public.pm_sheet_columns_valid(p_columns jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_columns) = 'object'
    and p_columns ? 'reference' and p_columns ? 'body'
    and not exists (
      select 1 from jsonb_each(p_columns) e
      where e.key not in ('reference', 'body', 'source', 'due', 'sent', 'status')
        or jsonb_typeof(e.value) <> 'object'
        or coalesce(e.value ->> 'column', '') !~ '^[A-Z]{1,3}$'
        or char_length(btrim(coalesce(e.value ->> 'header', ''))) not between 1 and 200
    )
    and (select count(distinct e.value ->> 'column') = count(*) from jsonb_each(p_columns) e);
$$;

create table public.pm_question_sheet_template (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  columns jsonb not null check (public.pm_sheet_columns_valid(columns)),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index pm_question_sheet_template_project_idx
  on public.pm_question_sheet_template (project_id, seq desc);
create trigger pm_question_sheet_template_refuse_update before update
  on public.pm_question_sheet_template for each row execute function public.refuse_update();
create trigger pm_question_sheet_template_refuse_delete before delete
  on public.pm_question_sheet_template for each row execute function public.refuse_delete();
create trigger pm_question_sheet_template_refuse_truncate before truncate
  on public.pm_question_sheet_template for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.pm_question_sheet_template
  for each row execute function public.audit_row();
alter table public.pm_question_sheet_template enable row level security;
create policy second_factor on public.pm_question_sheet_template as restrictive for all
  to authenticated using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy pm_question_sheet_template_select on public.pm_question_sheet_template for select
  to authenticated using (public.pm_question_actor(project_id));
revoke all on public.pm_question_sheet_template from anon, authenticated;
grant select on public.pm_question_sheet_template to authenticated;
revoke insert, update, delete, truncate on public.pm_question_sheet_template from service_role;

/** A project setting: the roles that map the reply sheet (R7) map the question sheet. */
create function public.save_pm_question_sheet_template(p_project_id uuid, p_columns jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_role(p_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  if public.access_level(p_project_id) not in ('full', 'limited') then
    raise exception 'one of our accounts maps the sheet' using errcode = 'insufficient_privilege';
  end if;
  if not public.pm_sheet_columns_valid(p_columns) then
    raise exception 'the columns are not valid' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.pm_question_sheet_template (project_id, columns)
  values (p_project_id, p_columns)
  returning id into v_id;
  return v_id;
end;
$$;

-- 5. Grants --------------------------------------------------------------------------------------

revoke execute on function public.pm_passage_in_fragment, public.pm_question_actor,
  public.pm_source_readable, public.pm_question_readable, public.pm_question_status_of,
  public.require_pm_question, public.raise_pm_question, public.record_pm_question_state,
  public.mark_pm_answer_contract, public.link_pm_question_change_order, public.pm_relay_states,
  public.pm_fragment_readable, public.pm_question_has_change_order, public.pm_waiting_entries,
  public.save_pm_question_sheet_template
  from public, anon, authenticated;
-- The policies call these as the reader.
grant execute on function public.pm_question_actor, public.pm_source_readable,
  public.pm_question_readable to authenticated;
grant execute on function public.raise_pm_question, public.record_pm_question_state,
  public.mark_pm_answer_contract, public.link_pm_question_change_order, public.pm_relay_states,
  public.pm_question_has_change_order, public.pm_waiting_entries,
  public.save_pm_question_sheet_template
  to authenticated;
