-- R10 review, finding 1: a visa comes after the deposit. attach_review_return and a direct insert on
-- review_return are open to the project's owner, so a return could be attached to an index still
-- in verification or approval, and the register would jump to the sort. When the register has an
-- entry for the code of the submission and that entry drafted the revision, the return waits for
-- its deposit. A chain without entry, or a revision the entry never drafted, stays free (v1).

create function public.review_return_after_deposit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_drafted boolean;
  v_deposited boolean;
begin
  select bool_or(v.kind = 'drafted'), bool_or(v.kind = 'deposited')
  into v_drafted, v_deposited
  from public.submission s
  join public.register_entry e on e.project_id = s.project_id and e.code = s.document_code
  join public.register_index_event v on v.entry_id = e.id and v.index_label = s.revision
  where s.id = new.submission_id;
  if v_drafted and not v_deposited then
    raise exception 'index of submission % is not deposited yet', new.submission_id
      using errcode = 'AR005';
  end if;
  return new;
end;
$$;
create trigger review_return_after_deposit before insert on public.review_return
for each row execute function public.review_return_after_deposit();
revoke execute on function public.review_return_after_deposit from public, anon, authenticated;

-- The register reads a return only once its index is deposited.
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
    select r.id, r.document_id, r.review_code from public.submission s
    join public.review_return r on r.submission_id = s.id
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
      -- A visa without remarks to rework ends the cycle of the entry.
      else 'done'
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
  select x.id, x.revision, r.id as return_id, r.review_code from public.submission x
  left join public.review_return r on r.submission_id = x.id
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
