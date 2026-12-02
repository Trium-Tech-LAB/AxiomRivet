# Adversarial review of the revision chains — step 12

Review by the `expert` subagent of migration `20261202130000_revision_chains.sql`, the chain import
(`src/lib/chains/`) and the chains panel, before merge. Verdict: no way found to read or write
across projects; ten points around the boundary. Each point, its outcome and its test.

| # | Severity | Point | Outcome | Test |
|---|---|---|---|---|
| 1 | High | A wrong attachment is permanent: `unique(document_id)`, no re-import, no delete. | **Dismissed, decision owed.** Insert-only is the rule of step 2 that the plan asks for; a correction by inserted row (a `seq` and a current view, as for assessments) is a product decision for the maintainer. The panel now says, before import, that an attached file stays attached and that the preview is the check. | `tests/db/chains.test.ts` › "refuses a second return for the same revision and duplicates nothing" |
| 2 | High | A file refused by the chain still lands in the project, its remarks open to assessment. | **Fixed.** `import_review_return` imports and attaches in one transaction (migration `20261202131000`); a refusal writes nothing. | same test, now asserting the document and comment counts are unchanged |
| 3 | Medium | A name the pattern can split in several ways is guessed (lazy quantifier). | **Fixed.** Adjacent fields or wildcards are refused at compile time; each name is matched with shortest and longest fields and listed as `ambiguous` when they differ. | `tests/unit/chain-pattern.test.ts` › "lists a name the pattern can split in two ways as ambiguous"; `compilePattern` refuses `adjacentFields` |
| 4 | Medium | One failing file aborts the batch and hides what was imported. | **Fixed.** Each file is imported in its own try; a failure is listed and the others go on; field lengths are checked in the preview (`tooLong`); a file already in the project as a specification is refused with a code instead of a throw. | `tests/unit/chain-pattern.test.ts` › "lists a field longer than the database accepts"; E2E journey |
| 5 | Medium | NFD and NFC spellings of one name make two chains. | **Fixed.** Names, pattern and fields are normalised to NFC (preview and server schema); the database refuses a non-NFC code. | "reads one code from the NFC and NFD spellings of a name"; "refuses look-alike fields written around the application" |
| 6 | Medium | Chain order is a naming convention in code, and labels equal under natural order have no defined order. | **Fixed in part.** `compareRevisions` falls back to code-point order, so the order is total; the preview is shown in chain order before import. Conventions such as preliminary before contractual (`P01` before `C01`) are not coded: no naming convention in code (plan, step 12). | `tests/unit/chain-pattern.test.ts` › "orders numbers numerically and letters alphabetically" |
| 7 | Low | Existence oracle: the definer trigger answers before row-level security. | **Fixed.** The trigger runs with the caller's rights; `execute` revoked. | `tests/db/chains.test.ts` › "refuses a direct insert into a foreign project with one answer, whatever the document" |
| 8 | Low | Database checks weaker than the application (spaces, control characters, length). | **Fixed.** Code, revision and review code are trimmed, NFC, bounded and free of control characters at the database. | "refuses look-alike fields written around the application" |
| 9 | Low | Pattern backtracking grows with each `*`; a long pattern is silently truncated. | **Fixed.** At most two `*`, no adjacent wildcards, a pattern over 200 characters is refused. | "answers quickly on a long name that does not match"; `tooManyWildcards`, `tooLong` |
| 10 | Low | `readChains` does not paginate (1000-row cap); `service_role` can retype a document or truncate. | **Dismissed.** A project holds far fewer than 1000 returns; `src/` never uses the service role, which is outside the trust boundary of the application. | — |

Also confirmed by the review: Bob's call on Alice's document answers as for an unknown id; a
foreign document claimed in one's own project is refused; owner update and delete are denied; a
non-PDF source is refused; deleting an attached document is refused even as service role.
