-- R140 (docs/ROADMAP.md, "Validated memory of the job", maintainer, 2026-12-16): what the people
-- of a project already validated, beside each answer of the assistant (R43).
--
-- For a question asked to the assistant, the server lists, without a model, the items people
-- validated in the same project that share words with the question:
--   reply        a remark whose latest assessment a person validated with a reply (R47's
--                definition), matched on the remark's own text;
--   requirement  a requirement whose decision that applies today is `validated`
--                (`requirement_version_applicable`, R35), matched on its text;
--   decision     a site meeting decision (R141) whose latest version is validated and that is not
--                cancelled, matched on its text.
-- They are never sent to the model and never cited by the answer: the answer still rests only on
-- the passages of the pieces (invariant 2), and `assistant_exchange` is unchanged. The screen shows
-- them apart, as what people recorded, with the date and the author of the validation.
--
-- The state shown is today's, never the state at the question's time: bitemporal reading stays
-- limited to the contract baseline (CLAUDE.md). An item validated after the question was asked says
-- so on the screen (`decided_at` later than `asked_at`).
--
-- Matching, as the assistant's search does: the question's French lexemes, accents folded, one per
-- word, without the question words (`search_words`), against an item in French; the question's
-- English lexemes against an item in English (the language of the item's document). An item holds
-- at least two of the question's words (all of them when the question has fewer), ranked by the
-- share of the question's words it holds, then their number, then the latest validation. A remark
-- is read through its stored fragment vector (`fragment.comment_id`), a decision through its
-- stored vectors; a requirement's vector is computed once per call, never once per question.
--
-- Read as the caller (invoker): only exchanges, remarks, assessments, requirements, fragments and
-- decisions its policies let it read, and only for an internal account (an external account may
-- read its own preset exchanges, never this). A remark's assessments are all readable or none; a
-- decision is read whole or not at all (R141); a requirement whose source passage the caller does
-- not read is left out, never shown without its piece.

create function public.project_memory(p_exchange_ids uuid[], p_per_kind integer default 5)
returns table (
  exchange_id uuid, kind text, item_id uuid, text text, context text, document_id uuid,
  meeting_on date, status text, decided_by uuid, decided_at timestamptz, matched integer,
  coverage real, total integer
)
language sql stable security invoker set search_path = '' as $$
  with ex as materialized (
    select x.id, x.project_id, x.question,
      array(select w from unnest(public.search_words(x.question)) w
        where char_length(w) > 1) as fr,
      array(select distinct w.lexeme
        from unnest(to_tsvector('english'::regconfig, x.question)) w
        where char_length(w.lexeme) > 1) as en
    from public.assistant_exchange x
    where x.id = any (p_exchange_ids[1:20]) and x.kind = 'question'
      and public.access_level(x.project_id) in ('full', 'limited')
  ),
  q as materialized (
    select e.*,
      least(2, cardinality(e.fr)) as fr_min, least(2, cardinality(e.en)) as en_min,
      case when cardinality(e.fr) > 0 then to_tsquery('simple'::regconfig, array_to_string(
        array(select quote_literal(w) from unnest(e.fr) w), ' | ')) end as fr_query,
      case when cardinality(e.en) > 0 then to_tsquery('simple'::regconfig, array_to_string(
        array(select quote_literal(w) from unnest(e.en) w), ' | ')) end as en_query
    from ex e
  ),
  -- Replies: the remark's stored fragment, read in its document's language.
  replies as (
    select q.id as exchange_id, 'reply'::text as kind, c.id as item_id,
      a.proposed_reply as text, c.original_text as context, c.document_id,
      null::date as meeting_on, null::text as status, a.author_id as decided_by,
      a.created_at as decided_at,
      cardinality(array(
        select unnest(tsvector_to_array(case d.language when 'english' then f.search_english
          else f.search end))
        intersect
        select unnest(case d.language when 'english' then q.en else q.fr end)))::integer
        as matched,
      case d.language when 'english' then cardinality(q.en) else cardinality(q.fr) end as words,
      case d.language when 'english' then q.en_min else q.fr_min end as needed
    from q
    join public.fragment f on f.project_id = q.project_id and f.comment_id is not null
    join public.comment c on c.id = f.comment_id
    join public.document d on d.id = c.document_id
    join lateral (
      select a.* from public.assessment a where a.comment_id = c.id order by a.seq desc limit 1
    ) a on true
    where a.status = 'validated' and a.origin = 'human' and btrim(a.proposed_reply) <> ''
      and case d.language when 'english' then f.search_english @@ q.en_query
        else f.search @@ q.fr_query end
  ),
  -- Requirements: the decision that applies today, validated; its vector computed once.
  requirements as materialized (
    select v.id, v.project_id, v.requirement_id, v.text, v.author_id, v.created_at, f.document_id,
      d.language,
      case d.language when 'english' then to_tsvector('english'::regconfig, v.text)
        else public.search_vector_french(v.text) end as vector
    from (
      select distinct r.requirement_id from public.requirement_version r
      where r.project_id in (select q.project_id from q)
    ) k
    cross join lateral (
      select public.requirement_version_applicable(k.requirement_id) as version_id
    ) a
    join public.requirement_version v on v.id = a.version_id
    left join public.fragment f on f.id = v.fragment_id
    left join public.document d on d.id = f.document_id
    where v.status = 'validated'
      -- A version cites its source passage: shown only when the caller reads that piece.
      and (v.fragment_id is null or f.id is not null)
  ),
  requirement_items as (
    select q.id as exchange_id, 'requirement'::text as kind, r.requirement_id as item_id,
      r.text, null::text as context, r.document_id, null::date as meeting_on,
      null::text as status, r.author_id as decided_by, r.created_at as decided_at,
      cardinality(array(
        select unnest(tsvector_to_array(r.vector))
        intersect
        select unnest(case r.language when 'english' then q.en else q.fr end)))::integer
        as matched,
      case r.language when 'english' then cardinality(q.en) else cardinality(q.fr) end as words,
      case r.language when 'english' then q.en_min else q.fr_min end as needed
    from q
    join requirements r on r.project_id = q.project_id
    where case r.language when 'english' then r.vector @@ q.en_query
      else r.vector @@ q.fr_query end
  ),
  -- Site decisions: the latest version, validated, not cancelled.
  decisions as (
    select q.id as exchange_id, 'decision'::text as kind, i.id as item_id, v.text,
      null::text as context, i.document_id, d.meeting_on,
      coalesce(s.status::text, 'open') as status, v.decided_by, v.decided_at,
      cardinality(array(
        select unnest(tsvector_to_array(case d.language when 'english' then v.search_english
          else v.search end))
        intersect
        select unnest(case d.language when 'english' then q.en else q.fr end)))::integer
        as matched,
      case d.language when 'english' then cardinality(q.en) else cardinality(q.fr) end as words,
      case d.language when 'english' then q.en_min else q.fr_min end as needed
    from q
    join public.site_decision i on i.project_id = q.project_id
    join public.document d on d.id = i.document_id
    join lateral (
      select v.* from public.site_decision_version v where v.item_id = i.id
      order by v.seq desc limit 1
    ) v on true
    left join lateral (
      select s.status from public.site_decision_status s where s.item_id = i.id
      order by s.seq desc limit 1
    ) s on true
    where v.review = 'validated' and coalesce(s.status::text, 'open') <> 'cancelled'
      and case d.language when 'english' then v.search_english @@ q.en_query
        else v.search @@ q.fr_query end
  ),
  found as (
    select x.*, (x.matched::real / nullif(x.words, 0))::real as coverage
    from (
      select * from replies
      union all select * from requirement_items
      union all select * from decisions
    ) x
    where x.needed > 0 and x.matched >= x.needed
  ),
  ranked as (
    select f.*,
      row_number() over (partition by f.exchange_id, f.kind
        order by f.coverage desc, f.matched desc, f.decided_at desc, f.item_id) as rank,
      count(*) over (partition by f.exchange_id, f.kind)::integer as total
    from found f
  )
  select r.exchange_id, r.kind, r.item_id, r.text, r.context, r.document_id, r.meeting_on,
    r.status, r.decided_by, r.decided_at, r.matched, r.coverage, r.total
  from ranked r
  where r.rank <= least(greatest(coalesce(p_per_kind, 5), 1), 10)
  order by r.exchange_id, r.kind, r.rank;
$$;
revoke execute on function public.project_memory from public, anon;
grant execute on function public.project_memory to authenticated;
