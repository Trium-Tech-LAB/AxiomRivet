-- Independent audit of 1.2 (2026-12-06), bug 3: a design office read its CCTP as "not in the
-- contract baseline" (search) and "in force: no" (contract screen). baseline_in_force is security
-- invoker and, by R11 decision D5, an external account reads no baseline row (the reasons are
-- ours, and no effective date is shown to an external account), so it found no piece in force.
--
-- D5 stays as decided: the baseline rows and the change-order statuses stay unreadable to an
-- external account. What it now learns, through one definer function, is which of the pieces it
-- already reads (readable_documents) are in the baseline as recorded now, whatever their
-- effective date: the piece and its kind, never a date, a reason, an author or a past state.
-- Like the assistant (R43 review, S3), an external account reads the baseline as it stands: the
-- dates asked of baseline_in_force are ignored for it, so that no date can be probed.

-- The baseline in force as R6 and R35 define it, read with the caller's rights (unchanged body
-- of baseline_in_force, now shared with the function below).
create function public.baseline_rows(
  p_project_id uuid,
  p_effective_on date,
  p_recorded_at timestamptz
) returns table (
  document_id uuid, piece_kind public.piece_kind, effective_on date, entry_id uuid,
  imported_at timestamptz
)
language sql stable security invoker set search_path = '' as $$
  select d.id, d.piece_kind, e.effective_on, e.id, d.imported_at
  from public.document d
  join lateral (
    select b.id, b.in_baseline, b.effective_on from public.baseline_entry b
    where b.document_id = d.id and b.recorded_at <= p_recorded_at
    order by b.seq desc limit 1
  ) e on true
  where d.project_id = p_project_id and e.in_baseline and e.effective_on <= p_effective_on
  union all
  select d.id, d.piece_kind, s.effective_on, s.id, d.imported_at
  from public.change_order c
  join public.document d on d.id = c.document_id
  join lateral (
    select t.id, t.status, t.effective_on from public.change_order_status_entry t
    where t.document_id = c.document_id and t.recorded_at <= p_recorded_at
    order by t.seq desc limit 1
  ) s on true
  where c.project_id = p_project_id and s.status = 'accepted'
    and s.effective_on <= p_effective_on;
$$;

-- For an external account only: the pieces it reads that are in the baseline as recorded now,
-- whatever their effective date (a date-blind reading: a piece effective later is listed now, so
-- that no date can be learnt from the day it would appear). Nothing for any other account (its
-- own rights already read the rows).
create function public.external_pieces_in_force(p_project_id uuid)
returns table (document_id uuid, piece_kind public.piece_kind, imported_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if public.access_level(p_project_id) is distinct from 'external' then
    return;
  end if;
  return query
    select r.document_id, r.piece_kind, r.imported_at
    from public.baseline_rows(p_project_id, '9999-12-31', now()) r
    where r.document_id in (select public.readable_documents());
end;
$$;

create or replace function public.baseline_in_force(
  p_project_id uuid,
  p_effective_on date default (now() at time zone 'utc')::date,
  p_recorded_at timestamptz default now()
) returns table (
  document_id uuid, piece_kind public.piece_kind, effective_on date, entry_id uuid
)
language sql stable security invoker set search_path = '' as $$
  select x.document_id, x.piece_kind, x.effective_on, x.entry_id from (
    select r.document_id, r.piece_kind, r.effective_on, r.entry_id, r.imported_at
    from public.baseline_rows(p_project_id, p_effective_on, p_recorded_at) r
    union all
    -- An external account's pieces in force, with no date and no row: only where the caller reads
    -- no baseline row of that piece (inside a definer function the rows above already hold it).
    select p.document_id, p.piece_kind, null::date, null::uuid, p.imported_at
    from public.external_pieces_in_force(p_project_id) p
    where not exists (select 1 from public.baseline_entry b where b.document_id = p.document_id)
      and not exists (
        select 1 from public.change_order_status_entry s where s.document_id = p.document_id)
  ) x
  order by x.effective_on, x.imported_at;
$$;

revoke execute on function public.baseline_rows, public.external_pieces_in_force
  from public, anon;
grant execute on function public.baseline_rows, public.external_pieces_in_force
  to authenticated;


-- The search said "not in the contract baseline" from a missing effective date, which an external
-- account is never shown (D5). It now returns whether the piece is in the baseline as recorded
-- now, beside the date the caller may read.
drop function public.search_project_fragments(uuid, text, public.fragment_phase, uuid,
  public.piece_kind, date, integer);
create function public.search_project_fragments(
  p_project_id uuid,
  p_query text,
  p_phase public.fragment_phase default null,
  p_work_package_id uuid default null,
  p_piece_kind public.piece_kind default null,
  p_effective_on date default null,
  p_limit integer default 50
) returns table (
  id uuid, document_id uuid, file_name text, piece_kind public.piece_kind,
  piece_kind_label text, phase public.fragment_phase, article text, page integer, sheet text,
  row_number integer, text text, rank real, effective_on date, piece_index text,
  work_package_ids uuid[], source_code text, source_index text, review_code text,
  source_date date, in_force boolean
)
language sql stable security invoker set search_path = '' as $$
  with terms as (
    select websearch_to_tsquery('french'::regconfig, left(p_query, 500)) as fr,
      websearch_to_tsquery('english'::regconfig, left(p_query, 500)) as en
  ),
  current_baseline as (
    select b.document_id, b.effective_on
    from public.baseline_in_force(p_project_id, '9999-12-31') b
  ),
  at_date as (
    select b.document_id from public.baseline_in_force(p_project_id, p_effective_on) b
    where p_effective_on is not null
  )
  select f.id, d.id, d.file_name, d.piece_kind, d.piece_kind_label, f.phase, f.article, f.page,
    f.sheet, f.row_number, f.text,
    case d.language when 'english' then ts_rank_cd(f.search_english, terms.en)
      else ts_rank_cd(f.search, terms.fr) end,
    cb.effective_on,
    -- The index proposed when the file went through the bulk intake, if it did.
    (select i.piece_index from public.intake_file i
      where i.project_id = d.project_id and i.sha256 = d.sha256 and i.piece_index is not null
      order by i.seq desc limit 1),
    array(select l.work_package_id from public.document_work_package l
      where l.document_id = d.id order by l.work_package_id),
    src.code, src.idx, src.review_code, src.dated_on, cb.document_id is not null
  from public.fragment f
  join public.document d on d.id = f.document_id and d.project_id = f.project_id
  cross join terms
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
    where f.phase = 'review' and (r.document_id = d.id
      or r.id = (select p.review_return_id from public.reply p where p.id = f.reply_id))
    union all
    select d.meeting_number, null, null, d.meeting_on where d.type = 'site_minutes'
    limit 1
  ) src on true
  where f.project_id = p_project_id
    and ((d.language = 'french' and numnode(terms.fr) > 0 and f.search @@ terms.fr)
      or (d.language = 'english' and numnode(terms.en) > 0 and f.search_english @@ terms.en))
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
  order by 12 desc, d.imported_at, f.ordinal
  limit least(greatest(p_limit, 1), 100);
$$;
revoke execute on function public.search_project_fragments from public, anon;
grant execute on function public.search_project_fragments to authenticated;
