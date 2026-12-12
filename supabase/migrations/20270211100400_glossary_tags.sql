-- R115 after the R43 bench (R118): a glossary term found only inside an equipment tag is not
-- expanded. "CTA-01" names one unit; the tag already matches it exactly, and adding "centrale de
-- traitement d'air" to the query ranked every air handling unit above the passages about CTA-01
-- (question X05 of the R43 bench, lost under the glossary arm alone). A tag here is a word holding
-- a hyphen after a letter and a digit after it (CTA-01, VMC-R1, EI-120); a hyphenated word without
-- a digit (coupe-feu) is a word and keeps the arm.

create or replace function public.search_glossary_matches(p_text text)
returns table (language public.document_language, found text, other text)
language sql stable set search_path = '' as $$
  with active as (
    select g.language, g.term, g.equivalent
    from public.search_glossary_term g
    where not exists (
      select 1 from public.search_glossary_retirement r where r.term_id = g.id)
  ),
  sides as (
    select a.language, a.term as found, a.equivalent as other from active a
    union all
    select a.language, a.equivalent, a.term from active a
  ),
  untagged as (
    select regexp_replace(left(p_text, 5000),
      '[^[:space:]]*[[:alpha:]]-[^[:space:]]*[0-9][^[:space:]]*', ' ', 'g') as t
  ),
  text_words as (
    select l.language, public.search_glossary_words(l.language, u.t) as words
    from unnest(enum_range(null::public.document_language)) as l(language)
    cross join untagged u
  )
  select s.language, s.found, s.other
  from sides s
  join text_words w on w.language = s.language
  where cardinality(public.search_glossary_words(s.language, s.found)) > 0
    and public.search_glossary_words(s.language, s.found) <@ w.words;
$$;
