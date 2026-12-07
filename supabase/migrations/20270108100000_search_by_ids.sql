-- The search screen in hybrid mode (maintainer, 2026-12-06): the fragments the vector index
-- proposes are read back through the same filters, columns and rights as a full-text hit, by
-- id. Invoker: row-level security decides what the caller reads, so an id of a fragment the
-- caller may not read, or of another project, returns nothing. Qdrant is never a boundary.
create function public.search_project_fragments_by_ids(
  p_project_id uuid,
  p_ids uuid[],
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
  with current_baseline as (
    select b.document_id, b.effective_on
    from public.baseline_in_force(p_project_id, '9999-12-31') b
  ),
  at_date as (
    select b.document_id from public.baseline_in_force(p_project_id, p_effective_on) b
    where p_effective_on is not null
  )
  select f.id, d.id, d.file_name, d.piece_kind, d.piece_kind_label, f.phase, f.article, f.page,
    f.sheet, f.row_number, f.text,
    -- The caller's order: the position in p_ids, best first, as a rank.
    (1.0 / array_position(p_ids, f.id))::real,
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
    and f.id = any(p_ids[1:100])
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

revoke execute on function public.search_project_fragments_by_ids from public, anon;
grant execute on function public.search_project_fragments_by_ids to authenticated;
