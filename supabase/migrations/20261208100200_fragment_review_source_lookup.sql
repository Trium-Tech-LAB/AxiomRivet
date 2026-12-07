-- R15: the restrictive policy on review fragments read every visible remark and reply (through
-- their own policies) once per query on the fragment table, which made each search and each read
-- of the review screen cost the size of the whole table. The same rule, written as one indexed
-- lookup per fragment that has a remark or a reply, as the access model does for citations.

drop policy fragment_review_source on public.fragment;

-- A fragment of a remark or a reply is read by who reads that remark or that reply, no one else.
create policy fragment_review_source on public.fragment as restrictive for select
  to authenticated
  using ((fragment.comment_id is null
      or exists (select 1 from public.comment c where c.id = fragment.comment_id))
    and (fragment.reply_id is null
      or exists (select 1 from public.reply r where r.id = fragment.reply_id)));
