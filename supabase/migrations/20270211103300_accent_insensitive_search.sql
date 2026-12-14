-- French full-text search that ignores accents, and question words that no longer rank passages.
--
-- Two defects of the French search, found on a question asked without accents on a deployment
-- (no document content is quoted here):
--
-- 1. The configuration `french` keeps accents. "evacuation" typed without its accent is read as
--    the lexeme `evacu`, the pieces' "évacuation" as `évacu`: the question's key word matched no
--    passage. People type without accents all the time, and an OCR or an export can lose them too.
-- 2. The searches that take any word of the query (a remark's candidates, the assistant, the
--    assistant over the tender file) kept the lexemes of question words that the stop words of
--    `french` do not drop: "les" (stemmed to `le`), "quel", "quelles", "pourquoi"... Nearly every
--    French passage holds `le`, so a long passage full of "les" outranked the one passage that
--    answered. The R118 checker already set `le` aside as a function word
--    (evals/lib/retrieval/check.ts).
--
-- The fix folds the accents of the lexemes AFTER the French stemmer, never before it: the
-- stemmer's suffixes are accented ("installée" and "installation" are both `install` only when the
-- accent is there), so folding the text first would split words the search finds today.
--
-- - A French text vector (`public.search_vector_french`) holds, at each word's position, the
--   word's `french` lexeme with its accents folded and, when it differs, the lexeme of the same
--   word written without accents: "sécurité" is `secur` and `securit`, "installée" `install` and
--   `installe`, "évacuation" `evacu`. The stop words of `french` are checked on the word as
--   written, as before; a stop word written without its accent ("a" for "à") is kept, as the same
--   word typed that way was before.
-- - A query is read once per word: its `french` lexemes with their accents folded. A word typed
--   with its accents finds the first form, the same word typed without them the second:
--   "evacuation", "securite", "installee" and "coeur" find "évacuation", "sécurité", "installée"
--   and "cœur". A text that lost its accents (an OCR, an export) is found by a query written
--   without them, and by one written with them when the stem has no accented suffix.
-- - The French text of every fragment (`fragment.search`) and of every reverse question
--   (`reverse_question.search_text`) is stored that way, and every query that reads them is
--   folded: the search screen (`public.search_fold_query`), a remark's candidates, the assistant,
--   the reverse questions. The tender assistant reads the tender fragments the same way, on the
--   fly.
-- - `public.search_words(text)`: the distinct folded French lexemes of a query, one per word,
--   without those of the question words. The searches that take any word of the query use it. A
--   remark's candidates now build their query from these lexemes as they are (configuration
--   `simple`, as the assistant does): stemming them a second time turned `dimension` into `dimens`
--   and, once folded, `secur` into a stem no passage holds.
--
-- English documents are unchanged. The glossary (R115) matches its terms with `french` as before;
-- the query it rewrites is folded after. The replies library (`similar_validated_replies`) compares
-- a comment with other comments, both read on the fly with the same configuration: left as it is.
-- The vector search (Qdrant) is not concerned.
--
-- The functions are patched where they stand (pg_get_functiondef), each replaced text found the
-- stated number of times, as in 20270211101100.

-- A plain Postgres (the migration tests, a bare server) has no "extensions" schema yet.
create schema if not exists extensions;
create extension if not exists unaccent with schema extensions;
-- The helpers below run with the caller's rights: the roles that search need the schema (Supabase
-- grants it already; a plain Postgres does not).
grant usage on schema extensions to authenticated, service_role;

-- 1. Folding --------------------------------------------------------------------------------------

/** A text without its accents, by the dictionary of the extension (immutable for an index). */
create function public.search_unaccent(p_text text)
returns text
language sql immutable parallel safe strict set search_path = '' as $$
  select extensions.unaccent('extensions.unaccent'::regdictionary, p_text);
$$;

/**
 * The French text vector of the searches: at each position, the `french` lexeme of the word with
 * its accents folded, and the `french` lexeme of the word written without accents. Two lexemes
 * that are the same text are merged, with their positions and weights, by the vector's own input.
 */
create function public.search_vector_french(p_text text)
returns tsvector
language sql immutable parallel safe strict set search_path = '' as $$
  select coalesce(string_agg(
    '''' || replace(replace(public.search_unaccent(v.lexeme), '\', '\\'), '''', '''''') || ''''
      || coalesce(':' || (
        select string_agg(p.position::text || p.weight, ',' order by p.position)
        from unnest(v.positions, v.weights) as p(position, weight)
      ), ''),
    ' '), '')::tsvector
  from (
    select * from unnest(to_tsvector('french'::regconfig, p_text))
    union all
    select * from unnest(to_tsvector('french'::regconfig, public.search_unaccent(p_text)))
  ) as v;
$$;

/** A text query with the accents of its lexemes folded. */
create function public.search_fold_query(p_query tsquery)
returns tsquery
language sql immutable parallel safe strict set search_path = '' as $$
  select public.search_unaccent(p_query::text)::tsquery;
$$;

/*
 * The distinct French lexemes of a query, accents folded, one per word, without those of the
 * question words ("les", "quel", "quelles", "lequel", "où", "pourquoi", "combien", "quand",
 * "quoi"), which the stop words of `french` keep and which nearly every French passage holds. For
 * the searches that take any word of the query.
 */
create function public.search_words(p_text text)
returns text[]
language sql immutable parallel safe set search_path = '' as $$
  select array(
    select distinct public.search_unaccent(w.lexeme)
    from unnest(to_tsvector('french'::regconfig, coalesce(p_text, ''))) w
    where public.search_unaccent(w.lexeme) <> all (array['le', 'quel', 'lequel', 'laquel',
      'lesquel', 'duquel', 'auquel', 'auxquel', 'desquel', 'ou', 'combien', 'pourquoi', 'quand',
      'quoi'])
    order by 1
  );
$$;

do $$
declare
  v_function text;
begin
  foreach v_function in array array['search_unaccent', 'search_vector_french',
    'search_fold_query', 'search_words']
  loop
    execute format('revoke execute on function public.%I from public, anon, authenticated, '
      'service_role', v_function);
    execute format('grant execute on function public.%I to authenticated, service_role',
      v_function);
  end loop;
end;
$$;

-- 2. The stored text vectors ----------------------------------------------------------------------

-- Rewrites the table and its index (PostgreSQL 17); no row trigger fires.
alter table public.fragment
  alter column search set expression as (public.search_vector_french(text));

alter table public.reverse_question
  alter column search_text set expression as (case language
    when 'english' then to_tsvector('english'::regconfig, question)
    else public.search_vector_french(question) end);

-- 3. The functions --------------------------------------------------------------------------------

drop function if exists pg_temp.patch(text, text, text, integer, boolean);
create function pg_temp.patch(
  p_signature text, p_old text, p_new text, p_count integer, p_regex boolean
) returns void language plpgsql as $$
declare
  v_def text := pg_get_functiondef(p_signature::regprocedure);
  v_found integer;
begin
  if p_regex then
    v_found := regexp_count(v_def, p_old);
  else
    v_found := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
  end if;
  if v_found <> p_count then
    raise exception '%: expected % occurrences of the patched text, found %', p_signature,
      p_count, v_found;
  end if;
  execute case when p_regex then regexp_replace(v_def, p_old, p_new, 'g')
    else replace(v_def, p_old, p_new) end;
end;
$$;

-- The assistant: the French words of the question, folded, without the question words; both
-- statements (with and without the reverse questions).
select pg_temp.patch(
  'public.assistant_search(uuid, text, public.fragment_phase[], public.piece_kind[], uuid, date, '
    || 'timestamp with time zone, integer, boolean, integer, public.search_arm[])',
  $o$array\(select distinct w\.lexeme\s+from unnest\(to_tsvector\('french'::regconfig,\s+(public\.search_query_text\(left\(p_question, 2000\), p_arms\))\)\) w\s+where char_length\(w\.lexeme\) > 1\)$o$,
  $n$array(select w from unnest(public.search_words(
          \1)) w
        where char_length(w) > 1)$n$,
  2, true);

-- The assistant over the tender file: the same words, and the tender fragments folded.
select pg_temp.patch(
  'public.tender_assistant_search(uuid, text, integer, integer)',
  $o$array\(select distinct w\.lexeme\s+from unnest\(to_tsvector\('french'::regconfig, (left\(p_question, 2000\))\)\) w\s+where char_length\(w\.lexeme\) > 1\)$o$,
  $n$array(select w from unnest(public.search_words(
          \1)) w
        where char_length(w) > 1)$n$,
  1, true);
select pg_temp.patch(
  'public.tender_assistant_search(uuid, text, integer, integer)',
  $o$to_tsvector('french'::regconfig, f.text)$o$,
  $n$public.search_vector_french(f.text)$n$,
  1, false);

-- A remark's candidates: the French query from the folded words, without the question words, as
-- they are (no second stemming); both statements.
select pg_temp.patch(
  'public.search_fragments(uuid, text, text[], integer, public.search_arm[])',
  $o$\(select to_tsquery\('french'::regconfig, string_agg\(quote_literal\(lexeme\), ' \| '\)\)\s+from unnest\(to_tsvector\('french'::regconfig,\s+(public\.search_query_text\(left\(p_query, 5000\), p_arms\))\)\)\)$o$,
  $n$(select to_tsquery('simple'::regconfig, string_agg(quote_literal(lexeme), ' | '))
        from unnest(public.search_words(
          \1)) as lexeme)$n$,
  2, true);

-- The search screen: every word of the query, stemmed by `french` and rewritten by the glossary as
-- before, then folded.
select pg_temp.patch(
  'public.search_project_fragments(uuid, text, public.fragment_phase, uuid, public.piece_kind, '
    || 'date, integer, public.search_arm[])',
  $o$(public\.search_glossary_query\('french'::regconfig,\s+left\(p_query, 500\),\s+websearch_to_tsquery\('french'::regconfig, left\(p_query, 500\)\), p_arms\))$o$,
  $n$public.search_fold_query(\1)$n$,
  2, true);

drop function pg_temp.patch(text, text, text, integer, boolean);
