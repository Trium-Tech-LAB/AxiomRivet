# Development plan v1

v0 (steps 1 to 9 of [PLAN.md](PLAN.md)) is delivered and measured in part:
[MEASUREMENT-v0.md](MEASUREMENT-v0.md). The thresholds are not met, and the real sample is mostly
annotated drawings, which v0 cannot read. The maintainer chose to change angle; the three
requirements are in "Required in the next version" of [PRD.md](PRD.md). This plan orders them by
what can be proven soonest, and starts by making the green signals carry information
([reviews/test-audit-v0.md](reviews/test-audit-v0.md)).

Same rules as v0: one step = one session, main session on Opus, model split of `CLAUDE.md`.

| # | Step | Models | Depends on | In the goal |
|---|---|---|---|---|
| 10 | Test hardening | Opus, `implementer` for tests | — | yes |
| 11 | Reproducible measurement and baseline | `expert` designs, `implementer` implements | 10 | yes |
| 12 | Revision chains: schema and import | Opus, then `expert` review | 10 | yes |
| 13 | Remark threads, replies and review codes | Opus, `implementer` for fixtures | 12 | yes |
| 14 | Tracking screen | Opus, `implementer` for E2E | 13 | yes |
| 15 | Drawing context by local OCR | Opus, then `expert` review | 11 | yes |
| 16 | Assessment with drawing context, stability | Opus, `verifier` | 15 | yes |
| 17 | Second document language | Opus | 11 | no |
| 18 | Equipment characteristics and gap flags | `expert` designs first | 17, practitioner | no |
| 19 | Measurement v1 and decision | Opus, `verifier` | 14, 16 | machine part only |

Steps 12 to 14 need no model and no drawing reading: they are the part most likely to be useful.
Steps 15 and 16 are a bet: step 15 opens with a gate. Steps 17 and 18 stay outside the goal: the
PRD requires the equipment flags to be measured with a practitioner before anything is shown.

## Human inputs still owed (not Claude)

- Practitioner judgment of 30 proposals and timing of one review cycle (`MEASUREMENT-v0.md`).
- Confirmation of the thresholds by the partner.
- Does the partner have the contractor's reply sheets for the sample? Without one, step 13 is
  tested on fabricated sheets only.
- Decisions listed in the audit: verdict paraphrases (finding 9), whether a human-corrected reply
  is filtered, whether a human row may revise a superseded row (finding 14).
- Licence, before the first public push.

## Working on the real sample

`corpus/` may be imported through the tool and measured with `pnpm measure` (step 11). Only
counts, ratios and durations leave the tool: never a file name, a remark, a passage or a drawing
excerpt, neither in the repository nor in the conversation. Tests and fixtures stay fabricated.

---

## 10 — Test hardening · Opus, tests by `implementer`

```text
Read docs/reviews/test-audit-v0.md. For each finding, first write the test that should fail.
If it fails, fix the code; if it passes, record the finding as dismissed with the reason. Order:
findings 1, 2, 3, 5, 11, 12, 13, 10, 15, then 6 and 7 in the bench. Findings 9 and 14 need a
maintainer decision: write the test as a documented, pinned current behaviour and list the
question. Finding 1: count source entries independently of the parser and list every annotation
that carries text and is not imported, with its reason. Finding 2: `pnpm eval` must also run the
real pipeline (search, prompt, guards) on the fictional set with a scripted deterministic model.
Record token usage per call in `assessment` (new nullable columns, new migration).
Write docs/reviews/test-audit-v0-outcome.md: one row per finding, fixed or dismissed, with the
test name.
```

**Done when**: every finding has a test and an outcome; a deliberate break of the search
(candidate cap set to 1) makes `pnpm test` or `pnpm eval` fail, shown then reverted.

## 11 — Reproducible measurement · designed by `expert`

```text
Ask the `expert` subagent to specify `pnpm measure <project id>`: the figures of
docs/MEASUREMENT-v0.md computed from the local database by committed code — reconciliation,
share of comments with at least one axis determined, candidates containing the pinned page,
citation on the pinned page (the proxy, named as such), rejections by cause, median and 90th
percentile time, tokens and cost per comment, and agreement of the axes over `--repeat N` runs.
Output: counts and ratios only, with Wilson intervals where a ratio is a sample; no file name and
no text. Delegate the implementation and its tests on the fictional set to `implementer`.
Then run it on the real project already imported, with --repeat 3 on a random sample of 40
comments (seeded), and write the baseline section of docs/MEASUREMENT-v1.md.
```

**Done when**: the baseline reproduces the v0 figures within the instability it reports; cost per
comment is known.

## 12 — Revision chains · Opus, `expert` review

```text
Model review cycles. A `submission` is one revision of one contractor document (document code,
revision index); a `review_return` is the client's annotated return of a submission, with its
review code and date. At import the user maps the file-name pattern to these fields, as columns
are mapped for a sheet: a pattern editor with a live preview on the selected files, no naming
convention in code. Files that do not match are listed, never guessed. Existing documents and
comments keep working without a chain. Row-level security and insert-only rules as in step 2.
Ask the `expert` subagent for an adversarial review of the migration, then fix what is real.
```

**Done when**: fabricated chains of three revisions import with exact counts; an unmatched file
is listed with its reason; isolation tests pass on the new tables.

## 13 — Threads, replies, review codes · Opus

```text
1. Thread: link a remark of return N+1 to a remark of return N of the same chain. Candidates by
   same page, close position and normalised text similarity; no model. Each proposed link shows
   its evidence and a score; the user confirms or rejects it; a confirmed link is an inserted
   row. Nothing is linked silently.
2. Reply sheet: import the contractor's .xlsx replies as a source, mapped by the user, each reply
   attached to a remark by its reference or, failing that, proposed like a thread link.
3. Review code of each return, followed along the chain.
Signals per remark, stored as identifiers with localized labels: `raised_again`,
`not_raised_again`, `replied`, `no_reply_found`. None of them says a remark is closed or
resolved: add those words to the banned list of both locales for these screens.
Fixtures by `implementer`: a chain where one remark is raised again reworded and moved, one
dropped, one answered in writing, plus two decoys on the same page.
```

**Done when**: on the fixtures the proposed links are the expected ones, the decoys are not
linked, and counts of links proposed, confirmed and rejected are displayed.

## 14 — Tracking screen · Opus, E2E by `implementer`

```text
One screen per chain: revisions in columns, remark threads in rows, review code per return, the
signal of each remark. Opening a thread shows the remark at each return with the page zone it
points at, revision N and N+1 side by side, as evidence only: no automatic comparison result is
displayed. Keyboard navigation, strings from the catalogs, layout checked in French.
Export: one sheet per chain added to the response file.
```

**Done when**: the E2E journey import chain → confirm links → read the tracking screen → export
passes in both languages.

## 15 — Drawing context by local OCR · Opus, `expert` review

```text
Gate first. On the real sample, render the zone around each drawing annotation (pdf.js, at the
callout target when the annotation has one, else its rectangle enlarged) and run a local OCR
(tesseract.js or equivalent permissive licence, French and English data installed locally, no
network at OCR time). Report with `pnpm measure`: share of callouts whose zone yields at least
three words above the confidence floor. If under 50 %, stop steps 15 and 16, record it in
docs/MEASUREMENT-v1.md and go to step 19.
If the gate passes: store the recognised text in the comment anchor with confidence and zone,
marked as OCR; it feeds search and the prompt as data (invariant 7) and is never a citation
source: citations still come from specification fragments only. The review screen shows the
rendered zone next to the remark. Fabricated fixtures: a drawing whose labels are vector
outlines. Ask the `expert` subagent to review the trust boundary (OCR text as injected
instructions, zone rendering on hostile PDFs, memory and time caps).
```

**Done when**: the gate figure is recorded; if passed, the fabricated drawing's callouts get
their context and the injection case stays contained.

## 16 — Assessment with drawing context, stability · Opus, `verifier`

```text
Use the drawing context in search and prompt. Address instability: assess each comment three
times and keep an axis only when the three runs agree, else `undetermined` with reason
`unstable`; keep the citations common to the agreeing runs. Make the number of runs a setting,
record every run. Re-measure both sets with `pnpm measure` through `verifier` and compare with
the baseline: determined share, proxy, agreement, cost.
```

**Done when**: agreement and cost are measured before and after; no figure is reported without
its numerator and denominator.

## 17 — Second document language · Opus (outside the goal)

Per-document full-text configuration (`french`, `english`), detected at import and shown to the
user, banned verdict words applied per language. Needed before step 18: part of the contract
documents that describe equipment is in English.

## 18 — Equipment characteristics and gap flags · `expert` first (outside the goal)

Blocked on a practitioner: the `expert` subagent designs the reference set and the annotation
procedure before any code. Then extraction of equipment and characteristics from datasheets and
technical notes, each value cited on both sides, a flag where they differ, nothing displayed
until measured.

## 19 — Measurement v1 and decision

```text
Run `pnpm measure` on the real project through `verifier` and complete docs/MEASUREMENT-v1.md:
baseline against v1 for every figure, thread links proposed against confirmed (once the
maintainer has confirmed them), the OCR gate, cost per comment, and what stays unmeasured. Quote
no client content. List the options, do not conclude.
```

**Done when**: the document exists; the maintainer has judged 30 proposals and 30 thread links,
and timed one cycle with and without the tool.
