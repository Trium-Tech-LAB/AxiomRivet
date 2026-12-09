-- Audit lot 4 (J9): a return imported without its review code ended the cycle of its entry
-- without ever validating it, and the same file could not be imported again to give the code.
-- The entry now waits at the step `code`, and a person enters the code of the visa there: one
-- inserted row per entry of a code, the latest read in place of the import's.
--
-- Adversarial review (expert) before merge, fixed here: the view read the entered code through a
-- function that was planned again for each return (about 12 ms each); a code typed over one the
-- import carried bypassed the role that maps the codes of a project.

create table public.review_return_code (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  return_id uuid not null,
  code text not null check (public.clean_label(code, 50)),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (return_id, project_id) references public.review_return (id, project_id)
    on delete cascade
);
create index review_return_code_return_idx on public.review_return_code (return_id, seq);

create trigger review_return_code_refuse_update before update on public.review_return_code
for each row execute function public.refuse_update();
create trigger review_return_code_refuse_delete before delete on public.review_return_code
for each row execute function public.refuse_delete();
create trigger review_return_code_refuse_truncate before truncate
on public.review_return_code for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.review_return_code
for each row execute function public.audit_row();

alter table public.review_return_code enable row level security;
create policy second_factor on public.review_return_code as restrictive for all
  to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- Read with its return.
create policy review_return_code_select on public.review_return_code for select
  to authenticated using (return_id in (select r.id from public.review_return r));
revoke all on public.review_return_code from anon, authenticated;
grant select on public.review_return_code to authenticated;
revoke insert, update, delete, truncate on public.review_return_code from service_role;
revoke all on sequence public.review_return_code_seq_seq from anon, authenticated;

-- The review code of a return as it reads now is the latest a person entered, else the import's:
-- read in the view by a join, planned once for the query.
create or replace view public.register_entry_state with (security_invoker = true) as
with cur as (
  select e.*, d.index_label, last.kind as last_event, dep.occurred_on as deposited_on,
    ret.id as return_id, ret.document_id as return_document_id, ret.review_code as return_code,
    public.review_code_meaning_of(e.project_id, ret.review_code) as return_meaning,
    coalesce(srt.to_sort, 0) as to_sort, coalesce(srt.rework, 0) as rework
  from public.register_entry e
  -- The current index is the latest one drafted.
  left join lateral (
    select v.index_label from public.register_index_event v
    where v.entry_id = e.id and v.kind = 'drafted' order by v.seq desc limit 1
  ) d on true
  left join lateral (
    select v.kind from public.register_index_event v
    where v.entry_id = e.id and v.index_label = d.index_label order by v.seq desc limit 1
  ) last on true
  left join lateral (
    select v.occurred_on from public.register_index_event v
    where v.entry_id = e.id and v.index_label = d.index_label and v.kind = 'deposited'
    order by v.seq desc limit 1
  ) dep on true
  left join lateral (
    select r.id, r.document_id, coalesce(entered.code, r.review_code) as review_code
    from public.submission s
    join public.review_return r on r.submission_id = s.id
    left join lateral (
      select c.code from public.review_return_code c
      where c.return_id = r.id order by c.seq desc limit 1
    ) entered on true
    where s.project_id = e.project_id and s.document_code = e.code and s.revision = d.index_label
  ) ret on true
  left join lateral (
    select count(*) filter (where x.action = 'to_sort') as to_sort,
      count(*) filter (where x.action = 'rework') as rework
    from public.remark_sort_state x where x.document_id = ret.document_id
  ) srt on true
),
stepped as (
  select cur.*,
    case
      when index_label is null then 'drafting'
      when last_event in ('verification_returned', 'approval_returned') then 'drafting'
      when last_event = 'drafted' then 'verification'
      when last_event = 'verified' then 'approval'
      when last_event = 'approved' then 'deposit'
      when return_id is null then 'visa'
      when to_sort > 0 then 'sort'
      when rework > 0 or return_meaning in ('resubmit', 'refused') then 'drafting'
      -- A visa without remarks to rework ends the cycle of the entry once its code reads as
      -- accepted. A return imported without its code waits at `code` for a person to enter it.
      when return_meaning = 'accepted' then 'done'
      else 'code'
    end as step
  from cur
)
select s.id as entry_id, s.project_id, s.work_package_id, s.code, s.title, s.kind, s.planned_on,
  s.planned_source, s.created_at,
  s.index_label, s.last_event, s.step,
  case s.step
    when 'drafting' then 'design_office'
    when 'visa' then 'project_manager'
    when 'done' then null
    else 'us'
  end as holder,
  -- Drafting the index after a returned one.
  (s.step = 'drafting' and s.return_id is not null) as next_index,
  s.deposited_on, s.return_document_id, s.to_sort,
  -- The register status: the client's decision as its latest return's code states it.
  case
    when latest.id is null then 'to_do'
    when latest.return_id is null then 'in_progress'
    when public.review_code_meaning_of(s.project_id, latest.review_code) = 'accepted'
      then 'validated'
    else 'in_progress'
  end::public.register_status as derived_status,
  case
    when latest.id is null then 'no_submission'
    when latest.return_id is null then 'awaiting_return'
    when latest.review_code is null then 'no_code'
    else coalesce(public.review_code_meaning_of(s.project_id, latest.review_code)::text,
      'code_not_mapped')
  end as derived_reason,
  latest.revision as latest_revision,
  latest.review_code as latest_code,
  rec.status as recorded_status,
  rec.reason as recorded_reason,
  rec.created_by as recorded_by,
  pin.position as pinned_position,
  pin.reason as pin_reason,
  pin.created_by as pinned_by,
  -- Ranking criterion 4: rework remarks on the latest returned revision.
  rw.rework as open_rework
from stepped s
-- Natural order of indices: shorter first (B before AA, 9 before 10), then the text.
left join lateral (
  select x.id, x.revision, r.id as return_id,
    coalesce(entered.code, r.review_code) as review_code
  from public.submission x
  left join public.review_return r on r.submission_id = x.id
  left join lateral (
    select c.code from public.review_return_code c
    where c.return_id = r.id order by c.seq desc limit 1
  ) entered on true
  where x.project_id = s.project_id and x.document_code = s.code
  order by char_length(x.revision) desc, x.revision collate "C" desc limit 1
) latest on true
left join lateral (
  select r.document_id from public.submission x
  join public.review_return r on r.submission_id = x.id
  where x.project_id = s.project_id and x.document_code = s.code
  order by char_length(x.revision) desc, x.revision collate "C" desc limit 1
) returned on true
left join lateral (
  select count(*) as rework from public.remark_sort_state x
  where x.document_id = returned.document_id and x.action = 'rework'
) rw on true
left join lateral (
  select r.status, r.reason, r.created_by from public.register_status_record r
  where r.entry_id = s.id order by r.seq desc limit 1
) rec on true
left join lateral (
  select p.position, p.reason, p.created_by from public.register_pin p
  where p.entry_id = s.id order by p.seq desc limit 1
) pin on true;

/**
 * Enters the review code of the return of an entry's current index, while the entry waits for it
 * (step `code`: the return came without a code, or with one the project does not map). One of
 * ours who imports a client's return, within the entry's scope. Over a code the import carried,
 * only who maps the codes of the project (administrator, change manager): the others ask for the
 * code to be mapped.
 */
create function public.record_return_code(p_entry_id uuid, p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.register_entry;
  v_step text;
  v_index text;
  v_return uuid;
  v_imported text;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('register_entry', p_entry_id);
  select * into v_entry from public.register_entry e where e.id = p_entry_id;
  if not public.may_import(v_entry.project_id, 'client_return') then
    raise exception 'entry % not found', p_entry_id using errcode = 'insufficient_privilege';
  end if;
  if nullif(btrim(p_code), '') is null or not public.clean_label(btrim(p_code), 50) then
    raise exception 'a review code is named' using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.register_entry e where e.id = p_entry_id for no key update;
  select s.step, s.index_label into v_step, v_index
  from public.register_entry_state s where s.entry_id = p_entry_id;
  if v_step is distinct from 'code' then
    raise exception 'entry % does not wait for a review code', p_entry_id using errcode = 'AR005';
  end if;
  select r.id, r.review_code into v_return, v_imported from public.submission s
  join public.review_return r on r.submission_id = s.id
  where s.project_id = v_entry.project_id and s.document_code = v_entry.code
    and s.revision = v_index;
  if nullif(btrim(v_imported), '') is not null and not public.has_role(v_entry.project_id,
      array['administrator', 'change_manager']::public.project_role[]) then
    raise exception 'the return came with a code the project does not map: an administrator or a change manager maps it or enters another'
      using errcode = 'insufficient_privilege';
  end if;
  insert into public.review_return_code (project_id, return_id, code, author_id)
  values (v_entry.project_id, v_return, btrim(p_code), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.record_return_code from public, anon;
grant execute on function public.record_return_code to authenticated;

-- The calibrated durations read a return's code as the register does: the code a person entered
-- for a return that came without one, or with one the project does not map, counts. A return
-- entered as refused or to resubmit calls for one more cycle, as an imported one does.
create or replace function public.duration_observation_rows(p_project_id uuid, p_today date)
returns setof public.duration_observation
language sql stable security definer set search_path = '' as $$
  with deposits as (
    select distinct on (ev.entry_id, ev.index_label) ev.entry_id, ev.index_label,
      ev.occurred_on, ev.seq
    from public.register_index_event ev
    where ev.project_id = p_project_id and ev.kind = 'deposited'
    order by ev.entry_id, ev.index_label, ev.seq desc
  ),
  -- The project's states once (the view is costly per row).
  states as materialized (
    select st.entry_id,
      coalesce(st.recorded_status, st.derived_status)::text = 'validated' as validated
    from public.register_entry_state st where st.project_id = p_project_id
  ),
  d0 as (
    select dp.entry_id, dp.occurred_on, dp.seq, e.work_package_id, e.kind,
      rr.id as return_id, rr.returned_on,
      public.review_code_meaning_of(p_project_id, coalesce(entered.code, rr.review_code))::text
        as meaning,
      coalesce(st.validated, false) as validated
    from deposits dp
    join public.register_entry e on e.id = dp.entry_id and e.project_id = p_project_id
    left join public.submission s on s.project_id = p_project_id and s.document_code = e.code
      and s.revision = dp.index_label
    left join public.review_return rr on rr.submission_id = s.id
    left join lateral (
      select c.code from public.review_return_code c
      where c.return_id = rr.id order by c.seq desc limit 1
    ) entered on true
    left join states st on st.entry_id = dp.entry_id
  ),
  d as (
    select d0.*,
      lead(d0.seq) over w as next_seq,
      lead(d0.occurred_on) over w as next_on,
      -- The first accepted return, by deposit order.
      min(d0.seq) filter (where d0.meaning = 'accepted')
        over (partition by d0.entry_id) as accepted_seq,
      last_value(d0.meaning) over (w rows between unbounded preceding and unbounded following)
        as last_meaning
    from d0
    window w as (partition by d0.entry_id order by d0.seq)
  ),
  entries as (
    select d.entry_id, d.work_package_id, d.kind, bool_or(d.validated) as validated,
      min(d.occurred_on) as first_on,
      count(*)::integer as deposits,
      count(*) filter (where d.seq <= coalesce(d.accepted_seq, d.seq))::integer
        as up_to_accepted,
      max(coalesce(d.returned_on, d.occurred_on))
        filter (where d.seq <= coalesce(d.accepted_seq, d.seq)) as up_to_accepted_on,
      min(d.last_meaning) as last_meaning
    from d group by d.entry_id, d.work_package_id, d.kind
  )
  -- 1. The client's review delay.
  select 'client_review'::public.project_duration, d.work_package_id, d.kind, d.occurred_on,
    d.returned_on, d.returned_on - d.occurred_on, true, d.returned_on < d.occurred_on, d.entry_id
  from d where d.returned_on is not null
  union all
  select 'client_review', d.work_package_id, d.kind, d.occurred_on, null,
    p_today - d.occurred_on, false, false, d.entry_id
  from d where d.return_id is null and d.next_seq is null and not d.validated
    and d.occurred_on <= p_today
  union all
  -- 2. The time to reply to a return: to the next index's deposit.
  select 'reply_time', d.work_package_id, d.kind, d.returned_on, d.next_on,
    d.next_on - d.returned_on, true, d.next_on < d.returned_on, d.entry_id
  from d where d.returned_on is not null and d.next_seq is not null
  union all
  select 'reply_time', d.work_package_id, d.kind, d.returned_on, null,
    p_today - d.returned_on, false, false, d.entry_id
  from d where d.returned_on is not null and d.next_seq is null and not d.validated
    and d.meaning is distinct from 'accepted' and d.returned_on <= p_today
  union all
  -- 3. Review cycles: indices deposited up to the first accepted return (all of them when the
  -- entry was validated without one, by a person's recorded status).
  select 'review_cycles', en.work_package_id, en.kind, en.first_on, en.up_to_accepted_on,
    en.up_to_accepted, true, false, en.entry_id
  from entries en where en.validated
  union all
  -- Open: the indices so far, plus the one a refused or resubmit return calls for.
  select 'review_cycles', en.work_package_id, en.kind, en.first_on, null,
    en.deposits + case when en.last_meaning in ('resubmit', 'refused') then 1 else 0 end,
    false, false, en.entry_id
  from entries en where not en.validated;
$$;
