-- R14 (docs/ROADMAP.md; step 59 of docs/PLAN-v3.md): traced questions between parties.
--
-- A question register, not a chat: a question between the contractor and one external party,
-- asked by either side, linked to exactly one of an order to that party, a register entry it
-- produces, or a passage of a piece it reads (an exact substring of the fragment, invariant 2),
-- with a due date entered by a person (source `manual`, R40 calibrates later). The other side
-- answers it, the asking side closes it: each an inserted row with its author and date, never an
-- update. Its status is the latest of those rows (`open` while there is none). Overdue: open and
-- due before today in Paris, computed by the application from what the caller reads.
--
-- Readers, as for the orders of R13: our accounts that read the whole project, and the accounts
-- of the party the question is with. An internal account limited to some work packages reads no
-- question (a question may cite a piece or an entry of any package); another party reads nothing.
--
-- Error codes: 42501 refusal (not a side of the question, or the wrong side for the action);
-- AR030 an order or an entry that is not the party's; AR031 a piece the party does not read;
-- AR060 a question rule (answered or closed already); 23514 a passage that is not an exact
-- substring of its fragment.

-- 1. Types and tables -----------------------------------------------------------------------------

create type public.question_side as enum ('contractor', 'party');
create type public.question_status as enum ('open', 'answered', 'closed');

create table public.question (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  -- The external party the question is with, whichever side asked it.
  party_id uuid not null,
  asked_by public.question_side not null,
  body text not null check (char_length(btrim(body)) between 1 and 8000),
  order_id uuid,
  entry_id uuid,
  fragment_id uuid,
  passage text check (passage is null or btrim(passage) <> ''),
  due_on date not null,
  due_source public.due_source not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (party_id, project_id) references public.party (id, project_id),
  foreign key (order_id, party_id) references public.party_order (id, party_id) on delete cascade,
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (fragment_id, project_id) references public.fragment (id, project_id)
    on delete cascade,
  check (num_nonnulls(order_id, entry_id, fragment_id) = 1),
  check ((fragment_id is null) = (passage is null)),
  unique (id, party_id)
);
create index question_project_idx on public.question (project_id, seq);
create index question_party_idx on public.question (party_id);

-- An answer (with its text) or a closing. Once each: the latest row gives the status.
create table public.question_event (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  party_id uuid not null,
  question_id uuid not null,
  status public.question_status not null check (status <> 'open'),
  body text check (body is null or char_length(btrim(body)) between 1 and 8000),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (question_id, party_id) references public.question (id, party_id) on delete cascade,
  check ((status = 'answered') = (body is not null)),
  unique (question_id, status)
);
create index question_event_project_idx on public.question_event (project_id);

-- Invariant 2: the cited passage is an exact substring of the fragment (as for a citation).
create function public.question_passage_in_fragment() returns trigger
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
create trigger question_passage_in_fragment before insert on public.question
for each row execute function public.question_passage_in_fragment();

do $$
declare
  t text;
begin
  foreach t in array array['question', 'question_event'] loop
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
    execute format('create policy %1$s_select on public.%1$s for select to authenticated
      using (project_id in (select public.full_projects())
        or party_id in (select public.my_parties()))', t);
  end loop;
end;
$$;

-- 2. Reads only: written by the functions below -----------------------------------------------------

revoke all on public.question, public.question_event from anon, authenticated;
grant select on public.question, public.question_event to authenticated;
revoke insert, update, delete, truncate on public.question, public.question_event
  from service_role;

-- 3. Functions ------------------------------------------------------------------------------------

/**
 * The caller's side of a question with the external party: `party` for an active account of that
 * party, `contractor` for one of ours with every work package and a role. Raises 42501 otherwise.
 */
create function public.question_side_on(p_party_id uuid) returns public.question_side
language plpgsql stable security definer set search_path = '' as $$
declare
  v_party public.party;
  v_level text;
begin
  perform public.require_aal2();
  select y.* into v_party from public.party y where y.id = p_party_id;
  if v_party.id is not null and v_party.kind <> 'internal' then
    v_level := public.access_level(v_party.project_id);
    if v_level = 'external' and public.my_party(v_party.project_id) = p_party_id then
      return 'party';
    elsif v_level = 'full' then
      perform public.require_role(v_party.project_id, enum_range(null::public.project_role));
      return 'contractor';
    end if;
  end if;
  raise exception 'only an account of the party or one of ours with every work package does this'
    using errcode = 'insufficient_privilege';
end;
$$;

/**
 * Asks a question between us and the external party p_party_id, from the caller's side. Exactly
 * one link: an order to the party, an entry it produces in a package one of its accounts reads,
 * or a fragment of a piece it reads with a passage cited from it. Due today or later in Paris.
 */
create function public.ask_question(
  p_party_id uuid,
  p_body text,
  p_due_on date,
  p_order_id uuid default null,
  p_entry_id uuid default null,
  p_fragment_id uuid default null,
  p_passage text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_side public.question_side;
  v_project uuid;
  v_document uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  v_side := public.question_side_on(p_party_id);
  select y.project_id into v_project from public.party y where y.id = p_party_id;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 8000 then
    raise exception 'a question has its text' using errcode = 'invalid_parameter_value';
  end if;
  if p_due_on is null or p_due_on < (now() at time zone 'Europe/Paris')::date then
    raise exception 'a due date is today or later' using errcode = 'invalid_parameter_value';
  end if;
  if num_nonnulls(p_order_id, p_entry_id, p_fragment_id) <> 1
     or (p_fragment_id is null) <> (p_passage is null) then
    raise exception 'a question links one order, one entry or one cited passage'
      using errcode = 'invalid_parameter_value';
  end if;

  -- What the party reads must not change between the checks and the insert.
  perform public.lock_project_access(v_project);
  if p_order_id is not null and not exists (
    select 1 from public.party_order o where o.id = p_order_id and o.party_id = p_party_id
  ) then
    raise exception 'order % is not to this party', p_order_id using errcode = 'AR030';
  end if;
  if p_entry_id is not null and not (
    exists (
      select 1 from public.register_entry r
      where r.id = p_entry_id and r.project_id = v_project
        and (select a.party_id from public.register_entry_party a
             where a.entry_id = r.id order by a.seq desc limit 1) is not distinct from p_party_id
        and exists (
          select 1 from public.member_work_package w
          join public.party_member m on m.project_id = w.project_id and m.user_id = w.user_id
          where w.project_id = r.project_id and w.work_package_id = r.work_package_id
            and m.party_id = p_party_id and m.revoked_at is null
        )
    )
    and (v_side = 'contractor' or public.can_read_entry(p_entry_id))
  ) then
    raise exception 'entry % is not produced by this party in a package it reads', p_entry_id
      using errcode = 'AR030';
  end if;
  if p_fragment_id is not null then
    select f.document_id into v_document from public.fragment f
    where f.id = p_fragment_id and f.project_id = v_project;
    if v_document is null or not public.party_reads_document(p_party_id, v_document)
       or not (v_side = 'contractor' or public.can_read_document(v_document)) then
      raise exception 'the party does not read the piece of fragment %', p_fragment_id
        using errcode = 'AR031';
    end if;
  end if;

  insert into public.question (project_id, party_id, asked_by, body, order_id, entry_id,
    fragment_id, passage, due_on, due_source, author_id)
  values (v_project, p_party_id, v_side, btrim(p_body), p_order_id, p_entry_id, p_fragment_id,
    p_passage, p_due_on, 'manual', auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** The side that did not ask answers an open question, once, with its text. */
create function public.answer_question(p_question_id uuid, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_question public.question;
  v_id uuid;
begin
  perform public.require_aal2();
  select q.* into v_question from public.question q where q.id = p_question_id;
  if public.question_side_on(v_question.party_id) = v_question.asked_by then
    raise exception 'the other side answers a question' using errcode = 'insufficient_privilege';
  end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 8000 then
    raise exception 'an answer has its text' using errcode = 'invalid_parameter_value';
  end if;
  perform public.lock_project_access(v_question.project_id);
  if exists (select 1 from public.question_event e where e.question_id = p_question_id) then
    raise exception 'this question is answered or closed already' using errcode = 'AR060';
  end if;
  insert into public.question_event (project_id, party_id, question_id, status, body, author_id)
  values (v_question.project_id, v_question.party_id, p_question_id, 'answered', btrim(p_body),
    auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** The side that asked closes its question, answered or not, once. */
create function public.close_question(p_question_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_question public.question;
  v_id uuid;
begin
  perform public.require_aal2();
  select q.* into v_question from public.question q where q.id = p_question_id;
  if public.question_side_on(v_question.party_id) <> v_question.asked_by then
    raise exception 'the side that asked closes a question' using errcode = 'insufficient_privilege';
  end if;
  perform public.lock_project_access(v_question.project_id);
  if exists (
    select 1 from public.question_event e where e.question_id = p_question_id and e.status = 'closed'
  ) then
    raise exception 'this question is closed already' using errcode = 'AR060';
  end if;
  insert into public.question_event (project_id, party_id, question_id, status, author_id)
  values (v_question.project_id, v_question.party_id, p_question_id, 'closed', auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 4. Grants ---------------------------------------------------------------------------------------

revoke execute on function public.question_passage_in_fragment, public.question_side_on,
  public.ask_question, public.answer_question, public.close_question
  from public, anon, authenticated;
grant execute on function public.ask_question, public.answer_question, public.close_question
  to authenticated;
