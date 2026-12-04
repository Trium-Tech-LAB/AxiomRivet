-- R10 review, finding 3: the mapping of the project manager's review sheet is reused for every later
-- return, so only the roles that import returns save one, under their own name, as for the other
-- rows of the register. A saved mapping is also one the import can match: every mapped column has
-- a header, and no two fields share a column (as reply_columns_valid).
drop policy review_sheet_mapping_insert on public.review_sheet_mapping;
create policy review_sheet_mapping_insert on public.review_sheet_mapping for insert
  to authenticated with check (created_by = auth.uid()
    and public.has_role(project_id, array['change_manager', 'producer']::public.project_role[]));

create or replace function public.review_sheet_columns_valid(p_columns jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_columns) = 'object' and p_columns ? 'comment'
    and not exists (
      select 1 from jsonb_each(p_columns) e
      where e.key not in ('comment', 'reviewedDocument', 'itemMark', 'author')
        or jsonb_typeof(e.value) <> 'object'
        or coalesce(e.value ->> 'column', '') !~ '^[A-Z]{1,3}$'
        or char_length(btrim(coalesce(e.value ->> 'header', ''))) not between 1 and 200
    )
    and (select count(distinct e.value ->> 'column') = count(*) from jsonb_each(p_columns) e);
$$;
