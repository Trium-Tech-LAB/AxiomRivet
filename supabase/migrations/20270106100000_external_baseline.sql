-- Independent audit of 1.2 (2026-12-06), bug 3: a design office read its CCTP as "not in the
-- contract baseline" (search) and "in force: no" (contract screen), because baseline_in_force is
-- security invoker and the baseline rows were read by our accounts only. An external account
-- now reads the baseline rows, and the change-order statuses, of the documents it already reads
-- (readable_documents: its packages' shareable pieces, or a piece shared with its party), and of
-- no other. Their content is the piece's place in the baseline and its effective date, which the
-- piece the office reads already bears; nothing of a piece it does not read.

create policy baseline_entry_external_select on public.baseline_entry
  for select to authenticated
  using (project_id in (select public.external_projects())
    and document_id in (select public.readable_documents()));

create policy change_order_status_entry_external_select on public.change_order_status_entry
  for select to authenticated
  using (project_id in (select public.external_projects())
    and document_id in (select public.readable_documents()));
