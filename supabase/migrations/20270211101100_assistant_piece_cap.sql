-- Reverse questions: at most five of the eight passages the assistant sends come from one piece.
--
-- With the arm `reverse_questions`, assistant_search fuses the text hits and the question hits by
-- reciprocal rank fusion (k = 60). A passage in both lists, even at middle ranks, then outranks a
-- passage that only the text found near the top: 1/(60 + 2) alone is less than 1/(60 + 6) +
-- 1/(60 + 6). The long contract piece, whose every passage holds questions on the same subjects,
-- filled the eight places, and the short later piece that said otherwise (a site meeting minute in
-- question C12 of the R43 bench, evals/ASSISTANT.md) was no longer sent: one side of a
-- contradiction was lost. Both sides must reach the assistant for it to show the contradiction.
--
-- The fused statement now orders the passages of one piece beyond the cap (the limit less three:
-- five of eight) after the passages of every other piece, and the passages added for a quoted
-- article count toward their piece's cap when the last places are chosen, the passage they quote
-- kept. A passage over the cap still comes when no other piece has a passage to send. The search
-- without the arm, the remark candidates (search_fragments) and the search screen are unchanged.
-- Measured in evals/RETRIEVAL.md, section 11.
--
-- The function is patched where it stands, after its fused branch only (the text without the arm
-- holds the same last statement), each replaced text found the stated number of times.

drop function if exists pg_temp.patch_fused(text, text, integer);
create function pg_temp.patch_fused(p_old text, p_new text, p_count integer)
returns void language plpgsql as $$
declare
  v_signature text := 'public.assistant_search(uuid, text, public.fragment_phase[], '
    || 'public.piece_kind[], uuid, date, timestamp with time zone, integer, boolean, integer, '
    || 'public.search_arm[])';
  v_def text := pg_get_functiondef(v_signature::regprocedure);
  v_marker text := '  fused as (';
  v_head text;
  v_tail text;
begin
  if (length(v_def) - length(replace(v_def, v_marker, ''))) / length(v_marker) <> 1 then
    raise exception 'assistant_search: expected one fused statement';
  end if;
  v_head := split_part(v_def, v_marker, 1);
  v_tail := substr(v_def, length(v_head) + 1);
  if (length(v_tail) - length(replace(v_tail, p_old, ''))) / length(p_old) <> p_count then
    raise exception 'assistant_search: expected the patched text % times after the fusion',
      p_count;
  end if;
  execute v_head || replace(v_tail, p_old, p_new);
end;
$$;

-- The passages kept, each with its place within its piece; then the cap in the order.
select pg_temp.patch_fused(
  $o$  ranked as (
    select h.*, row_number() over (
      order by c.score desc, c.imported_at, c.document_id, c.ordinal) as rn
    from capped c
    join hits h on h.id = c.id
    cross join lim
    where not c.question_only or c.k <= greatest(lim.n / 2, 1)
  ),$o$,
  $n$  kept as (
    select c.*, row_number() over (partition by c.document_id
        order by c.score desc, c.imported_at, c.ordinal) as per_piece
    from capped c
    cross join lim
    where not c.question_only or c.k <= greatest(lim.n / 2, 1)
  ),
  -- A piece's passages beyond the cap come after every other piece's passages.
  ranked as (
    select h.*, c.per_piece, row_number() over (
      order by c.per_piece > greatest(lim.n - 3, 1), c.score desc, c.imported_at,
        c.document_id, c.ordinal) as rn
    from kept c
    join hits h on h.id = c.id
    cross join lim
  ),$n$,
  1);

-- The last places: the passages added for a quoted article count toward their piece's cap. The
-- passage an added one quotes always stays; the piece gives up its other passages, last first.
select pg_temp.patch_fused(
  $o$    from ranked r cross join lim
    where r.rn <= lim.n - (select count(*) from extra)$o$,
  $n$    from (
      select r.*, row_number() over (
        order by not r.quoted and r.unquoted_place > greatest(lim.n - 3, 1)
            - (select count(*) from extra e where e.document_id = r.document_id)
            - (select count(distinct e.parent) from extra e
              where e.document_id = r.document_id),
          r.rn) as fn
      from (
        select r.*, row_number() over (partition by r.document_id, r.quoted order by r.rn)
            as unquoted_place
        from (
          select r.*, exists (select 1 from extra e where e.parent = r.rn) as quoted
          from ranked r
        ) r
      ) r
      cross join lim
    ) r cross join lim
    where r.fn <= lim.n - (select count(*) from extra)$n$,
  1);

drop function pg_temp.patch_fused(text, text, integer);
