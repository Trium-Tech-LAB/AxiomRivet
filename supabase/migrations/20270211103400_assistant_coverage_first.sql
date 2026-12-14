-- The assistant's full-text passages, the most distinct words of the question first.
--
-- `assistant_search` ordered the passages of a question by `ts_rank_cd` alone, unless the caller
-- asked for coverage (the verdict path). `ts_rank_cd` without normalization adds up every cover of
-- the query's words, so over a query that joins the words by OR a long section that repeats one
-- common word of the question outranks a short passage that holds every word of it. On a
-- deployment holding sections of tens of thousands of characters, the eight passages sent for a
-- question held a single one with two of its three words, while short passages held all of them.
--
-- The passages are now ordered by the number of distinct words of the question they hold, then by
-- the same rank. The path with the reverse questions (R116), which fuses two lists by their
-- ranks, is unchanged; so are the rank returned and every other caller.

drop function if exists pg_temp.patch(text, text, text, integer);
create function pg_temp.patch(p_signature text, p_old text, p_new text, p_count integer)
returns void language plpgsql as $$
declare
  v_def text := pg_get_functiondef(p_signature::regprocedure);
  v_found integer := (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old);
begin
  if v_found <> p_count then
    raise exception '%: expected % occurrences of the patched text, found %', p_signature,
      p_count, v_found;
  end if;
  execute replace(v_def, p_old, p_new);
end;
$$;

select pg_temp.patch(
  'public.assistant_search(uuid, text, public.fragment_phase[], public.piece_kind[], uuid, date, '
    || 'timestamp with time zone, integer, boolean, integer, public.search_arm[])',
  'order by case when p_by_coverage then h.matched else 0 end desc, h.rank desc,',
  'order by h.matched desc, h.rank desc,',
  1);

drop function pg_temp.patch(text, text, text, integer);
