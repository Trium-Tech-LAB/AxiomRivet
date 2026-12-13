-- R132: confirmed examples in the classification prompt. When the model classifies a file, the
-- prompt carries up to five pieces whose kind a person chose, closest to the file by full-text
-- search on the name and the first lines: their name, their first lines, their kind. They come
-- from the documents the caller reads (row-level security decides, as for every read: a project
-- they are not a member of, a work package an external party does not read and, for an API
-- session, a project the token does not name are left out) and never from the tender file, which
-- has tables of its own. They go to the provider the deployment configured, as the file does.

/**
 * Up to five confirmed pieces closest to a file, for its classification prompt. Security invoker:
 * only what the caller reads. Kinds the model may answer only (not `other`, not a change order or
 * a reference text). The words of the name and of the first 1,000 characters are searched, any
 * of them, in the `simple` configuration (names and codes are not French nor English words). A
 * drawing has no text fragment: its name alone is searched.
 */
create function public.classification_examples(p_name text, p_text text)
returns table (file_name text, first_lines text, kind public.piece_kind)
language sql stable set search_path = '' as $$
  with words as (
    select distinct w
    from regexp_split_to_table(
      lower(coalesce(p_name, '') || ' ' || left(coalesce(p_text, ''), 1000)), '[^[:alnum:]]+') w
    where char_length(w) between 3 and 40
    limit 40
  ), query as (
    select to_tsquery('simple', string_agg(w, ' | ')) as q from words having count(*) > 0
  ), candidates as (
    select d.file_name, d.piece_kind, d.imported_at,
      coalesce(left(f.text, 300), '') as first_lines,
      -- Split as the query's words are (a code such as PLN-CVC-R1 gives its three parts); the
      -- name weighs more than the first lines, as it does for the rules.
      setweight(to_tsvector('simple',
        regexp_replace(lower(d.file_name), '[^[:alnum:]]+', ' ', 'g')), 'A')
      || setweight(to_tsvector('simple',
        regexp_replace(lower(coalesce(left(f.text, 1000), '')), '[^[:alnum:]]+', ' ', 'g')), 'B')
        as v
    from public.document d
    left join lateral (
      select x.text from public.fragment x where x.document_id = d.id
      order by x.ordinal limit 1
    ) f on true
    where d.type = 'specification'
      and d.piece_kind in ('cctp', 'ccap', 'dpgf', 'drawing', 'schedule', 'equipment_schedule',
        'technical_note', 'meeting_minutes', 'document_list')
  )
  select c.file_name, c.first_lines, c.piece_kind
  from candidates c, query
  where c.v @@ query.q
  order by ts_rank(c.v, query.q) desc, c.imported_at desc
  limit 5;
$$;
revoke execute on function public.classification_examples(text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.classification_examples(text, text) to authenticated;

-- The classification prompt with examples (src/lib/intake/prompt.ts "classify-3"): a new version
-- of the feature, not validated until a person's recorded review, like every new version.
insert into public.validation_subject (kind, key, version, enabled, rule) values
  ('feature', 'piece_classification', 3, true, null);
