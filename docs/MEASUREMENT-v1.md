# Measurement of v1

Measured with `pnpm measure` (step 11 of [PLAN-v1.md](PLAN-v1.md)) on the real sample of
[MEASUREMENT-v0.md](MEASUREMENT-v0.md), already imported in the local database. Every figure
below is printed by committed code from the database; nothing is computed by hand. No client
content is quoted and no document is named. Every ratio is given with its numerator and
denominator; ratios over the 40-comment samples carry a Wilson 95 % interval.

Still a proxy: no practitioner has judged a proposal yet (pending inputs of
`MEASUREMENT-v0.md`). "Citation on the pinned page" is the proxy for the right reference defined
there.

## Baseline (step 11)

### Set-up

- Two real projects: the **contract-document set** (202 remarks pinned on contract documents) and
  the **drawings set** (69 callouts on drawing returns), the last import of each.
- Code: `assess-4` prompt, search and guards as left by step 10.
- Model: the provider and model of v0, four calls in flight.
- Sample: 40 comments per project, drawn with `--seed 20261202` from the comments without a human
  decision, ordered by (document digest, ordinal); every sampled comment assessed 3 times
  (`--repeat 3`). Runs are tagged rows: they never replace the current assessment of a comment.
- Commands, printed figures reproduced below:

```bash
pnpm measure <contract project> --repeat 3 --sample 40 --seed 20261202 --max-calls 120
pnpm measure <drawings project> --repeat 3 --sample 40 --seed 20261202 --max-calls 120
```

- **Model calls: 240** (120 planned and 120 made per project), counted by the tool as logical
  calls; one logical call may hide up to two HTTP retries.
- **Cost** uses a price that is not a measure: the provider's public list price of the model at
  peak hours, USD 0.30 per million input tokens and USD 1.20 per million output tokens
  (`LLM_PRICE_INPUT_PER_MTOK`, `LLM_PRICE_OUTPUT_PER_MTOK`). The gateway used may bill
  differently. Token counts are measured.

### The v0 figures, reproduced from the database

`pnpm measure <project> --rows legacy` reads the rows written by v0 (0 calls). It prints exactly
the v0 figures of the last iteration:

| Figure | v0 document | Printed by `pnpm measure` |
|---|---|---|
| Contract set, at least one axis determined | 94 / 202 | 94 / 202 |
| Contract set, both axes | 68 / 202 | 68 / 202 |
| Contract set, citation on the pinned page | 76 | 76 / 201 (one remark sits in a document with no paired specification) |
| Contract set, citing only another document | 13 | 13 |
| Contract set, rejected by guards / model errors / undetermined by the model | 42 / 2 / 64 | 42 / 2 / 64 |
| Contract set, right page among the candidates | 171 / 202 | 171 / 201 (search as of step 10) |
| Contract set, same axes on a rerun, determined pairs | 7 / 24 | 7 / 24 |
| Drawings set, at least one axis / both axes | 9 / 69, 4 / 69 | 9 / 69, 4 / 69 |
| Drawings set, rejected by guards / undetermined by the model | 11 / 49 | 11 / 49 |
| Drawings set, same axes on a rerun, determined pairs | 1 / 10 | 1 / 10 |

The v0 line "521 entries, 454 comments" covered all 91 files; these two projects hold 268 / 202 /
66 skipped and 69 / 69 / 0, with a reconciliation gap of 0 in both.

### Baseline figures (40 comments, 3 runs)

| Figure | Contract set | Drawings set |
|---|---|---|
| Comments with a candidate (planned calls per run) | 40 / 40 | 40 / 40 |
| Candidates containing the pinned page (search recall proxy) | 35 / 39 (89.7 %, [76.4–95.9]) | undefined: 0 of 17 drawing returns pair with a specification |
| At least one axis determined, run 1 (runs 1 / 2 / 3) | 19 / 40 (47.5 %, [32.9–62.5]) (19 / 21 / 16) | 5 / 40 (12.5 %, [5.5–26.1]) (5 / 4 / 4) |
| Both axes determined, run 1 (runs) | 12 / 40 (30.0 %, [18.1–45.4]) (12 / 12 / 14) | 2 / 40 (5.0 %, [1.4–16.5]) (2 / 1 / 1) |
| Citation on the pinned page, run 1 (runs) | 15 / 39 (38.5 %, [24.9–54.1]) (15 / 17 / 13) | undefined |
| Same, among comments that cite | 15 / 19 (78.9 %, [56.7–91.5]) | undefined |
| Citations on the pinned page / all citations | 28 / 48 (58.3 %) | undefined |
| Rejected by the guards, run 1 (runs) | 13 (13 / 8 / 9) | 6 (6 / 6 / 8) |
| Left undetermined by the model, run 1 (runs) | 8 (8 / 11 / 15) | 29 (29 / 30 / 28) |
| Model errors | 0 | 0 |
| Time per call, median / 90th percentile | 35.4 s / 95.5 s (n 120) | 13.0 s / 39.7 s (n 120) |
| Tokens per call, input / output (mean) | 9 945 / 4 381 | 9 491 / 1 778 |
| Cost per comment (one assessment, list price above) | USD 0.0082 | USD 0.0050 |

### Agreement over 3 runs

A comment agrees on an axis when its three runs give the same value. "Determined" restricts to the
comments not undetermined in every run on that axis.

| Agreement | Contract set | Drawings set |
|---|---|---|
| Technical merit, all comments | 25 / 40 (62.5 %, [47.0–75.8]) | 37 / 40 (92.5 %, [80.1–97.4]) |
| Contract status, all comments | 19 / 40 (47.5 %, [32.9–62.5]) | 32 / 40 (80.0 %, [65.2–89.5]) |
| Both axes, all comments | 16 / 40 (40.0 %, [26.3–55.4]) | 32 / 40 (80.0 %, [65.2–89.5]) |
| Technical merit, determined | 4 / 19 (21.1 %, [8.5–43.3]) | 0 / 3 (0.0 %, [0.0–56.1]) |
| Contract status, determined | 6 / 27 (22.2 %, [10.6–40.8]) | 1 / 9 (11.1 %, [2.0–43.5]) |
| Both axes, determined | 3 / 27 (11.1 %, [3.9–28.1]) | 1 / 9 (11.1 %, [2.0–43.5]) |
| Runs 1-2 only, both axes, determined (the v0 definition) | 7 / 27 (25.9 %, [13.2–44.7]) | 1 / 8 (12.5 %, [2.2–47.1]) |
| Stable and determined on at least one axis | 8 / 40 (20.0 %, [10.5–34.8]) | 1 / 40 (2.5 %, [0.4–12.9]) |
| Stable and determined on both axes | 2 / 40 (5.0 %, [1.4–16.5]) | 0 / 40 (0.0 %, [0.0–8.8]) |

The high agreement of the drawings set is agreement on `undetermined`: among the comments where
the model takes a position, the three runs agree on both axes in 1 of 9.

### Does the baseline reproduce v0?

Rule fixed before the runs: a count of v0 on the same 40 comments (`legacy_on_sample`) is
reproduced when its distance to the median of the three runs is at most the spread (max − min) of
the runs. This rule alone raises a false alarm about one time in five.

| Count on the 40 sampled comments | v0 | Runs (median, spread) | Reproduced |
|---|---|---|---|
| Contract, at least one axis | 24 | 19 / 21 / 16 (19, 5) | yes (5 ≤ 5) |
| Contract, both axes | 16 | 12 / 12 / 14 (12, 2) | no (4 > 2) |
| Contract, citation on the pinned page | 20 / 39 | 15 / 17 / 13 (15, 4) | no (5 > 4) |
| Contract, same axes as run 1 | 20 / 40 | — | — |
| Drawings, at least one axis | 5 | 5 / 4 / 4 (4, 1) | yes |
| Drawings, both axes | 2 | 2 / 1 / 1 (1, 1) | yes |

Two contract counts are lower than v0 by more than the run-to-run spread. The difference mixes
instability with the changes of step 10 (candidate order: quoted articles take at most half the
candidates; guards counting letters after NFKC), so it cannot be attributed to either. With 40
comments, only a shift of about 20 points is visible on a ratio; the intervals are optimistic, a
third of the contract remarks coming from one document.

### Not measured by this baseline

- Whether a proposal is right: practitioner judgment, pending.
- The search recall proxy on drawings: the drawing returns are not specification documents, so
  no fragment can sit on their pages.
- The cost actually billed by the gateway.

## OCR gate (step 15)

```bash
pnpm measure <drawings project> --ocr-gate
```

No model call. For each callout of the drawings set, pdf.js renders the zone it points at (a
200 pt square around the start of its callout line, else its rectangle enlarged by 100 pt),
without the annotations, at 300 dpi; the local Tesseract (French and English data, no network)
reads it. A callout counts as read when its zone yields at least three words of confidence 60 or
more, each with at least two letters or digits.

| Figure | Value |
|---|---|
| Callouts whose zone yields at least 3 words | **42 / 69 (60.9 %, [49.1–71.5])** |
| Zone from the callout line: read / total | 32 / 50 |
| Zone from the rectangle: read / total | 10 / 19 |
| Drawing returns holding the callouts | 17 |
| Render failures / OCR failures | 0 / 0 |
| Median usable words per zone | 4 |
| Median time per zone (rendering process and OCR, download excluded) | 0.51 s |

**Gate: passed** (threshold 50 %), steps 15 and 16 go on. The lower bound of the interval is
under 50 %, and the interval is optimistic: it treats the 69 zones as independent while they
cluster on 17 sheets. On another sample of the same kind the gate could fail. The figure counts words, not
useful words: a dimension, a grid reference or a title-block entry in the zone counts as much as
the equipment label the remark is about. An honest measure of usable context needs a person to
mark, on a seeded sample of about 30 zones, whether the words name what the remark designates.
The floor, the zone size and the segmentation were set before this run and not tuned on it.
Whether the words help the assessment is measured by step 16, not here.
