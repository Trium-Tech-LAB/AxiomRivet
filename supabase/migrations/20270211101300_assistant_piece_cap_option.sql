-- The per-piece cap on the assistant's search without the questions written per passage, behind
-- the search option `piece_cap` (20270211101200), off by default.
--
-- The text search sends the eight passages that rank best. When one long piece holds many
-- passages on a subject, they fill the eight places and the short later piece that says
-- otherwise (a site meeting minute, an accepted change order) is not sent: one side of a
-- contradiction is lost. On a set written to study it (evals/retrieval/contradictions, a
-- development set for this change since it was read to design it), the search sent both sides of
-- 21 of 32 contradictions; with the cap, 28.
--
-- With the option, a passage of one piece beyond the cap (the limit less three: five of eight)
-- comes after the passages of every other piece, and the passages added for a quoted article
-- count toward their piece's cap when the last places are chosen, the passage they quote kept: the
-- same rule as the fused statement of 20270211101100. A passage over the cap still comes when no
-- other piece has a passage to send. Without the option, the order is the one before this
-- migration, row for row. The search by coverage, the remark candidates (search_fragments) and
-- the search screen are unchanged. The rule that decides whether the option becomes a default is
-- written in evals/RETRIEVAL.md, section 12, before any measurement on its frozen set.
--
-- The function is patched where it stands, in its statement without the fusion only (the fused
-- statement holds the same texts), each replaced text found the stated number of times.

drop function if exists pg_temp.patch_plain(text, text, integer);
create function pg_temp.patch_plain(p_old text, p_new text, p_count integer)
returns void language plpgsql as $$
declare
  v_signature text := 'public.assistant_search(uuid, text, public.fragment_phase[], '
    || 'public.piece_kind[], uuid, date, timestamp with time zone, integer, boolean, integer, '
    || 'public.search_arm[])';
  v_def text := pg_get_functiondef(v_signature::regprocedure);
  v_marker text := E'    return;\n  end if;';
  v_head text;
  v_tail text;
begin
  if (length(v_def) - length(replace(v_def, v_marker, ''))) / length(v_marker) <> 1 then
    raise exception 'assistant_search: expected one statement without the fusion';
  end if;
  v_head := split_part(v_def, v_marker, 1);
  v_tail := substr(v_def, length(v_head) + 1);
  if (length(v_head) - length(replace(v_head, p_old, ''))) / length(p_old) <> p_count then
    raise exception 'assistant_search: expected the patched text % times before the fusion',
      p_count;
  end if;
  execute replace(v_head, p_old, p_new) || v_tail;
end;
$$;

-- The passages kept, each with its place within its piece; then the cap in the order.
select pg_temp.patch_plain(
  $o$  ranked as (
    select h.*, row_number() over (
      order by case when p_by_coverage then h.matched else 0 end desc, h.rank desc, h.imported_at,
        h.document_id, h.ordinal) as rn
    from hits h
    where h.matched >= greatest(p_min_matched, 1)
  ),$o$,
  $n$  kept as (
    select h.*, row_number() over (partition by h.document_id
        order by h.rank desc, h.imported_at, h.ordinal) as per_piece
    from hits h
    where h.matched >= greatest(p_min_matched, 1)
  ),
  ranked as (
    select h.*, row_number() over (
      order by ('piece_cap' = any(coalesce(p_arms, '{}')) and not coalesce(p_by_coverage, false)
          and h.per_piece > greatest(lim.n - 3, 1)),
        case when p_by_coverage then h.matched else 0 end desc, h.rank desc, h.imported_at,
        h.document_id, h.ordinal) as rn
    from kept h
    cross join lim
  ),$n$,
  1);

-- The last places: a piece's quoted passages and their extras count toward its cap.
select pg_temp.patch_plain(
  $o$    from ranked r cross join lim
    where r.rn <= lim.n - (select count(*) from extra)$o$,
  $n$    from (
      select r.*, row_number() over (
        order by ('piece_cap' = any(coalesce(p_arms, '{}')) and not coalesce(p_by_coverage, false)
            and not r.quoted and r.unquoted_place > greatest(lim.n - 3, 1)
              - (select count(*) from extra e where e.document_id = r.document_id)
              - (select count(distinct e.parent) from extra e where e.document_id = r.document_id)),
          r.rn) as fn
      from (
        select r.*, row_number() over (partition by r.document_id, r.quoted order by r.rn)
          as unquoted_place
        from (select r.*, exists (select 1 from extra e where e.parent = r.rn) as quoted
          from ranked r) r
      ) r
      cross join lim
    ) r cross join lim
    where r.fn <= lim.n - (select count(*) from extra)$n$,
  1);

drop function pg_temp.patch_plain(text, text, integer);
