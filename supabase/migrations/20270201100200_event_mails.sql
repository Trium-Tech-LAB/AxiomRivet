-- R97 (docs/ROADMAP.md, version 1.9): event e-mails without content. A design office learns of an
-- order, a returned index, a rework package or a question, and our side of a deposit, an
-- acknowledgement, a clause decision or a question of the office, by an e-mail that holds only a
-- kind, a count and links: never a title, a code, a label, a name, a passage or a file name.
--
-- Triggers write an outbox row per event: ids only. The operator's command (`axr mail-events`)
-- takes the rows older than its window, finds who may receive each (the office's members, or our
-- side), keeps only the persons who read the object under their own row-level security at that
-- moment, and sends each person one e-mail per run. Each event handled and each delivery is an
-- inserted row. Nobody reads these tables through the API: the command alone, as the service role.

create type public.mail_event_kind as enum (
  -- To the office the object belongs to.
  'order_sent', 'index_returned', 'rework_sent', 'question_asked', 'question_answered',
  'question_closed',
  -- To our side, when an office's member acts.
  'index_deposited', 'order_acknowledged', 'clause_decided', 'party_question_asked',
  'party_question_answered'
);

/** Whether a kind goes to our side (else to the office the event names). */
create function public.mail_kind_to_us(p_kind public.mail_event_kind) returns boolean
language sql immutable set search_path = '' as $$
  select p_kind in ('index_deposited', 'order_acknowledged', 'clause_decided',
    'party_question_asked', 'party_question_answered');
$$;

create table public.mail_event (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  kind public.mail_event_kind not null,
  -- The office the e-mail goes to; null: our side.
  party_id uuid,
  object_table text not null check (object_table in ('party_order', 'register_index_event',
    'rework_package', 'question', 'question_event', 'index_file', 'party_order_ack',
    'party_order_clause')),
  object_id uuid not null,
  actor_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (party_id, project_id) references public.party (id, project_id) on delete cascade,
  check ((party_id is null) = public.mail_kind_to_us(kind))
);
create index mail_event_created_idx on public.mail_event (created_at, seq);

create table public.mail_event_handled (
  event_id uuid primary key references public.mail_event (id) on delete cascade,
  -- sent: each person was looked at (see mail_delivery); no_server: no mail server, nothing
  -- sent; expired: taken too late to be worth an e-mail.
  outcome text not null check (outcome in ('sent', 'no_server', 'expired')),
  handled_at timestamptz not null default now()
);

-- One e-mail to one person in one run.
create table public.mail_batch (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- A batch the mail server refused: counted, never retried (the next run sends later events).
create table public.mail_batch_failure (
  batch_id uuid primary key references public.mail_batch (id) on delete cascade,
  -- A short code (the transport's error class), never an address or a message.
  code text not null check (code ~ '^[A-Za-z0-9_]{1,40}$'),
  created_at timestamptz not null default now()
);

create table public.mail_delivery (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.mail_event (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- failed: the person's step failed (a read, the claim): nothing sent, never retried.
  outcome text not null
    check (outcome in ('mailed', 'opted_out', 'not_reader', 'not_eligible', 'failed')),
  batch_id uuid references public.mail_batch (id) on delete cascade,
  created_at timestamptz not null default now(),
  check ((outcome = 'mailed') = (batch_id is not null)),
  unique (event_id, user_id)
);
create index mail_delivery_batch_idx on public.mail_delivery (batch_id);

do $$
declare
  v_table text;
begin
  foreach v_table in array array['mail_event', 'mail_event_handled', 'mail_batch',
    'mail_batch_failure', 'mail_delivery']
  loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', v_table);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', v_table);
    execute format('alter table public.%1$s enable row level security', v_table);
    execute format('create policy second_factor on public.%1$s as restrictive for all
      to authenticated using ((select public.require_aal2()))
      with check ((select public.require_aal2()))', v_table);
    -- No permissive policy: no account reads or writes it.
    execute format('revoke all on public.%1$s from anon, authenticated, service_role', v_table);
    -- The outbox is written by the triggers alone: the service role reads it and records the
    -- handling, never queues an event.
    if v_table = 'mail_event' then
      execute format('grant select on public.%1$s to service_role', v_table);
    else
      execute format('grant select, insert on public.%1$s to service_role', v_table);
    end if;
  end loop;
end;
$$;

-- What each person opts out of, by kind (R97). A preference: updated in place by its person.
alter table public.person_preference
  add column mail_opt_out public.mail_event_kind[] not null default '{}'
    check (array_position(mail_opt_out, null) is null);
grant update (mail_opt_out) on public.person_preference to authenticated;

-- Writing the events -------------------------------------------------------------------------

/** The design office a register entry is assigned to now, or null (ours, or nobody's). */
create function public.mail_entry_party(p_entry_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select a.party_id from (
    select r.party_id from public.register_entry_party r
    where r.entry_id = p_entry_id order by r.seq desc limit 1
  ) a join public.party y on y.id = a.party_id
  where y.kind <> 'internal';
$$;

/** Whether an account acts as a member, not withdrawn, of an office other than ours. */
create function public.mail_office_member(p_party_id uuid, p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.party_member m join public.party y on y.id = m.party_id
    where m.party_id = p_party_id and m.user_id = p_user_id and m.revoked_at is null
      and y.kind <> 'internal'
  );
$$;

create function public.mail_event_write(
  p_project_id uuid, p_kind public.mail_event_kind, p_party_id uuid, p_table text,
  p_object_id uuid, p_actor_id uuid
) returns void
language sql security definer set search_path = '' as $$
  insert into public.mail_event (project_id, kind, party_id, object_table, object_id, actor_id)
  values (p_project_id, p_kind, p_party_id, p_table, p_object_id, p_actor_id);
$$;

create function public.mail_on_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_party uuid;
begin
  case tg_table_name
  when 'party_order' then
    perform public.mail_event_write(new.project_id, 'order_sent', new.party_id, tg_table_name,
      new.id, new.author_id);
  when 'register_index_event' then
    if new.kind in ('verification_returned', 'approval_returned') then
      v_party := public.mail_entry_party(new.entry_id);
      if v_party is not null then
        perform public.mail_event_write(new.project_id, 'index_returned', v_party, tg_table_name,
          new.id, new.author_id);
      end if;
    end if;
  when 'rework_package' then
    v_party := public.mail_entry_party(new.entry_id);
    if v_party is not null then
      perform public.mail_event_write(new.project_id, 'rework_sent', v_party, tg_table_name,
        new.id, new.author_id);
    end if;
  when 'index_file' then
    v_party := public.mail_entry_party(new.entry_id);
    if v_party is not null and public.mail_office_member(v_party, new.author_id) then
      perform public.mail_event_write(new.project_id, 'index_deposited', null, tg_table_name,
        new.id, new.author_id);
    end if;
  when 'party_order_ack' then
    if public.mail_office_member(new.party_id, new.author_id) then
      perform public.mail_event_write(new.project_id, 'order_acknowledged', null, tg_table_name,
        new.id, new.author_id);
    end if;
  when 'party_order_clause' then
    if public.mail_office_member(new.party_id, new.author_id) then
      perform public.mail_event_write(new.project_id, 'clause_decided', null, tg_table_name,
        new.id, new.author_id);
    end if;
  when 'question' then
    if new.asked_by = 'contractor' then
      perform public.mail_event_write(new.project_id, 'question_asked', new.party_id,
        tg_table_name, new.id, new.author_id);
    elsif public.mail_office_member(new.party_id, new.author_id) then
      perform public.mail_event_write(new.project_id, 'party_question_asked', null,
        tg_table_name, new.id, new.author_id);
    end if;
  when 'question_event' then
    if public.mail_office_member(new.party_id, new.author_id) then
      if new.status = 'answered' then
        perform public.mail_event_write(new.project_id, 'party_question_answered', null,
          tg_table_name, new.id, new.author_id);
      end if;
    else
      perform public.mail_event_write(new.project_id,
        case new.status when 'answered' then 'question_answered'::public.mail_event_kind
          else 'question_closed'::public.mail_event_kind end,
        new.party_id, tg_table_name, new.id, new.author_id);
    end if;
  end case;
  return new;
end;
$$;

do $$
declare
  v_table text;
begin
  foreach v_table in array array['party_order', 'register_index_event', 'rework_package',
    'index_file', 'party_order_ack', 'party_order_clause', 'question', 'question_event']
  loop
    execute format('create trigger %1$s_mail after insert on public.%1$s
      for each row execute function public.mail_on_insert()', v_table);
  end loop;
end;
$$;

-- Reading them, for the command only ----------------------------------------------------------

/**
 * Events taken too late to be worth an e-mail (the timer stopped, or the events were turned off),
 * handled as expired in one statement, so that a backlog never holds the fresh ones back (of one
 * project: tests).
 */
create function public.mail_events_expire(p_before timestamptz, p_project_id uuid default null)
returns integer
language sql security definer set search_path = '' as $$
  with done as (
    insert into public.mail_event_handled (event_id, outcome)
    select e.id, 'expired' from public.mail_event e
    where e.created_at < p_before
      and (p_project_id is null or e.project_id = p_project_id)
      and not exists (select 1 from public.mail_event_handled h where h.event_id = e.id)
    on conflict (event_id) do nothing
    returning 1
  )
  select count(*)::integer from done;
$$;

/** Events older than the window and not handled yet, oldest first (of one project: tests). */
create function public.mail_events_due(
  p_before timestamptz, p_limit integer, p_project_id uuid default null
) returns setof public.mail_event
language sql stable security definer set search_path = '' as $$
  select e.* from public.mail_event e
  where e.created_at < p_before
    and (p_project_id is null or e.project_id = p_project_id)
    and not exists (select 1 from public.mail_event_handled h where h.event_id = e.id)
  order by e.seq
  limit least(greatest(p_limit, 1), 1000);
$$;

/**
 * Who may receive an event, before each person's own read is checked: the office's members not
 * withdrawn, or our side (the project's owner, its members with a role and the members of our own
 * party, never an account that is or was a member of an office). Never the actor.
 */
create function public.mail_event_candidates(p_event_id uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  with e as (select * from public.mail_event where id = p_event_id)
  select distinct m.user_id
  from e join public.party_member m
    on m.project_id = e.project_id and m.party_id = e.party_id and m.revoked_at is null
  where e.party_id is not null and m.user_id is distinct from e.actor_id
  union
  select u.user_id
  from e cross join lateral (
    select pm.user_id from public.project_member pm where pm.project_id = e.project_id
    union select p.owner_id from public.project p where p.id = e.project_id
    union select m.user_id from public.party_member m join public.party y on y.id = m.party_id
      where m.project_id = e.project_id and y.kind = 'internal' and m.revoked_at is null
  ) u
  where e.party_id is null and u.user_id is not null and u.user_id is distinct from e.actor_id
    and not exists (
      select 1 from public.party_member x join public.party y on y.id = x.party_id
      where x.project_id = e.project_id and x.user_id = u.user_id and y.kind <> 'internal');
$$;

revoke execute on function public.mail_kind_to_us, public.mail_entry_party,
  public.mail_office_member, public.mail_event_write, public.mail_on_insert,
  public.mail_events_expire, public.mail_events_due, public.mail_event_candidates
  from public, anon, authenticated, service_role;
grant execute on function public.mail_events_expire, public.mail_events_due,
  public.mail_event_candidates to service_role;
