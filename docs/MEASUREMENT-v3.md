# Measurement v3 — what versions 0.5 to 1.2 measured, and what waits for a person

This document records, step by step of [ROADMAP.md](ROADMAP.md), what was measured and on what
data. Figures on fabricated data are regression signals, labelled as such; a figure on real data
is written here only from a run on real data, and a person's judgment only from that person's
own answer ("Never fake a gate", [CLAUDE.md](../CLAUDE.md)). A gate not yet passed is written as
not done, with what it needs.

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
