-- R10 review, finding 2: a deposit writes a submission and a visa writes a review return; both are
-- decisions of the register's lifecycle, so both leave an event in the audit trail. The update of
-- a submission's work package keeps its own trigger, audit_work_package.
create trigger audit after insert on public.submission
for each row execute function public.audit_row();
create trigger audit after insert on public.review_return
for each row execute function public.audit_row();
