-- R10, from the questions R7 left open: the project manager's sheet may have a column for the
-- contract status, the second axis, written beside the technical merit and never merged with it
-- (invariant 4). The mapping accepts the key; the latest template of a project stays in force.
create or replace function public.reply_columns_valid(p_columns jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_columns) = 'object'
    and p_columns ? 'reply'
    and not exists (
      select 1 from jsonb_each(p_columns) e
      where e.key not in ('reply', 'status', 'contractStatus', 'reference', 'date', 'author')
        or jsonb_typeof(e.value) <> 'object'
        or coalesce(e.value ->> 'column', '') !~ '^[A-Z]{1,3}$'
        or char_length(btrim(coalesce(e.value ->> 'header', ''))) not between 1 and 200
    )
    and (select count(distinct e.value ->> 'column') = count(*) from jsonb_each(p_columns) e);
$$;
