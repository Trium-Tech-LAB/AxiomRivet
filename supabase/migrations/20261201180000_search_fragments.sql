-- Candidate fragments for one comment: full-text matches (any term of the comment, ranked), plus
-- the fragments whose article number is quoted in the comment, with their sub-articles.
-- Runs with the caller's rights: row-level security limits it to the caller's projects.
create function public.search_fragments(
  p_project_id uuid,
  p_query text,
  p_articles text[] default '{}',
  p_limit integer default 8
) returns table (
  id uuid, section_path text[], article text, page integer, text text, rank real, quoted boolean
)
language sql stable security invoker set search_path = '' as $$
  with terms as (
    select string_agg(quote_literal(lexeme), ' | ') as query
    from unnest(to_tsvector('french'::regconfig, left(p_query, 5000))) as t
  ),
  ranked as (
    select f.id, f.section_path, f.article, f.page, f.text,
      ts_rank_cd(f.search, to_tsquery('french'::regconfig, terms.query)) as rank,
      false as quoted, f.document_id, f.ordinal
    from public.fragment f, terms
    where f.project_id = p_project_id
      and terms.query is not null
      and f.search @@ to_tsquery('french'::regconfig, terms.query)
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
  select distinct on (u.id) u.id, u.section_path, u.article, u.page, u.text, u.rank, u.quoted
  from (select * from quoted union all select * from ranked) as u
  order by u.id, u.quoted desc;
$$;
grant execute on function public.search_fragments to authenticated;
