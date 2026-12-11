-- R118: a remark's candidates (search_fragments) broke ties between equal ranks by the document's
-- id, a random uuid. Two builds of the same fabricated project then kept different passages at the
-- limit, so the retrieval bench's honest and obedient indexes (evals/RETRIEVAL.md, 3.4), two
-- projects, differed by chance, and a run on one machine did not repeat on another. Ties now go to
-- the earlier imported document, as the search screen and the assistant's search already do, then
-- to the id. Within one project nothing changes but the order of equal ranks. The function is
-- patched where it stands, each replaced text found the stated number of times, never copied whole.

create function pg_temp.patch_all(p_signature text, p_old text, p_new text, p_count integer)
returns void language plpgsql as $$
declare
  v_def text := pg_get_functiondef(p_signature::regprocedure);
begin
  if (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old) <> p_count then
    raise exception '%: expected the patched text % times', p_signature, p_count;
  end if;
  execute replace(v_def, p_old, p_new);
end;
$$;

-- Without the arm `reverse_questions`: the text hits, then the quoted articles (twice: the same
-- statement stands in both branches).
select pg_temp.patch_all(
  'public.search_fragments(uuid, text, text[], integer, public.search_arm[])',
  $o$    order by rank desc, f.document_id, f.ordinal$o$,
  $n$    order by rank desc, d.imported_at, f.document_id, f.ordinal$n$,
  1);
select pg_temp.patch_all(
  'public.search_fragments(uuid, text, text[], integer, public.search_arm[])',
  $o$    order by f.document_id, f.ordinal
    limit 20$o$,
  $n$    order by (select d.imported_at from public.document d where d.id = f.document_id),
      f.document_id, f.ordinal
    limit 20$n$,
  2);

-- With the arm: the fused statement carries the import time from the eligible rows to every rank.
select pg_temp.patch_all(
  'public.search_fragments(uuid, text, text[], integer, public.search_arm[])',
  $o$    select f.id, f.document_id, f.ordinal,$o$,
  $n$    select f.id, f.document_id, d.imported_at, f.ordinal,$n$,
  1);
select pg_temp.patch_all(
  'public.search_fragments(uuid, text, text[], integer, public.search_arm[])',
  $o$e.document_id, e.ordinal)$o$,
  $n$e.imported_at, e.document_id, e.ordinal)$n$,
  2);
select pg_temp.patch_all(
  'public.search_fragments(uuid, text, text[], integer, public.search_arm[])',
  $o$    select l.id, l.document_id, l.ordinal,$o$,
  $n$    select l.id, l.document_id, l.imported_at, l.ordinal,$n$,
  1);
select pg_temp.patch_all(
  'public.search_fragments(uuid, text, text[], integer, public.search_arm[])',
  $o$    select x.id, x.document_id, x.ordinal,$o$,
  $n$    select x.id, x.document_id, x.imported_at, x.ordinal,$n$,
  1);
select pg_temp.patch_all(
  'public.search_fragments(uuid, text, text[], integer, public.search_arm[])',
  $o$fu.score desc, fu.document_id, fu.ordinal$o$,
  $n$fu.score desc, fu.imported_at, fu.document_id, fu.ordinal$n$,
  1);
select pg_temp.patch_all(
  'public.search_fragments(uuid, text, text[], integer, public.search_arm[])',
  $o$c.score desc, c.document_id, c.ordinal$o$,
  $n$c.score desc, c.imported_at, c.document_id, c.ordinal$n$,
  1);
