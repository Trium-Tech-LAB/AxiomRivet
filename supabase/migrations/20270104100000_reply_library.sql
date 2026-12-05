-- R47 (step 66 of docs/PLAN-v3.md): the library of validated replies. When a remark is reviewed,
-- the validated replies to similar remarks, from its project and from every other project the
-- caller reads, found by full-text similarity, without a model. Read as the caller (invoker): a
-- remark or an assessment the caller does not read is not a candidate, so nothing crosses the
-- scope of an external party (R11). No table: the library is the assessments already recorded.

/**
 * At most `p_limit` remarks similar to `p_comment_id`, other than it, whose latest assessment is
 * validated by a person with a reply. Similarity: the distinct words of the remark (stemmed once
 * by its document's own configuration, as the search does, never twice) that the candidate holds,
 * in the candidate's own configuration (compared as lexemes, no query is parsed); a candidate
 * shares at least two of them. Ranked by the
 * share of the remark's words held, then their number, then the remark's own project first, then
 * the most recent decision.
 */
create function public.similar_validated_replies(p_comment_id uuid, p_limit integer default 5)
returns table (
  comment_id uuid, project_id uuid, project_name text, remark text, assessment_id uuid,
  reply text, decided_at timestamptz, matched integer, coverage real
)
language sql stable security invoker set search_path = '' as $$
  with source as (
    select c.id, c.project_id, c.original_text, coalesce(d.language, 'french') as language
    from public.comment c join public.document d on d.id = c.document_id
    where c.id = p_comment_id
  ),
  words as (
    select distinct w.lexeme
    from source s, unnest(to_tsvector(s.language::text::regconfig, left(s.original_text, 5000))) w
    where char_length(w.lexeme) > 1
  ),
  total as (select count(*)::real as n from words),
  -- Validated by a person, with a reply, and still the latest assessment of its remark (a later
  -- rejection or revision removes it), in the projects the caller reads. A remark's assessments
  -- are all readable or none (one policy on project and comment), so RLS never hides the latest.
  candidates as (
    select c.id, c.project_id, c.original_text, a.id as assessment_id, a.proposed_reply,
      a.created_at,
      to_tsvector(coalesce(d.language, 'french')::text::regconfig, left(c.original_text, 5000))
        as vector
    from public.assessment a
    join public.comment c on c.id = a.comment_id
    join public.document d on d.id = c.document_id
    where a.status = 'validated' and a.origin = 'human' and btrim(a.proposed_reply) <> ''
      and a.comment_id <> p_comment_id
      and a.project_id in (select p.id from public.project p)
      and not exists (
        select 1 from public.assessment b where b.comment_id = a.comment_id and b.seq > a.seq
      )
  ),
  scored as (
    select x.*,
      (select count(*) from words w where w.lexeme = any(tsvector_to_array(x.vector)))::integer
        as matched
    from candidates x
  )
  select s.id, s.project_id, p.name, s.original_text, s.assessment_id, s.proposed_reply,
    s.created_at, s.matched, (s.matched / nullif((select n from total), 0))::real
  from scored s
  join public.project p on p.id = s.project_id
  where s.matched >= 2
  order by s.matched / nullif((select n from total), 0) desc, s.matched desc,
    (s.project_id = (select project_id from source)) desc, s.created_at desc, s.id
  limit least(greatest(coalesce(p_limit, 5), 1), 20);
$$;
revoke execute on function public.similar_validated_replies from public, anon;
grant execute on function public.similar_validated_replies to authenticated;
