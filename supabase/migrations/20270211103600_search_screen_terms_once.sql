-- The search screen computes its query once per call, not once per passage.
--
-- `search_project_fragments` builds its text queries in a CTE `terms` that the main query reads
-- once. PostgreSQL inlines such a CTE, so the glossary rewrite (`search_glossary_query`, a
-- plpgsql function) and the accent folding ran again for each passage of the project. On a
-- deployment with the glossary arm on and some 6,700 passages, one search took 33 to 36 seconds
-- as the project's owner and hit the 8-second statement timeout of `authenticated`; with the CTE
-- materialized, the same searches took about 0.2 second. The results are unchanged: the CTE is
-- one row computed from the arguments only.

drop function if exists pg_temp.terms_once(text, integer);
create function pg_temp.terms_once(p_signature text, p_count integer)
returns void language plpgsql as $$
declare
  v_def text := pg_get_functiondef(p_signature::regprocedure);
  v_old constant text := 'with terms as (';
  v_found integer := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
begin
  if v_found <> p_count then
    raise exception '%: expected % occurrences of the patched text, found %', p_signature,
      p_count, v_found;
  end if;
  execute replace(v_def, v_old, 'with terms as materialized (');
end;
$$;

select pg_temp.terms_once(
  'public.search_project_fragments(uuid, text, public.fragment_phase, uuid, public.piece_kind, '
    || 'date, integer, public.search_arm[])',
  2);

drop function pg_temp.terms_once(text, integer);
