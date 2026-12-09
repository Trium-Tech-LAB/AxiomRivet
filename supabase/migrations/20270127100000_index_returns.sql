-- Audit lot 4b, part 2 (finding J11): several returned files for one index.
--
-- Part 1 let one file be the return of several documents. This part lets one index of a document
-- be returned by several files: each reviewer sends its own sheet or its own annotated copy, and
-- a late one arrives after the others. Until now the second file was refused.
--
-- What an index's returns say together (maintainer's choice, 2026-12-09): the file received
-- last decides, even when an earlier file refused the index. Received last is the latest date
-- of return (the day a file was attached when it has none), then the file attached last. The
-- files returned before it stay listed with their codes, and their remarks stay the entry's.
--
-- The register's state names that deciding return (`return_id`, `return_document_id`,
-- `return_code`), counts the remarks of every file of the index, and says how many files it has
-- and how many are still to send to the design office. A rework package stays one per file.

-- 1. An index takes several files; a file still attaches once to an index. ---------------------

alter table public.review_return drop constraint review_return_submission_id_key;

/**
 * A file is returned for an index the register still holds open: the entry's current index, once
 * deposited. Until now the single return of an index closed it; with several files per index, a
 * file attached to an index the entry has left would bring remarks no screen of the register
 * lists and no package sends. It is refused; an index the register never drafted (a chain
 * imported from before the register) takes its returns as before.
 * The entry's row is locked: a file is attached before or after a package is sent or the next
 * index deposited, never in between.
 */
create or replace function public.review_return_after_deposit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_entry uuid;
  v_revision text;
  v_drafted boolean;
  v_deposited boolean;
  v_current text;
begin
  select e.id, s.revision into v_entry, v_revision
  from public.submission s
  join public.register_entry e on e.project_id = s.project_id and e.code = s.document_code
  where s.id = new.submission_id
  for no key update of e;
  if v_entry is null then
    return new;
  end if;
  select bool_or(v.kind = 'drafted'), bool_or(v.kind = 'deposited')
  into v_drafted, v_deposited
  from public.register_index_event v
  where v.entry_id = v_entry and v.index_label = v_revision;
  if v_drafted and not v_deposited then
    raise exception 'index of submission % is not deposited yet', new.submission_id
      using errcode = 'AR005';
  end if;
  select v.index_label into v_current from public.register_index_event v
  where v.entry_id = v_entry and v.kind = 'drafted' order by v.seq desc limit 1;
  if v_drafted and v_current is distinct from v_revision then
    raise exception 'index % is no longer the current index of its entry: it takes no more return',
      v_revision using errcode = 'AR005';
  end if;
  return new;
end;
$$;

-- A package names the index it asks to rework: the design office reads together the packages of
-- the files returned for one index.
alter table public.rework_package add column index_label text
  check (index_label is null or public.clean_label(index_label, 50));
-- A package sent before this migration takes the index its file returned for the entry. Left
-- without one, it was read apart from the package of a file that arrives later for the same
-- index, and that later package alone was shown to the design office. Null stays only on a
-- package whose file no longer reads as a return of its entry.
alter table public.rework_package disable trigger rework_package_refuse_update;
update public.rework_package p set index_label = s.revision
from public.register_entry e, public.review_return r, public.submission s
where p.index_label is null and e.id = p.entry_id
  and r.document_id = p.return_document_id and s.id = r.submission_id
  and s.project_id = e.project_id and s.document_code = e.code
  and public.clean_label(s.revision, 50);
alter table public.rework_package enable trigger rework_package_refuse_update;

-- 2. The register: the state of an index is the state of all its returned files. ---------------

create or replace view public.register_entry_state with (security_invoker = true) as
with cur as (
  select e.*, d.index_label, last.kind as last_event, dep.occurred_on as deposited_on,
    ret.id as return_id, ret.document_id as return_document_id, ret.review_code as return_code,
    ret.meaning as return_meaning,
    coalesce(srt.to_sort, 0) as to_sort, coalesce(srt.rework, 0) as rework,
    ret.submission_id as return_submission_id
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
  -- The return that decides for the current index: an index may be returned by several files
  -- (one per reviewer), and the file received last is the one read. When its code is not read,
  -- the index waits for that code, whatever the earlier files said.
  left join lateral (
    select r.id, r.document_id, r.submission_id, k.code as review_code, k.meaning
    from public.submission s
    join public.review_return r on r.submission_id = s.id
    left join lateral (
      select c.code from public.review_return_code c
      where c.return_id = r.id order by c.seq desc limit 1
    ) entered on true
    cross join lateral (
      select coalesce(entered.code, r.review_code) as code,
        public.review_code_meaning_of(e.project_id, coalesce(entered.code, r.review_code))
          as meaning
    ) k
    where s.project_id = e.project_id and s.document_code = e.code and s.revision = d.index_label
    order by coalesce(r.returned_on, (r.created_at at time zone 'UTC')::date) desc,
      r.created_at desc, r.id desc
    limit 1
  ) ret on true
  left join lateral (
    select count(*) filter (where x.action = 'to_sort') as to_sort,
      -- A remark that names a document the file is not attached to is never sent to the design
      -- office: sorted as rework, it opens no new index here.
      count(*) filter (where x.action = 'rework' and m.about) as rework
    from public.return_remark m
    join public.remark_sort_state x on x.comment_id = m.comment_id
    -- The remarks of every file returned for the index.
    where m.submission_id = ret.submission_id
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
  rw.rework as open_rework,
  -- The return of the current index: its file may be the return of other documents too.
  s.return_id,
  -- The files returned for the current index, and those whose remarks to rework are not sent.
  coalesce(files.returns, 0) as return_count,
  coalesce(files.to_send, 0) as returns_to_send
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
  -- Of the latest index, the return that decides (the file received last, as above).
  order by char_length(x.revision) desc, x.revision collate "C" desc,
    coalesce(r.returned_on, (r.created_at at time zone 'UTC')::date) desc,
    r.created_at desc, r.id desc
  limit 1
) latest on true
left join lateral (
  select x.id as submission_id from public.submission x
  join public.review_return r on r.submission_id = x.id
  where x.project_id = s.project_id and x.document_code = s.code
  order by char_length(x.revision) desc, x.revision collate "C" desc limit 1
) returned on true
left join lateral (
  select count(*) as rework from public.return_remark m
  join public.remark_sort_state x on x.comment_id = m.comment_id
  where m.submission_id = returned.submission_id and m.about and x.action = 'rework'
) rw on true
left join lateral (
  select r.status, r.reason, r.created_by from public.register_status_record r
  where r.entry_id = s.id order by r.seq desc limit 1
) rec on true
left join lateral (
  select p.position, p.reason, p.created_by from public.register_pin p
  where p.entry_id = s.id order by p.seq desc limit 1
) pin on true
left join lateral (
  select count(*)::integer as returns,
    (count(*) filter (where not exists (
      select 1 from public.rework_package k
      where k.entry_id = s.id and k.return_document_id = r.document_id
    )))::integer as to_send
  from public.review_return r where r.submission_id = s.return_submission_id
) files on true;

-- One package per file returned for the index (audit lot 4b, part 2).
create or replace function public.send_rework_package(p_entry_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry public.register_entry;
  v_state public.register_entry_state;
  v_return record;
  v_package uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('register_entry', p_entry_id);
  select * into v_entry from public.register_entry e where e.id = p_entry_id;
  perform public.require_role(v_entry.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  perform public.lock_project_access(v_entry.project_id);
  perform 1 from public.register_entry e where e.id = p_entry_id for no key update;
  if coalesce((
    select y.kind = 'internal' from public.register_entry_party r
    join public.party y on y.id = r.party_id
    where r.entry_id = p_entry_id order by r.seq desc limit 1
  ), true) then
    raise exception 'this entry is produced by the contractor' using errcode = 'AR030';
  end if;
  select * into v_state from public.register_entry_state s where s.entry_id = p_entry_id;
  if not (v_state.step = 'drafting' and v_state.next_index) or v_state.returns_to_send = 0 then
    raise exception 'entry % has no sorted return to send', p_entry_id using errcode = 'AR005';
  end if;
  -- One package per file returned for the index, each with the remarks that file's return holds:
  -- the decisions on a file's remarks freeze with its package (decide_remark_impact). A file
  -- that arrives after the others were sent gets its own package once it is sorted.
  for v_return in
    select r.id, r.document_id from public.review_return r
    where r.submission_id = (
        select d.submission_id from public.review_return d where d.id = v_state.return_id)
      and not exists (
        select 1 from public.rework_package k
        where k.entry_id = p_entry_id and k.return_document_id = r.document_id)
    order by r.created_at, r.id
  loop
    insert into public.rework_package (project_id, entry_id, return_document_id, index_label,
      author_id)
    values (v_entry.project_id, p_entry_id, v_return.document_id, v_state.index_label, auth.uid())
    returning id into v_package;
    v_id := coalesce(v_id, v_package);
    insert into public.rework_package_remark (project_id, entry_id, package_id, comment_id)
    select v_entry.project_id, p_entry_id, v_package, c.id
    from public.return_remark m
    join public.comment c on c.id = m.comment_id
    where m.return_id = v_return.id and m.about
      and (c.work_package_id is null or c.work_package_id = v_entry.work_package_id)
      and (
        select s.action from public.remark_sort s
        where s.comment_id = c.id and s.origin = 'human' order by s.seq desc limit 1
      ) = 'rework';
    insert into public.rework_package_impact (project_id, entry_id, package_id, comment_id,
      link_id, link_kind, impacted_entry_id)
    select v_entry.project_id, p_entry_id, v_package, d.comment_id, d.link_id, l.kind,
      d.impacted_entry_id
    from (
      select distinct on (i.comment_id, i.link_id) i.comment_id, i.link_id, i.impacted_entry_id,
        i.kept
      from public.remark_impact i
      join public.rework_package_remark r
        on r.package_id = v_package and r.comment_id = i.comment_id
      where i.entry_id = p_entry_id
      order by i.comment_id, i.link_id, i.seq desc
    ) d
    join public.entry_link l on l.id = d.link_id
    where d.kept
      and not exists (select 1 from public.entry_link_withdrawal w where w.link_id = d.link_id);
  end loop;
  -- The first package sent by this act; the others are read with it, by their index.
  return v_id;
end;
$$;

-- The code is entered on the file that keeps the index waiting (audit lot 4b, part 2).
create or replace function public.record_return_code(p_entry_id uuid, p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry public.register_entry;
  v_step text;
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
  -- The return that keeps the index waiting: the file received last, whose code is not read.
  select s.step, s.return_id into v_step, v_return
  from public.register_entry_state s where s.entry_id = p_entry_id;
  if v_step is distinct from 'code' then
    raise exception 'entry % does not wait for a review code', p_entry_id using errcode = 'AR005';
  end if;
  select r.review_code into v_imported from public.review_return r where r.id = v_return;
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

-- Every file returned for the index is sent before the next index is deposited.
create or replace function public.deposit_index_file(p_entry_id uuid, p_index text, p_file_name text, p_sha256 text, p_byte_size bigint, p_declared_hours numeric default null::numeric)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project uuid;
  v_entry public.register_entry;
  v_state public.register_entry_state;
  v_index text := btrim(p_index);
  v_event uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  v_project := public.require_entry_office(p_entry_id);
  perform public.lock_project_access(v_project);
  select * into v_entry from public.register_entry e where e.id = p_entry_id for no key update;
  select * into v_state from public.register_entry_state s where s.entry_id = p_entry_id;
  if v_state.step is distinct from 'drafting' then
    raise exception 'entry % is not awaiting an index', p_entry_id using errcode = 'AR005';
  end if;
  if v_state.next_index and v_state.returns_to_send > 0 then
    raise exception 'the remarks to rework of the last return are not sent yet'
      using errcode = 'AR005';
  end if;
  if v_index is null or not public.clean_label(v_index, 50) then
    raise exception 'an index is named' using errcode = 'invalid_parameter_value';
  end if;
  if exists (
    select 1 from public.submission s
    where s.project_id = v_project and s.document_code = v_entry.code and s.revision = v_index
  ) then
    raise exception 'index % of entry % was already deposited', v_index, p_entry_id
      using errcode = 'AR005';
  end if;
  if p_declared_hours is not null then
    if p_declared_hours not between 0 and 10000 or p_declared_hours <> round(p_declared_hours, 1)
    then
      raise exception 'hours between 0 and 10000, to a tenth' using errcode = 'invalid_parameter_value';
    end if;
    if not public.hours_clause_accepted(p_entry_id) then
      raise exception 'no accepted declared-hours clause on the order of entry %', p_entry_id
        using errcode = 'AR050';
    end if;
  end if;
  insert into public.register_index_event (project_id, entry_id, index_label, kind, author_id)
  values (v_project, p_entry_id, v_index, 'drafted', auth.uid())
  returning id into v_event;
  insert into public.index_file (project_id, entry_id, event_id, index_label, file_name, sha256,
    storage_path, byte_size, author_id, declared_hours)
  values (v_project, p_entry_id, v_event, v_index, btrim(p_file_name), p_sha256,
    v_project::text || '/' || p_sha256, p_byte_size, auth.uid(), p_declared_hours)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.design_office_work(p_project_id uuid)
returns table (entry_id uuid, index_label text, holder text, due boolean)
language sql
stable security definer
set search_path = ''
as $$
  select public.require_aal2();
  select s.entry_id, s.index_label,
    case when w.waiting then 'us' else s.holder end,
    s.step = 'drafting' and not w.waiting
  from public.register_entry_state s
  cross join lateral (
    select s.next_index and s.returns_to_send > 0 as waiting
  ) w
  where s.project_id = p_project_id
    and public.access_level(p_project_id) = 'external'
    and s.entry_id in (select public.readable_entries())
  order by s.code;
$$;

create or replace function public.duration_observation_rows(p_project_id uuid, p_today date)
returns setof duration_observation
language sql
stable security definer
set search_path = ''
as $$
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
      public.review_code_meaning_of(p_project_id, rr.review_code)::text as meaning,
      coalesce(st.validated, false) as validated
    from deposits dp
    join public.register_entry e on e.id = dp.entry_id and e.project_id = p_project_id
    left join public.submission s on s.project_id = p_project_id and s.document_code = e.code
      and s.revision = dp.index_label
    -- Several files may return one index: the review ends with the file received last, and
    -- reads as that file's code and its own date (none when that file is not dated: its code is
    -- never paired with the date of another reviewer's file). The code is the one the register
    -- reads: the code a person entered for the return, when one was.
    left join lateral (
      select r.id, coalesce(entered.code, r.review_code) as review_code, r.returned_on
      from public.review_return r
      left join lateral (
        select c.code from public.review_return_code c
        where c.return_id = r.id order by c.seq desc limit 1
      ) entered on true
      where r.submission_id = s.id
      order by coalesce(r.returned_on, (r.created_at at time zone 'UTC')::date) desc,
        r.created_at desc, r.id desc
      limit 1
    ) rr on true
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

