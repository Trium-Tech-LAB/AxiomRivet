# Test-suite audit of v0

Read-only audit of `tests/` and `evals/` after step 9, by an independent reviewer session. At the
time of the audit everything was green: `pnpm check`, 377 Vitest tests, 6 Playwright tests, no
skipped test. The question was what that green proves. Findings marked **inferred** come from
reading the code, not from a run: confirm each with a failing test before fixing it (step 10 of
`docs/PLAN-v1.md`).

| # | Severity | Finding | Smallest test that would catch it |
|---|---|---|---|
| 1 | High | **Invariant 5 is true by construction.** `sourceEntries` is computed as `comments.length + skipped.length` (`src/lib/comments/types.ts`), in the three parsers; the tests assert the same identity. A PDF annotation of a subtype other than Text, FreeText or Highlight is dropped without trace, even when it carries text. The "0 reconciliation gap" of `MEASUREMENT-v0.md` could not have been anything else. | Count the source independently of the parser (all annotations except Popup and Link; all non-empty rows; all topic folders) and assert a Square annotation with text is listed in `skipped` with a reason. |
| 2 | High | **`pnpm eval` cannot regress when the assessment changes.** The default run replays a committed proposals file into `record_assessment`, bypassing search, prompt, model and guards. Exit code is 0 whatever the thresholds. The proxy figures of `MEASUREMENT-v0.md` have no committed code behind them. | A database test running `assessProject` with a scripted deterministic model on the fictional set, scored with `score()`, pinning measure 2. |
| 3 | High, inferred | **A table of contents may collapse the specification into one section**: numbered headings are accepted only when greater than the previous one (`src/lib/specification/split.ts`), and TOC lines match the heading pattern. Every later fragment would carry the last TOC entry as article. No fixture has a TOC, page headers or footers. | A fixture PDF with a one-page TOC; assert the articles equal the declared headings. |
| 4 | High | **No test or metric of run-to-run stability**, while the real run gave the same axes in 7 of 24 cases. The Anthropic adapter sends no temperature. The bench assesses once. | `--repeat N` in the live bench path printing axis agreement, plus a unit test of the agreement function. |
| 5 | High | **Search recall is untested.** Up to 20 quoted-article fragments are sorted first and cut to 8, so a short article number can evict every full-text hit; `12.5` is read as an article; a 1-character comment gives an empty query; English text goes through the `french` configuration. | Seed 40 fragments, a comment quoting a parent article plus one distinctive term; assert the distinctive fragment is among the candidates. Add a decimal to the false-positive table. |
| 6 | Medium-high | **Measure 2 can be gamed and mixes populations.** One citation in an acceptable section is enough while the model may send six; a `no_reference` row is right whenever an assessment has zero citations, model errors included. | A `score()` case with six sprayed citations and one hit; report measure 2 separately for rows with and without reference. |
| 7 | Medium-high | **The bench cannot match the comments real documents contain**: a punctuation-only comment is always a miss, two short comments on one page stop the run. About a tenth of real comments are one character long; the fictional set has none. | `matchComments` with two 1-character comments on the same page; decide the tie-break rule. |
| 8 | Medium | **Invariant 7 is tested for containment only.** The live injection runs deferred at step 6 were never made. The E2E injection assertion probably passes because the injected comment has no candidate (inferred). | An opt-in live test, skipped without a key, running injected and control fixtures several times and comparing axes. |
| 9 | Medium | **Invariant 1 covers one word family.** Paraphrased verdicts pass ("respecte le CCTP", "meets the specification"). The human-corrected reply is not filtered: product decision owed. | A table of paraphrased verdicts, once the maintainer decides which ones are in scope. |
| 10 | Medium | **Provider adapters are tested against permissive stubs**: a request gaining `tools` would stay green, so the "no tool" half of invariant 3 is unpinned. Token usage is not recorded. | Assert the exact key set of both request bodies. |
| 11 | Medium | **One comment can block a project's assessment**: an error that is not `LlmError` throws out of the run, and the comment is first again next time. Possible trigger (inferred): the minimum citation length is computed differently in the application and in the database. | A scripted model whose answer the RPC refuses for one comment; assert the others are still assessed. |
| 12 | Medium | **The control-character fix is tested at function level only**, and not applied to annotation author, BCF metadata, file name, .docx heading titles. | Import a fixture whose author holds a NUL character. |
| 13 | Medium, security | **Size limits are mostly untested or absent**: BCF per-entry and total size branches, no expansion limit on xlsx and docx, upload cap checked after the body is parsed. | `readUpload` with an oversized file; a zip entry declared over the cap. |
| 14 | Low-medium | **Server functions are reached only by the simulated E2E.** `decide` accepts any earlier assessment of the comment as `revisesId`; the stale-draft guard is client-side. No test calls a server function unauthenticated. | A database test recording a human row that revises a superseded row; decide whether it must fail. |
| 15 | Low | **Several checks pass through another mechanism than the one claimed**: insert-only tests are stopped by missing grants, the update triggers never fire in a test, no trigger blocks DELETE; the export test mirrors the export logic; no test edits one axis and checks the other. | One test per mechanism, as service role where the trigger is the claim. |

Also noted: the review-sheet and BCF paths have fixture evidence only (the real sample was PDF
only); header detection takes the first non-empty row, and no fixture has a title row above the
headers.

What the suite does well: the citation check is layered (application, RPC, trigger) with error
codes asserted; row-level security is tested with two real users and a positive control; a human
decision is protected against a late LLM row; the simulated model is opt-in only; fixtures are
fabricated with explicit ground truth; limits are written down honestly.
