# Measurement M-sprinkler (R70)

The measurement that ends trade package 4 (`docs/ROADMAP.md`, R70): on real sprinkler hydraulic
notes, **counts only**, the first sampled audit of the sprinkler rules and of the datasheet
comparison on sprinkler equipment. This file holds what the tool computes and the thresholds,
**dated 2026-12-07 and written before any run and before any real note** (the figures are the
ones M-CVCD, M-CFO and M-CFA fixed that day; the file was committed on 2026-12-08). The figures go
to `docs/MEASUREMENT-v3.md`, from a reviewer's recorded verdicts. **M-sprinkler is pending: it needs
real sprinkler notes and a sprinkler practitioner, and neither has been given.** Nothing here is a
figure: no run on real notes has been made and none is invented.

```bash
pnpm audit:sample --project <uuid> --sprinkler    # draws a campaign (R5b) and prints its sprinkler sample
pnpm audit:sample --report <campaign> --sprinkler # the sprinkler sample of a campaign, judged
```

Code: `evals/lib/sprinkler.ts` (subjects, thresholds), `evals/lib/trade-sample.ts` (judgement and
report, shared with M-CVCD, M-CFO and M-CFA), `scripts/audit-sample.ts`, and in the database
`sampled_audit_report_by_trade` (migration `20270111101200`, unchanged: the trade is an argument).
Tests: `tests/unit/sprinkler.test.ts` (judgement against a hand computation),
`tests/db/sampled-audit-sprinkler.test.ts` (the command on a fabricated project with sprinkler and
low-current checks).

## 1. The sprinkler sample

As M-CFO and M-CFA (`evals/CFO.md`, `evals/CFA.md`, section 1): **the lines of a campaign for the
results of the sprinkler work packages**, cut in the database by the work package of the checked
deliverable, else of its requirement, and for a datasheet row by the package of the compared
datasheet. The subjects measured: the generic rules (`threshold` carries a length, a pressure or a
flow of a sprinkler requirement), the generic kinds a trade reuses (`ratio_min`, `ratio_max`,
`sum_balance`, `classification_match` for the hazard class), the six sprinkler rules of R65 to R67
(`sprinkler_design_flow`, `head_discharge`, `sprinkler_pressure_vs_path`,
`hazen_williams_consistency`, `water_supply_vs_demand`, `tank_volume`) and the datasheet comparison
(R69). The campaign itself is not restricted to them, for the reason `evals/CVCD.md` gives.

Not in the sample, said plainly: the heads and installations reconciliation of R68
(`sprinkler_reconciliation`) is a computed list with feedback, not a check result or a datasheet
row, and the sampled audit draws only those two kinds, so it has no sample here, as R61's table had
none in M-CFA. The subject is nevertheless listed among the measured ones and among the zero-miss
ones (`evals/lib/sprinkler.ts`), so that if the audit ever draws it, no miss is tolerated; today
that line stays empty. The calculation-note inventory (R19) is counted by hand (section 2).

## 2. What is counted, and by whom

| Count | Source | By |
|---|---|---|
| Rule and datasheet results reviewed, agreed, wrong, missed, per subject and stratum | the campaign (`--sprinkler`) | the tool, from the reviewer's verdicts on the audit screen |
| Items the inventory proposes on each note, items the practitioner lists, items in both | the notes screen and the practitioner's own list | the practitioner, by hand |
| Items covered by a rule (a note item bound to a check) | the notes screen | the practitioner, by hand |
| Gaps of the sprinkler reconciliation (R68: valve sets and head counts against the note, the schedules and the drawings), confirmed or rejected by the practitioner | the sprinkler screen | the practitioner, by hand |
| Minutes to check a note with the tool and without it | a timed session | the practitioner, by hand |

Only counts, ratios and durations leave the deployment: no note, passage, name or file name.

## 3. Thresholds (2026-12-07, before any run)

Automatic, judged by `pnpm audit:sample --sprinkler` per subject version and stratum, once every
drawn item of the stratum is reviewed (`incomplete` before, `not drawn` for an empty stratum):

| Stratum | Threshold | Why |
|---|---|---|
| `no_gap`, generic ratios and balances | miss rate at most 5 % | As M-CVCD: a result that finds no gap and hides one is the failure feedback never sees |
| `no_gap`, the six sprinkler rules, `threshold`, datasheet comparison and the reconciliation | no missed item | The sprinkler rules are fire safety subjects (a design flow, a path pressure, a supply or a tank that cannot cover the demand fails when the fire comes); `threshold` carries the sprinkler requirements stated in a plain length, pressure or flow; the datasheet comparison holds heads, fire pumps and valve sets, which a subject cannot tell apart from the rest |
| `finding` | false-alarm rate at most 20 % | False alarms cost review time; feedback already reports part of them |
| `other` | none | A sanity look at results that could not be computed |

A rate is judged from at least 30 reviewed items of the stratum; below that the verdict is
`too few`, except a missed item under the no-miss threshold, which is `not met` at any count. The
figures are M-CVCD's, M-CFO's and M-CFA's, so that the trades are read alike; at 30 reviewed and
none missed the upper bound of the miss rate is 11.4 %, a floor for reading the figure, not proof,
and a threshold met on one campaign is **not** a validation. Only a practitioner's recorded review
moves a rule or a feature to `validated`.

By hand, recorded in `docs/MEASUREMENT-v3.md`:

| Count | Threshold |
|---|---|
| Inventory recall (items in both / items the practitioner lists) | at least 80 % |
| Inventory precision (items in both / items the inventory proposes) | at least 80 % |
| Reconciliation gaps the tool lists that the practitioner confirms | reported, no threshold |
| Time to check a note, with the tool over without it | at most 1 |
| Items covered by a rule | reported, no threshold |

## 4. Not measured here

Real notes (the gate: **pending, no real sprinkler note and no practitioner have been given**);
the drawings source of R68 (R21's measurement on real drawings is pending, and heads are never
counted in a drawing); a live model on the datasheet bench (`evals/DATASHEET.md`, no budget); the
licensed rule book of the deployer (imported per deployment, R17, never in the repository).
