-- The owner's read policies in set form.
--
-- Eighteen tables kept the owner's read policy of v0, `owns_project(project_id)`: a scalar
-- predicate that row-level security calls on every row a statement scans. owns_project runs
-- require_aal2, a lookup of the session, then api_reaches, for each row. A member's read pays it
-- too, since permissive policies are OR'ed, and pays it again in each table its own policy reads:
-- a limited account counting 25,000 citations evaluated it on every citation, every assessment
-- and every remark of the database (R11 timing, tests/db/access-timing.test.ts: 1.7 s in the
-- database, about 5 s through the API, past the bound on slow runners).
--
-- Each of these policies now tests the row's project against owned_projects(), computed once per
-- statement (a hashed sub-plan), as 20261207200100 did for the members' policies. Same meaning:
-- the projects the caller owns, that its API session reaches, after require_aal2. The INSERT
-- policy of rule_check keeps owns_project: it is asked once, for the row inserted.

create function public.owned_projects() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select p.id from public.project p
  where p.owner_id = (select auth.uid()) and public.api_reaches(p.id);
$$;

comment on function public.owned_projects() is
  'The projects the caller owns and its API session reaches: owns_project as a set.';

revoke execute on function public.owned_projects() from public, anon;
grant execute on function public.owned_projects() to authenticated;

alter policy assessment_select on public.assessment
  using (project_id in (select public.owned_projects()));
alter policy check_input_select on public.check_input
  using (project_id in (select public.owned_projects()));
alter policy check_result_select on public.check_result
  using (project_id in (select public.owned_projects()));
alter policy citation_select on public.citation
  using (project_id in (select public.owned_projects()));
alter policy comment_select on public.comment
  using (project_id in (select public.owned_projects()));
alter policy comment_ocr_select on public.comment_ocr
  using (project_id in (select public.owned_projects()));
alter policy deliverable_select on public.deliverable
  using (project_id in (select public.owned_projects()));
alter policy document_select on public.document
  using (project_id in (select public.owned_projects()));
alter policy fragment_select on public.fragment
  using (project_id in (select public.owned_projects()));
alter policy reply_select on public.reply
  using (project_id in (select public.owned_projects()));
alter policy reply_link_select on public.reply_link
  using (project_id in (select public.owned_projects()));
alter policy requirement_select on public.requirement
  using (project_id in (select public.owned_projects()));
alter policy requirement_scan_select on public.requirement_scan
  using (project_id in (select public.owned_projects()));
alter policy requirement_version_select on public.requirement_version
  using (project_id in (select public.owned_projects()));
alter policy review_return_select on public.review_return
  using (project_id in (select public.owned_projects()));
alter policy rule_check_select on public.rule_check
  using (project_id in (select public.owned_projects()));
alter policy submission_select on public.submission
  using (project_id in (select public.owned_projects()));
alter policy thread_link_select on public.thread_link
  using (project_id in (select public.owned_projects()));
