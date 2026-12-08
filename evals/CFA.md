# Measurement M-CFA (R63)

The measurement that ends trade package 3 (`docs/ROADMAP.md`, R63): on real low-current (CFA)
notes, **counts only**, the first sampled audit of the low-current rules and of the datasheet
comparison on low-current equipment. This file holds what the tool computes and the thresholds,
**written on 2026-12-07, before any run**. The figures go to `docs/MEASUREMENT-v3.md`, from a
reviewer's recorded verdicts; until then R63 is "built, gate pending". Nothing here is a figure:
no run on real notes has been made.

```bash
pnpm audit:sample --project <uuid> --cfa    # draws a campaign (R5b) and prints its CFA sample
pnpm audit:sample --report <campaign> --cfa # the CFA sample of a campaign, judged
```

Code: `evals/lib/cfa.ts` (subjects, thresholds), `evals/lib/trade-sample.ts` (judgement and
report, shared with M-CVCD and M-CFO), `scripts/audit-sample.ts`, and in the database
`sampled_audit_report_by_trade` (migration `20270111101200`, unchanged). Tests:
`tests/unit/cfa.test.ts` (judgement against a hand computation), `tests/db/sampled-audit-cfa.test.ts`
(the command on a fabricated project with low-current and electrical power checks).

## 1. The CFA sample

As M-CFO (`evals/CFO.md`, section 1): **the lines of a campaign for the results of the
low-current work packages**, cut in the database by the work package of the checked deliverable,
else of its requirement, and for a datasheet row by the package of the compared datasheet. The
subjects measured: the generic rules (`threshold` carries a link or loop length), the low-current
rules of R58 to R60 (`power_budget`, `battery_autonomy`, `loop_capacity`) and the datasheet
comparison (R62). The campaign itself is not restricted to them, for the reason `evals/CVCD.md`
gives.

Not in the sample: the correspondence table of the fire safety system reconciled with smoke
control (R61) is a computed list with feedback and no row-by-row audit, like R27 and R54; the
calculation-note inventory (R19) is counted by hand (section 2).

## 2. What is counted, and by whom

| Count | Source | By |
|---|---|---|
| Rule and datasheet results reviewed, agreed, wrong, missed, per subject and stratum | the campaign (`--cfa`) | the tool, from the reviewer's verdicts on the audit screen |
| Items the inventory proposes on each note, items the practitioner lists, items in both | the notes screen and the practitioner's own list | the practitioner, by hand |
| Items covered by a rule (a note item bound to a check) | the notes screen | the practitioner, by hand |
| Gaps of the correspondence table against smoke control, confirmed or rejected by the practitioner | the fire safety system screen | the practitioner, by hand |
| Minutes to check a note with the tool and without it | a timed session | the practitioner, by hand |

Only counts, ratios and durations leave the deployment: no note, passage, name or file name.

## 3. Thresholds (2026-12-07, before any run)

Automatic, judged by `pnpm audit:sample --cfa` per subject version and stratum, once every drawn
item of the stratum is reviewed (`incomplete` before, `not drawn` for an empty stratum):

| Stratum | Threshold | Why |
|---|---|---|
| `no_gap`, generic ratios and balances | miss rate at most 5 % | As M-CVCD: a result that finds no gap and hides one is the failure feedback never sees |
| `no_gap`, power budgets, battery autonomy, loop capacity, `threshold` and datasheet comparison | no missed item | The three low-current rules are fire safety subjects (a panel whose battery or loop cannot hold its devices fails when the fire comes); `threshold` carries the length of a detection loop; the datasheet comparison holds fire alarm panels, which a subject cannot tell apart from the rest |
| `finding` | false-alarm rate at most 20 % | False alarms cost review time; feedback already reports part of them |
| `other` | none | A sanity look at results that could not be computed |

A rate is judged from at least 30 reviewed items of the stratum; below that the verdict is
`too few`, except a missed item under the no-miss threshold, which is `not met` at any count. The
figures are M-CVCD's and M-CFO's, so that the trades are read alike; at 30 reviewed and none
missed the upper bound of the miss rate is 11.4 %, a floor for reading the figure, not proof, and
a threshold met on one campaign is **not** a validation.

By hand, recorded in `docs/MEASUREMENT-v3.md`:

| Count | Threshold |
|---|---|
| Inventory recall (items in both / items the practitioner lists) | at least 80 % |
| Inventory precision (items in both / items the inventory proposes) | at least 80 % |
| Correspondence gaps the reconciliation lists that the practitioner confirms | reported, no threshold |
| Time to check a note, with the tool over without it | at most 1 |
| Items covered by a rule | reported, no threshold |

## 4. Not measured here

Real notes (the gate); the detection zones of the correspondence table (entered, compared with
nothing: R61); the drawings source of R61 (R21's measurement on real drawings is pending); a live
model on the datasheet bench (`evals/DATASHEET.md`, no budget).
