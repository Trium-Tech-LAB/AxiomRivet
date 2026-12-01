# Expert review — step 2, schema and row-level security

Adversarial review of `supabase/migrations/20261201170816_init_schema.sql` by the `expert`
subagent, before merge. Verdict: no cross-project read or write found; four major findings.
Each finding is listed with what was done.

| # | Severity | Finding | Outcome |
|---|---|---|---|
| 1 | Major | Direct `INSERT` on `citation` appends sources to an existing assessment; direct `INSERT` on `assessment` forges `created_at`; `OVERRIDING SYSTEM VALUE` pins `seq`. | **Fixed.** `INSERT` revoked on `assessment` and `citation`; `record_assessment` is the only write path, `SECURITY DEFINER`, checks `owns_project`, sets `author_id`. The citation trigger also checks `f.project_id = new.project_id`. Tests: direct inserts and citation append return 42501. |
| 2 | Major | Validation loses provenance; an LLM row can be determined without citation. | **Fixed.** `assessment.revises_id` (composite FK, same project, same comment checked in the RPC); the RPC refuses a determined LLM row without citation. The app copies the citations of the revised row when a human validates. Open maintainer decision: whether a human row may be determined without any citation (today allowed). |
| 3 | Major | Import has no atomic path; reconciliation has no storage. | **Fixed.** `import_specification` RPC inserts document and fragments in one transaction (comments get the same at step 4); `document.source_entry_count` and `document.skipped_entries`. **Dismissed in part:** re-importing the same file with another column mapping stays impossible (`unique (project_id, sha256)`): deleting imports is not in the PRD; the mapping is previewed before import instead. |
| 4 | Major | A future `DELETE` on `document` or `fragment` would cascade into assessments and citations. | **Fixed.** No cascade from `comment` to `assessment` nor from `fragment` to `citation`; both carry a direct `project_id` FK with `on delete cascade`, so only deleting a project removes them. |
| 5 | Minor | Insert-only holds for `authenticated` only; `service_role` can rewrite citations and fragment text. | **Fixed.** `BEFORE UPDATE` trigger raising on `assessment`, `citation`, `fragment`. |
| 6 | Minor | Anchor check accepts a missing `kind`. | **Fixed.** `coalesce(anchor ->> 'kind', '')`. Test with `{}`, `[1]`, unknown kind. |
| 7 | Minor | `storage_path` / `snapshot_path` are free text. | **Fixed.** `check (starts_with(path, project_id || '/'))`; objects are named `<project_id>/<sha256>`. Test. |
| 8 | Minor | Default privileges give future objects to `anon`; identity sequence granted to `anon`. | **Fixed.** `alter default privileges ... revoke all` for tables, sequences, functions; sequence revoked. |
| 9 | Minor | Blank passage accepted; NFC/NFD mismatch; `undetermined_reason` with determined axes. | **Fixed.** `btrim(passage) <> ''`, `text is nfc normalized` on fragments (the splitter normalizes), check tying `undetermined_reason` to undetermined axes. Minimum passage length is enforced by the server check (step 6). |
| 10 | Minor | Re-running the assessment puts an LLM proposal on top of a human decision. | **Fixed at step 6.** The assessment skips comments whose current row is of origin `human` (test `tests/db/assess.test.ts`), and the step 6 migration makes `record_assessment` refuse an LLM row over a human one. |
| 11 | Minor | Tests pass for the wrong reason (no error codes, anon test cannot tell denied from empty). | **Fixed.** Tests assert 42501 / 23503 / 23514; new tests for upsert, citation append, anchor, storage path, NFC. |
| 12 | Minor | Existence oracle through 23505 vs 23503. | **Dismissed** (agreed with the reviewer): needs a 122-bit UUID guess and reveals nothing else. |
