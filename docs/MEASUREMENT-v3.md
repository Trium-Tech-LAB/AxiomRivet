# Measurement v3 — contract baseline, design office and calculation notes

Version 1.2's steps (R1 to R48 of [ROADMAP.md](ROADMAP.md)) mapped to [PLAN-v3.md](PLAN-v3.md).
This document says, step by step, what each delivered step demonstrates, how, and what it does
not show. Every case below runs on fabricated documents (`tests/fixtures/`); no figure here comes
from real documents, and a measurement waiting for real data is left pending and said so.

## R19 — Systematic checks of calculation notes (plan v3 step 60)

### What this proves

That the values written in a calculation note, as validated by a person of our party, meet the
validated requirements they are checked against, with the arithmetic computed exactly by the rule
engine and, where the rule supports it, proved by Lean (assurance level shown beside each result).
Each value of a note's check is cited from that note: a passage of one of its fragments or a zone
of its pages, never a figure typed in or taken from another note or another party's note.

### What this does not prove

That the design office's method, assumptions or software are right. Only the rules a plan step
names are applied: pressure drops, heat loads, sizing or acoustics beyond them need new rules,
each with its own plan step and a practitioner's validation. An item no rule covers is marked
"not checked by the engine" and reviewed by a person, whose name and reason are recorded; that
review is a person's judgement, not the engine's. A note's counts (items checked by the engine,
reviewed by a person, not applicable, pending, rejected) are never a verdict on the note.
The inventory is proposed by a model whose recall is not measured: an item the model misses and
nobody adds is not checked. Rules ship `not_validated` ("not validated, indicative result") until
a practitioner validates them; a fire safety item shows possible gaps only, never a safety
opinion.

### How it is shown

| What | How |
|---|---|
| A DWG is listed as not read (`drawingNotRead`); a scanned note is refused (`pdfWithoutText`) | `tests/db/note-inventory.test.ts`, `tests/unit/calc-note.test.ts` |
| The inventory of the internal PDF note and of the design office's `.xlsx` note is proposed (simulated model), every citation an exact substring of a fragment of that note; workbook items keep sheet, cell and the formula shown, never computed; nothing is validated by the model; an instruction written in the note stays content | `tests/db/note-inventory.test.ts`, `tests/unit/note-inventory.test.ts` |
| A citation outside the note, or from another note, is refused (`AR071`), by the server before recording and by the database | same |
| Items are validated, corrected or rejected by an internal producer or checker only; a design office account is refused (`42501`); a decision on a stale row is refused (`AR003`) | same |
| A validated item becomes a check: `threshold` on the fabricated 3 m/s requirement, run, `violated`, assurance `formal_proof`; a typed value or a passage of another note is refused as its input (`AR071`) | same; `tests/e2e/notes.spec.ts` (English and French) |
| An item no rule covers: `not_checked`, then a human review with reviewer and reason | `tests/db/note-inventory.test.ts` |
| A check whose result computed nothing (`not_verifiable`) leaves its item pending until a person reviews it; a superseded note takes no new check and a run does not clear its revalidation | same |
| A note with a pending item, or with no inventory, does not leave internal checking: the register's `verified` event and the workflow's `validate` are refused (`AR070`); once settled, both pass | same |
| A revised note (new index of the same entry) turns the earlier note's checks `to_revalidate`, cause `note_revised` | same |
| The design office reads its own notes' items and results, never derogations, other parties' notes or who decided | same; `tests/db/access-model.test.ts`, `tests/db/access-model-migration.test.ts` |

### Pending

No real note has been inventoried: the model's recall and precision on real notes, and the time a
reviewer spends per note, are not measured.

## R22 — Datasheet compared with the contract

### On fabricated data (done, not evidence about real datasheets)

The bench of [evals/DATASHEET.md](../evals/DATASHEET.md), designed and committed with its
thresholds before the comparison code: four fabricated datasheets (three in French, one in
English) of one fictional project, 21 fabricated requirements, 11 planted gaps and decoys. Run
with `pnpm eval:datasheet`, offline, and in CI through `tests/unit/datasheet-bench.test.ts`.

| Mode (2026-12-05, prompt `datasheet-1`) | Gates G1 to G4 | Planted gaps flagged | Of which English | Other pairs | Rows the oracle does not hold | Rows removed by the server |
|---|---|---|---|---|---|---|
| `oracle_reader` (scripted perfect reader) | pass | 11/11 | 3/3 | 7/7 | 0 | 0 |
| `hostile_reader` (forged citations) | pass | — | — | — | — | 73 |
| `simulated` (deterministic stand-in, no model) | pass | 10/11 | 3/3 | 6/7 | 3 | 0 |

"No citation shown as valid is wrong" is gates G1 and G2, a property the server enforces
(`src/lib/datasheet/compare.ts`) and the database checks again on every write path
(`datasheet_row_citations`, `tests/db/datasheet.test.ts`). The simulated stand-in measures the
pipeline with a dumb reader, not a model. **No live model has been run on the bench**: no budget
was given; its threshold (at least 9/11) is written before that run.

### Practitioner sample (not done)

The human gate of R22 and R28 ("Practitioner sample of datasheet comparisons", ROADMAP.md) has
**not been done**. Until it is, the comparison ships `not_validated`: every result is labelled
"Not validated: indicative result", every row has a feedback button and enters the sampled audit
(feature `datasheet_comparison`, version 1), and in a smoke control package a value within its
requirement is not shown.

What it will need:

- a practitioner of the trade (HVAC; a competent fire safety person for smoke control), named by
  the maintainer;
- real datasheets of a project the organisation may process, with the contract baseline in force
  imported and its requirements validated, on the organisation's own deployment (never the
  maintainer's corpus on a shared server);
- comparisons run with the configured model, then a sampled audit campaign
  (`pnpm audit:sample`, [evals/AUDIT.md](../evals/AUDIT.md)) over the `datasheet_comparison`
  rows, the practitioner recording a verdict on each drawn row (agreed, wrong, missed) and the
  differences the comparison missed on each datasheet reviewed;
- the result recorded here as counts and rates only (no file name, passage or value of a real
  document), and the feature moved to `validated` only by that person's recorded review.
