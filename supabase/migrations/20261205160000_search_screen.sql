-- R9 (second half of step 42 of docs/PLAN-v3.md): the search screen. The same full-text column and
-- configuration as search_fragments, filtered before the limit by phase, work package, piece kind
-- and effective date. Security invoker: a row the caller cannot read is never a hit.

/**
 * Fragments of a project matching a typed query (websearch syntax: every word, "quoted phrase",
 * -excluded), best first. A piece linked to no work package is common to all of them, so it passes
 * the work package filter. The date filter keeps the contract pieces in force at that effective
 * date, as recorded now (baseline_in_force, which R35 extends to change orders); fragments of the
 * other phases have no baseline and are not filtered by it.
 */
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
  work_package_ids uuid[]
)
language sql stable security invoker set search_path = '' as $$
  with terms as (
    select websearch_to_tsquery('french'::regconfig, left(p_query, 500)) as query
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
    f.sheet, f.row_number, f.text, ts_rank_cd(f.search, terms.query), cb.effective_on,
    -- The index proposed when the file went through the bulk intake, if it did.
    (select i.piece_index from public.intake_file i
      where i.project_id = d.project_id and i.sha256 = d.sha256 and i.piece_index is not null
      order by i.seq desc limit 1),
    array(select l.work_package_id from public.document_work_package l
      where l.document_id = d.id order by l.work_package_id)
  from public.fragment f
  join public.document d on d.id = f.document_id and d.project_id = f.project_id
  cross join terms
  left join current_baseline cb on cb.document_id = d.id
  where f.project_id = p_project_id
    and numnode(terms.query) > 0
    and f.search @@ terms.query
    and (p_phase is null or f.phase = p_phase)
    and (p_piece_kind is null or d.piece_kind = p_piece_kind)
    and (p_work_package_id is null
      or exists (select 1 from public.document_work_package l
        where l.document_id = d.id and l.work_package_id = p_work_package_id)
      or not exists (select 1 from public.document_work_package l where l.document_id = d.id))
    and (p_effective_on is null or f.phase not in ('contract', 'change_order')
      or d.id in (select a.document_id from at_date a))
  order by 12 desc, d.imported_at, f.ordinal
  limit least(greatest(p_limit, 1), 100);
$$;

revoke execute on function public.search_project_fragments from public, anon;
grant execute on function public.search_project_fragments to authenticated;
