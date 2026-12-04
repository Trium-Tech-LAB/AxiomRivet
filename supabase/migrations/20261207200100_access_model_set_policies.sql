-- R11, second part: every policy of the access model in set form.
--
-- The first part (20261207200000) wrote most policies with scalar predicates called on each row
-- (access_level, in_scope, can_read_document, can_read_entry). Row-level security evaluates a
-- policy on every row a statement scans, other projects' rows included, before any filter of the
-- query that is not leakproof: on a database holding many projects, a read of `assessment` or
-- `citation` ran several security-definer calls per row of the whole table and timed out. And a
-- predicate that looks its own row up by id (can_read_entry(id)) cannot see a row being inserted,
-- so an INSERT ... RETURNING of a register entry was refused.
--
-- Here each policy tests the row's own columns against sets computed once per statement (hashed
-- sub-plans): the projects the caller reads in full, those where it is limited or external, its
-- parties, its listed work packages, the documents and entries it reads outside its full projects.
-- Same meaning as the scalar predicates, which stay for the functions and Storage;
-- tests/db/access-model.test.ts compares the two on every fragment and entry.

-- 1. Sets ------------------------------------------------------------------------------------------

create function public.limited_projects() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select m.project_id from public.party_member m join public.party y on y.id = m.party_id
  where m.user_id = (select auth.uid()) and m.revoked_at is null and y.kind = 'internal'
    and not m.scope_all
    and not exists (select 1 from public.project p where p.id = m.project_id
      and p.owner_id = m.user_id);
$$;

create function public.external_projects() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select m.project_id from public.party_member m join public.party y on y.id = m.party_id
  where m.user_id = (select auth.uid()) and m.revoked_at is null and y.kind <> 'internal';
$$;

/** The projects where the caller is an internal member, full or limited (is_member as a set). */
create function public.member_projects() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select public.full_projects()
  union
  select public.limited_projects();
$$;

create function public.my_parties() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select m.party_id from public.party_member m
  where m.user_id = (select auth.uid()) and m.revoked_at is null;
$$;

/** The work packages listed for the caller, in every project where its membership is active. */
create function public.my_listed_work_packages() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select w.work_package_id from public.member_work_package w
  join public.party_member m on m.project_id = w.project_id and m.user_id = w.user_id
  where m.user_id = (select auth.uid()) and m.revoked_at is null;
$$;

/** The register entries the caller reads in the projects it does not read in full. */
create function public.readable_entries() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  with mine as (
    select m.project_id, m.party_id, y.kind,
      coalesce(array(
        select w.work_package_id from public.member_work_package w
        where w.project_id = m.project_id and w.user_id = m.user_id
      ), '{}') as packages
    from public.party_member m join public.party y on y.id = m.party_id
    where m.user_id = (select auth.uid()) and m.revoked_at is null
      and not (y.kind = 'internal' and m.scope_all)
      and not exists (
        select 1 from public.project p where p.id = m.project_id and p.owner_id = m.user_id
      )
  )
  select e.id
  from mine join public.register_entry e on e.project_id = mine.project_id
  where case
    when mine.kind = 'internal' then e.work_package_id is null
      or e.work_package_id = any (mine.packages)
    else e.work_package_id = any (mine.packages) and (
        select r.party_id from public.register_entry_party r
        where r.entry_id = e.id order by r.seq desc limit 1
      ) is not distinct from mine.party_id
  end;
$$;

-- A stored object: the project's level once, then the rows that map to the object.
create or replace function public.can_read_object(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select case
      when l.level is null then false
      when l.level = 'full' then true
      else exists (
          select 1 from public.document d
          where d.project_id = p.id and d.storage_path = p_name and public.can_read_document(d.id)
        )
        or (l.level = 'limited' and exists (
          select 1 from public.comment c
          where c.project_id = p.id and c.snapshot_path = p_name
            and public.in_scope(p.id, c.work_package_id)
            and public.can_read_document(c.document_id)
        ))
        or exists (
          select 1 from public.intake_file i
          where i.project_id = p.id and p.id::text || '/' || i.sha256 = p_name
            and public.can_read_intake(p.id, i.work_package_ids)
        )
    end
    from public.project p
    cross join lateral (select public.access_level(p.id) as level) l
    where p.id::text = (storage.foldername(p_name))[1]
  ), false);
$$;

revoke execute on function public.limited_projects, public.external_projects,
  public.member_projects, public.my_parties, public.my_listed_work_packages,
  public.readable_entries from public, anon;
grant execute on function public.limited_projects, public.external_projects,
  public.member_projects, public.my_parties, public.my_listed_work_packages,
  public.readable_entries to authenticated;

-- 2. Policies --------------------------------------------------------------------------------------
-- F = project_id in full_projects(), L = in limited_projects(), M = in member_projects() (F or L),
-- X = in external_projects(); "listed" = in my_listed_work_packages().

drop policy party_select on public.party;
create policy party_select on public.party for select to authenticated
  using (project_id in (select public.member_projects())
    or id in (select public.my_parties())
    or (kind = 'internal' and project_id in (select public.external_projects())));

drop policy party_member_select on public.party_member;
create policy party_member_select on public.party_member for select to authenticated
  using (project_id in (select public.member_projects())
    or party_id in (select public.my_parties()));

drop policy member_work_package_select on public.member_work_package;
create policy member_work_package_select on public.member_work_package for select
  to authenticated
  using (project_id in (select public.member_projects())
    or (user_id = (select auth.uid()) and project_id in (select public.external_projects())));

drop policy document_share_select on public.document_share;
create policy document_share_select on public.document_share for select to authenticated
  using (project_id in (select public.member_projects()));
drop policy register_entry_party_select on public.register_entry_party;
create policy register_entry_party_select on public.register_entry_party for select
  to authenticated using (project_id in (select public.member_projects()));

drop policy project_member_select on public.project;
create policy project_member_select on public.project for select to authenticated
  using (id in (select public.member_projects()) or id in (select public.external_projects()));

drop policy project_member_select_own on public.project_member;
create policy project_member_select_own on public.project_member for select to authenticated
  using (project_id in (select public.member_projects()));

drop policy work_package_select on public.work_package;
create policy work_package_select on public.work_package for select to authenticated
  using (project_id in (select public.member_projects())
    or id in (select public.my_listed_work_packages()));

drop policy document_member_select on public.document;
create policy document_member_select on public.document for select to authenticated
  using (project_id in (select public.full_projects())
    or id in (select public.readable_documents()));

drop policy document_work_package_select on public.document_work_package;
create policy document_work_package_select on public.document_work_package for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (document_id in (select public.readable_documents())
      and (project_id in (select public.limited_projects())
        or work_package_id in (select public.my_listed_work_packages()))));

drop policy baseline_entry_select on public.baseline_entry;
create policy baseline_entry_select on public.baseline_entry for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())));

drop policy precedence_order_select on public.precedence_order;
create policy precedence_order_select on public.precedence_order for select to authenticated
  using (project_id in (select public.member_projects()));
drop policy precedence_rank_select on public.precedence_rank;
create policy precedence_rank_select on public.precedence_rank for select to authenticated
  using (project_id in (select public.member_projects()));

drop policy intake_file_select on public.intake_file;
create policy intake_file_select on public.intake_file for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and (work_package_ids = '{}'
        or work_package_ids && array(select public.my_listed_work_packages()))));

drop policy comment_member_select on public.comment;
create policy comment_member_select on public.comment for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and (work_package_id is null
        or work_package_id in (select public.my_listed_work_packages()))
      and document_id in (select public.readable_documents())));

drop policy assessment_member_select on public.assessment;
create policy assessment_member_select on public.assessment for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and comment_id in (select c.id from public.comment c)));

drop policy remark_sort_select on public.remark_sort;
create policy remark_sort_select on public.remark_sort for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and comment_id in (select c.id from public.comment c)));

drop policy citation_member_select on public.citation;
create policy citation_member_select on public.citation for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and assessment_id in (select a.id from public.assessment a)));

drop policy submission_member_select on public.submission;
create policy submission_member_select on public.submission for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and (work_package_id is null
        or work_package_id in (select public.my_listed_work_packages()))));

drop policy review_return_member_select on public.review_return;
create policy review_return_member_select on public.review_return for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())));

drop policy review_code_meaning_select on public.review_code_meaning;
create policy review_code_meaning_select on public.review_code_meaning for select
  to authenticated using (project_id in (select public.member_projects()));
drop policy review_sheet_mapping_select on public.review_sheet_mapping;
create policy review_sheet_mapping_select on public.review_sheet_mapping for select
  to authenticated using (project_id in (select public.member_projects()));
drop policy reply_sheet_template_select on public.reply_sheet_template;
create policy reply_sheet_template_select on public.reply_sheet_template for select
  to authenticated using (project_id in (select public.member_projects()));

drop policy register_entry_select on public.register_entry;
create policy register_entry_select on public.register_entry for select to authenticated
  using (project_id in (select public.full_projects())
    or id in (select public.readable_entries()));
drop policy register_index_event_select on public.register_index_event;
create policy register_index_event_select on public.register_index_event for select
  to authenticated
  using (project_id in (select public.full_projects())
    or entry_id in (select public.readable_entries()));
drop policy register_pin_select on public.register_pin;
create policy register_pin_select on public.register_pin for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and entry_id in (select public.readable_entries())));
drop policy register_status_record_select on public.register_status_record;
create policy register_status_record_select on public.register_status_record for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and entry_id in (select public.readable_entries())));

drop policy requirement_member_select on public.requirement;
create policy requirement_member_select on public.requirement for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and (work_package_id is null
        or work_package_id in (select public.my_listed_work_packages()))));
drop policy requirement_version_member_select on public.requirement_version;
create policy requirement_version_member_select on public.requirement_version for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and requirement_id in (select r.id from public.requirement r)));
drop policy requirement_scan_member_select on public.requirement_scan;
create policy requirement_scan_member_select on public.requirement_scan for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and fragment_id in (select f.id from public.fragment f)));

drop policy deliverable_member_select on public.deliverable;
create policy deliverable_member_select on public.deliverable for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and (work_package_id is null
        or work_package_id in (select public.my_listed_work_packages()))));
drop policy revision_select on public.revision;
create policy revision_select on public.revision for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and deliverable_id in (select d.id from public.deliverable d)));
drop policy revision_transition_select on public.revision_transition;
create policy revision_transition_select on public.revision_transition for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and revision_id in (select r.id from public.revision r)));
drop policy derogation_select on public.derogation;
create policy derogation_select on public.derogation for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and revision_id in (select r.id from public.revision r)));

drop policy rule_check_member_select on public.rule_check;
create policy rule_check_member_select on public.rule_check for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and requirement_id in (select r.id from public.requirement r)
      and (deliverable_id is null
        or deliverable_id in (select d.id from public.deliverable d))));
drop policy check_input_member_select on public.check_input;
create policy check_input_member_select on public.check_input for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and check_id in (select k.id from public.rule_check k)));
drop policy check_result_member_select on public.check_result;
create policy check_result_member_select on public.check_result for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and check_id in (select k.id from public.rule_check k)));
drop policy check_revalidation_select on public.check_revalidation;
create policy check_revalidation_select on public.check_revalidation for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and check_id in (select k.id from public.rule_check k)));

drop policy audit_event_select on public.audit_event;
create policy audit_event_select on public.audit_event for select to authenticated
  using (project_id in (select public.full_projects())
    and (table_name <> all (array['feedback', 'bug_report', 'feedback_triage'])
      or public.has_role(project_id, array['administrator']::public.project_role[])));

-- Inserts: the row's own columns, no lookup of the row being inserted.
drop policy register_entry_insert on public.register_entry;
create policy register_entry_insert on public.register_entry for insert to authenticated
  with check (created_by = auth.uid()
    and public.has_role(project_id, array['change_manager', 'producer']::public.project_role[])
    and (project_id in (select public.full_projects())
      or work_package_id is null
      or work_package_id in (select public.my_listed_work_packages())));

-- Stored objects: a project read in full is decided from the object's folder, without a lookup.
drop policy documents_select on storage.objects;
create policy documents_select on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (
    (storage.foldername(name))[1] in (select p::text from public.full_projects() p)
    or public.can_read_object(name)));
