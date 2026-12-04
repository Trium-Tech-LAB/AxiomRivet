-- R2 over release 0.6: the second factor on what the contract baseline, the bulk intake, the
-- document register and the reply sheet added (migrations 20261205*), which run after
-- 20261204150000_second_factor.sql on a new database.
--
-- 1. The restrictive `second_factor` policy on every table under row-level security that lacks
--    it: work_package, document_work_package, baseline_entry, precedence_order, precedence_rank,
--    reply_sheet_template, intake_file, register_entry, review_code_meaning,
--    register_status_record, register_pin, register_index_event, remark_sort,
--    review_sheet_mapping. A database that applied the R2 migration after them has it already.
-- 2. `perform public.require_aal2();` first in each security-definer function of 0.6 a user may
--    call. They already reach the check through require_role or owns_project, but some look a row
--    up first, so an aal1 caller could tell whether an id exists.

do $$
declare
  t record;
begin
  for t in
    select c.oid::regclass as rel from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
      and not exists (
        select 1 from pg_policies p
        where p.schemaname = 'public' and p.tablename = c.relname and p.policyname = 'second_factor'
      )
  loop
    execute format('create policy second_factor on %s as restrictive for all to authenticated '
      'using ((select public.require_aal2())) with check ((select public.require_aal2()))', t.rel);
  end loop;
end;
$$;

-- The functions are rewritten from their current definition, so their latest body is kept as is:
-- `create or replace` keeps owner and grants. Each is plpgsql; the check goes right after the
-- first `begin`, so only declarations run before it.
do $$
declare
  f record;
  v_def text;
begin
  for f in
    select p.oid, p.proname, p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = any (array[
      'create_work_package', 'rename_work_package', 'link_document_work_package',
      'set_work_package', 'record_baseline_entry', 'record_precedence_order',
      'save_reply_sheet_template', 'stage_intake', 'record_index_event', 'sort_remarks',
      'send_feedback'])
  loop
    continue when f.prosrc ~ '\mbegin\s+perform public\.require_aal2\(\);';
    v_def := regexp_replace(pg_get_functiondef(f.oid),
      '(\$function\$.*?\mbegin\M)', E'\\1\n  perform public.require_aal2();');
    execute v_def;
    if not (select p.prosrc ~ '\mbegin\s+perform public\.require_aal2\(\);'
            from pg_proc p where p.oid = f.oid) then
      raise exception 'could not put the second-factor check first in %', f.proname;
    end if;
  end loop;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosrc ~ '\mbegin\s+perform public\.require_aal2\(\);'
        and p.proname = any (array[
          'create_work_package', 'rename_work_package', 'link_document_work_package',
          'set_work_package', 'record_baseline_entry', 'record_precedence_order',
          'save_reply_sheet_template', 'stage_intake', 'record_index_event', 'sort_remarks',
          'send_feedback'])) <> 11 then
    raise exception 'a 0.6 function is missing';
  end if;
end;
$$;
