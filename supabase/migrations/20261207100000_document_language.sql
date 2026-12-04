-- R16 (step 62 of docs/PLAN-v3.md): pieces in English. Each document has its own full-text
-- configuration, `french` or `english`, detected at import (src/lib/specification/language.ts) and
-- correctable by a person. Fragments stay insert-only: each one carries a vector in each
-- configuration, and a search reads the one of its document, so a correction rewrites no fragment.

-- 1. The language of a document's text. Comment sources keep the default; only the language of a
-- piece's fragments is ever read.
create type public.document_language as enum ('french', 'english');
alter table public.document
  add column language public.document_language not null default 'french';

alter table public.fragment
  add column search_english tsvector
    generated always as (to_tsvector('english'::regconfig, text)) stored;
create index fragment_search_english_idx on public.fragment using gin (search_english);

-- 2. The import names the detected language. Same body as 20261205130000_contract_intake.sql,
-- plus p_language; still security invoker, the insert policies decide who imports.
drop function public.import_specification(uuid, text, text, text, jsonb, public.piece_kind, text,
  date, uuid[], integer, jsonb, uuid);
create function public.import_specification(
  p_project_id uuid,
  p_file_name text,
  p_sha256 text,
  p_storage_path text,
  p_fragments jsonb,
  p_piece_kind public.piece_kind default 'cctp',
  p_piece_kind_label text default null,
  p_effective_on date default null,
  p_work_package_ids uuid[] default '{}',
  p_source_entry_count integer default null,
  p_skipped_entries jsonb default '[]',
  p_superseded_by uuid default null,
  p_language public.document_language default 'french'
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_document_id uuid;
  v_work_package_id uuid;
begin
  if p_piece_kind = 'change_order' then
    raise exception 'change orders are imported from R35' using errcode = 'invalid_parameter_value';
  end if;
  perform set_config('axiomrivet.effective_on', coalesce(p_effective_on::text, ''), true);
  perform set_config('axiomrivet.superseded_by', coalesce(p_superseded_by::text, ''), true);
  insert into public.document (project_id, type, file_name, sha256, storage_path, piece_kind,
    piece_kind_label, phase, source_entry_count, skipped_entries, language)
  values (p_project_id, 'specification', p_file_name, p_sha256, p_storage_path, p_piece_kind,
    p_piece_kind_label, 'contract', p_source_entry_count, coalesce(p_skipped_entries, '[]'),
    coalesce(p_language, 'french'))
  returning id into v_document_id;
  perform set_config('axiomrivet.effective_on', '', true);
  perform set_config('axiomrivet.superseded_by', '', true);
  insert into public.fragment (project_id, document_id, ordinal, section_path, article, page, text,
    phase, sheet, row_number, cell)
  select p_project_id, v_document_id, f.ordinal, coalesce(f.section_path, '{}'), f.article,
    f.page, f.text, 'contract', f.sheet, f.row_number, f.cell
  from jsonb_to_recordset(p_fragments) as f(ordinal integer, section_path text[], article text,
    page integer, text text, sheet text, row_number integer, cell text);
  -- The link function checks the role and, by its composite keys, the project of each package.
  foreach v_work_package_id in array coalesce(p_work_package_ids, '{}') loop
    perform public.link_document_work_package(v_document_id, v_work_package_id);
  end loop;
  return v_document_id;
end;
$$;
revoke execute on function public.import_specification from public, anon;
grant execute on function public.import_specification to authenticated;

-- 3. A person corrects a detected language: the same roles as the other baseline decisions, and an
-- event in the audit trail. Only this function writes the column.
create function public.set_document_language(
  p_document_id uuid, p_language public.document_language
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
begin
  perform public.require_aal2();
  select d.project_id into v_project_id from public.document d where d.id = p_document_id;
  perform public.require_role(v_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  if p_language is null then
    raise exception 'a document has a language' using errcode = 'invalid_parameter_value';
  end if;
  update public.document set language = p_language where id = p_document_id;
end;
$$;
revoke execute on function public.set_document_language from public, anon;
grant execute on function public.set_document_language to authenticated;

create trigger audit_language after update of language on public.document
for each row when (old.language is distinct from new.language)
execute function public.audit_row();

-- 4. Search: a fragment matches the query in its own document's configuration. The comment's
-- words are read once per configuration; each fragment is matched and ranked in its own.
drop function public.search_fragments(uuid, text, text[], integer);
create function public.search_fragments(
  p_project_id uuid,
  p_query text,
  p_articles text[] default '{}',
  p_limit integer default 8
) returns table (
  id uuid, section_path text[], article text, page integer, text text, rank real, quoted boolean,
  piece_kind public.piece_kind, sheet text, row_number integer
)
language sql stable security invoker set search_path = '' as $$
  with terms as (
    select
      (select to_tsquery('french'::regconfig, string_agg(quote_literal(lexeme), ' | '))
        from unnest(to_tsvector('french'::regconfig, left(p_query, 5000)))) as fr,
      (select to_tsquery('english'::regconfig, string_agg(quote_literal(lexeme), ' | '))
        from unnest(to_tsvector('english'::regconfig, left(p_query, 5000)))) as en
  ),
  ranked as (
    select f.id, f.section_path, f.article, f.page, f.text,
      case d.language when 'english' then ts_rank_cd(f.search_english, terms.en)
        else ts_rank_cd(f.search, terms.fr) end as rank,
      false as quoted, f.document_id, f.ordinal
    from public.fragment f
    join public.document d on d.id = f.document_id
    cross join terms
    where f.project_id = p_project_id
      and ((d.language = 'french' and f.search @@ terms.fr)
        or (d.language = 'english' and f.search_english @@ terms.en))
    order by rank desc, f.document_id, f.ordinal
    limit least(greatest(p_limit, 1), 20)
  ),
  quoted as (
    select f.id, f.section_path, f.article, f.page, f.text, 1::real as rank, true as quoted,
      f.document_id, f.ordinal
    from public.fragment f
    where f.project_id = p_project_id
      and exists (
        select 1 from unnest(p_articles) as a(number)
        where f.article = a.number or starts_with(f.article, a.number || '.')
      )
    order by f.document_id, f.ordinal
    limit 20
  )
  select distinct on (u.id) u.id, u.section_path, u.article, u.page, u.text, u.rank, u.quoted,
    d.piece_kind, f.sheet, f.row_number
  from (select * from quoted union all select * from ranked) as u
  join public.fragment f on f.id = u.id
  join public.document d on d.id = u.document_id
  order by u.id, u.quoted desc;
$$;
revoke execute on function public.search_fragments from public, anon;
grant execute on function public.search_fragments to authenticated;

-- The search screen (R9): the same body as 20261205160000_search_screen.sql but for the query,
-- read in both configurations, each fragment matched and ranked in its document's own.
create or replace function public.search_project_fragments(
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
      where l.document_id = d.id order by l.work_package_id)
  from public.fragment f
  join public.document d on d.id = f.document_id and d.project_id = f.project_id
  cross join terms
  left join current_baseline cb on cb.document_id = d.id
  where f.project_id = p_project_id
    and ((d.language = 'french' and numnode(terms.fr) > 0 and f.search @@ terms.fr)
      or (d.language = 'english' and numnode(terms.en) > 0 and f.search_english @@ terms.en))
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
