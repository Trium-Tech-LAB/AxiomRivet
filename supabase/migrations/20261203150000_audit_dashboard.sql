-- Step 26: audit trail and dashboard.
--
-- One append-only table of events, written by the database (triggers), never by the client. Each
-- row carries the hash of the previous one: sha256(prev_hash || payload). `pnpm audit:verify`
-- recomputes the chain. Users cannot write, update or delete it; nobody deletes or truncates it.
-- The service role keeps UPDATE on purpose: the chain is what detects a privileged rewrite.

create table public.audit_event (
  seq bigint generated always as identity primary key,
  project_id uuid,
  actor_id uuid,
  action text not null,
  table_name text not null,
  row_id text not null,
  snapshot_digest text,
  created_at timestamptz not null default clock_timestamp(),
  -- The exact text hashed: every field above, as JSON.
  payload text not null,
  prev_hash text not null check (prev_hash ~ '^[0-9a-f]{64}$'),
  hash text not null check (hash ~ '^[0-9a-f]{64}$')
);
create index audit_event_project_idx on public.audit_event (project_id, seq);

create function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  v_prev text;
  v_payload text;
  v_seq bigint;
  v_at timestamptz := clock_timestamp();
  v_actor uuid := coalesce(
    auth.uid(), (v_row ->> 'actor_id')::uuid, (v_row ->> 'author_id')::uuid,
    (v_row ->> 'granted_by')::uuid, (v_row ->> 'created_by')::uuid
  );
  v_row_id text := coalesce(v_row ->> 'id',
    concat_ws(':', v_row ->> 'project_id', v_row ->> 'user_id', v_row ->> 'role'));
begin
  -- One writer at a time: the chain follows the order of insertion.
  perform pg_advisory_xact_lock(726173);
  select a.hash into v_prev from public.audit_event a order by a.seq desc limit 1;
  v_prev := coalesce(v_prev, repeat('0', 64));
  v_seq := nextval(pg_get_serial_sequence('public.audit_event', 'seq'));
  v_payload := jsonb_build_object(
    'seq', v_seq,
    'project_id', v_row ->> 'project_id',
    'actor_id', v_actor,
    'action', lower(tg_op),
    'table_name', tg_table_name,
    'row_id', v_row_id,
    'snapshot_digest', coalesce(v_row ->> 'snapshot_digest', v_row ->> 'content_digest'),
    'created_at', to_char(v_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  )::text;
  insert into public.audit_event (seq, project_id, actor_id, action, table_name, row_id,
    snapshot_digest, created_at, payload, prev_hash, hash)
  overriding system value
  values (v_seq, (v_row ->> 'project_id')::uuid, v_actor, lower(tg_op), tg_table_name, v_row_id,
    coalesce(v_row ->> 'snapshot_digest', v_row ->> 'content_digest'), v_at, v_payload, v_prev,
    encode(sha256(convert_to(v_prev || v_payload, 'UTF8')), 'hex'));
  return null;
end;
$$;

create trigger audit after insert on public.requirement_version
for each row execute function public.audit_row();
create trigger audit after insert on public.rule_check
for each row execute function public.audit_row();
create trigger audit after insert on public.check_input
for each row execute function public.audit_row();
create trigger audit after insert on public.check_result
for each row execute function public.audit_row();
create trigger audit after insert on public.check_revalidation
for each row execute function public.audit_row();
create trigger audit after insert on public.revision
for each row execute function public.audit_row();
create trigger audit after insert on public.revision_transition
for each row execute function public.audit_row();
create trigger audit after insert on public.derogation
for each row execute function public.audit_row();
create trigger audit after insert or delete on public.project_member
for each row execute function public.audit_row();
create trigger audit after insert on public.assessment
for each row execute function public.audit_row();

create function public.audit_refuse_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'the audit trail is append-only' using errcode = 'insufficient_privilege';
end;
$$;
create trigger audit_event_refuse_delete before delete on public.audit_event
for each row execute function public.audit_refuse_delete();
create trigger audit_event_refuse_truncate before truncate on public.audit_event
for each statement execute function public.refuse_truncate();

-- Users read the events of their projects; nobody but the triggers inserts.
revoke all on public.audit_event from anon, authenticated;
grant select on public.audit_event to authenticated;
revoke insert, delete, truncate on public.audit_event from service_role;
alter table public.audit_event enable row level security;
create policy audit_event_select on public.audit_event for select to authenticated
  using (project_id is not null and public.is_member(project_id));

-- Dashboard: deterministic counts only, each one the size of the list it opens. Readers are the
-- members who take part in the project; an administrator manages accounts and reads no figure.
create type public.dashboard_item as (metric text, key text, item_id uuid, label text, detail text);

create function public.dashboard_items(p_project_id uuid)
returns setof public.dashboard_item
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_role(p_project_id, array['management', 'change_manager',
    'compliance_officer', 'producer', 'checker', 'approver']::public.project_role[]);
  return query
  -- Remarks by the contract signal of their current assessment.
  select 'remarks_by_signal', coalesce(a.contract_status::text, 'not_assessed'), c.id,
    left(c.original_text, 200), coalesce(a.technical_merit::text, '')
  from public.comment c
  left join public.current_assessment a on a.comment_id = c.id
  where c.project_id = p_project_id
  union all
  -- Checks by state and assurance, as they stand now (to_revalidate included).
  select 'checks_by_state', s.state || '/' || coalesce(s.assurance::text, 'none'), s.check_id,
    s.object_label, s.rule::text
  from public.checks_as_of(p_project_id, now()) s
  union all
  -- Revisions by workflow stage.
  select 'revisions_by_stage', st.stage::text, r.id, r.label, ''
  from public.revision r join public.revision_stage st on st.revision_id = r.id
  where r.project_id = p_project_id
  union all
  -- Items to revalidate.
  select 'to_revalidate', 'check', s.check_id, s.object_label, s.revalidation_reason
  from public.checks_as_of(p_project_id, now()) s
  where s.state = 'to_revalidate';
end;
$$;

-- The figures, counted from the base tables on their own (not from the lists), so that the test
-- comparing them with the lists checks two computations.
create function public.dashboard_counts(p_project_id uuid)
returns table (metric text, key text, count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_role(p_project_id, array['management', 'change_manager',
    'compliance_officer', 'producer', 'checker', 'approver']::public.project_role[]);
  return query
  select 'remarks_by_signal', coalesce(x.contract_status::text, 'not_assessed'), count(*)
  from public.comment c
  left join lateral (
    select a.contract_status from public.assessment a where a.comment_id = c.id
    order by a.seq desc limit 1
  ) x on true
  where c.project_id = p_project_id
  group by 2
  union all
  select 'checks_by_state', y.state || '/' || coalesce(y.assurance::text, 'none'), count(*)
  from (
    select case when exists (
        select 1 from public.check_revalidation v where v.result_id = r.id
      ) then 'to_revalidate' else r.state::text end as state, r.assurance
    from public.rule_check k
    left join lateral (
      select z.* from public.check_result z where z.check_id = k.id order by z.seq desc limit 1
    ) r on true
    where k.project_id = p_project_id and k.deliverable_id is not null
  ) y
  group by 2
  union all
  select 'revisions_by_stage', t.stage::text, count(*)
  from public.revision r
  join lateral (
    select q.stage from public.revision_transition q where q.revision_id = r.id
    order by q.seq desc limit 1
  ) t on true
  where r.project_id = p_project_id
  group by 2
  union all
  select 'to_revalidate', 'check', count(*)
  from public.rule_check k
  join lateral (
    select z.id from public.check_result z where z.check_id = k.id order by z.seq desc limit 1
  ) r on true
  where k.project_id = p_project_id
    and exists (select 1 from public.check_revalidation v where v.result_id = r.id)
  having count(*) > 0;
end;
$$;

revoke execute on function public.audit_row, public.audit_refuse_delete, public.dashboard_items,
  public.dashboard_counts from public, anon;
grant execute on function public.dashboard_items, public.dashboard_counts to authenticated;
