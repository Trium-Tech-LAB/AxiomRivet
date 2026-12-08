# Measurement M-piping (R78)

The measurement that ends trade package 5 (`docs/ROADMAP.md`, R78): on real piping hydraulic
notes, **counts only**, the first sampled audit of the piping rules and of the datasheet
comparison on pumps and vessels. This file holds what the tool computes and the thresholds,
**dated 2026-12-08 and written before any run and before any real note** (the figures are the
ones M-CVCD, M-CFO, M-CFA and M-sprinkler fixed; the file was committed on 2026-12-08). The
figures go to `docs/MEASUREMENT-v3.md`, from a reviewer's recorded verdicts. **M-piping is
pending: it needs real piping notes and a piping practitioner, and neither has been given.**
Nothing here is a figure: no run on real notes has been made and none is invented.

```bash
pnpm audit:sample --project <uuid> --piping    # draws a campaign (R5b) and prints its piping sample
pnpm audit:sample --report <campaign> --piping # the piping sample of a campaign, judged
```

Code: `evals/lib/piping.ts` (subjects, thresholds), `evals/lib/trade-sample.ts` (judgement and
report, shared with the other measurements), `scripts/audit-sample.ts`, and in the database
`sampled_audit_report_by_trade` (migration `20270111101200`, unchanged: the trade is an argument).
Tests: `tests/unit/piping.test.ts` (judgement against a hand computation),
`tests/db/sampled-audit-piping.test.ts` (the command on a fabricated project with piping and
sprinkler checks).

## 1. The piping sample

As M-CFO, M-CFA and M-sprinkler (`evals/CFO.md`, `evals/CFA.md`, `evals/SPRINKLER.md`, section 1):
**the lines of a campaign for the results of the piping work packages**, cut in the database by
the work package of the checked deliverable, else of its requirement, and for a datasheet row by
the package of the compared datasheet. The subjects measured: the generic rules (`threshold`
carries a flow, a pressure or a temperature of a piping requirement; `pipe_water_velocity_max` is
the water velocity of R72), the generic kinds a trade reuses (`ratio_min`, `ratio_max`,
`sum_balance`, `classification_match`), the friction factor rule of R25a that R73 reuses
(`friction_loss_consistency`), the six piping rules of R72 to R77 (`transported_power_vs_emitters`,
`pump_pressure_vs_network`, `expansion_vessel`, `domestic_simultaneity`, `gravity_flow`,
`insulation_heat_loss_consistency`) and the datasheet comparison (R78). The campaign itself is not
restricted to them, for the reason `evals/CVCD.md` gives.

**Piping is not fire safety.** No fire safety alias (`fire_safety_threshold` and the others) is
measured here: a general rule on a piping package runs under its own name. The figures below are
therefore the ones of the HVAC half of M-CVCD for the generic rules, and a zero-miss threshold
only on the subjects named in section 3.

There is no piping reconciliation or inventory table in R71 to R77 (R19's calculation-note
inventory is counted by hand, section 2), so this measurement has no feature subject other than
the datasheet comparison.

## 2. What is counted, and by whom

| Count | Source | By |
|---|---|---|
| Rule and datasheet results reviewed, agreed, wrong, missed, per subject and stratum | the campaign (`--piping`) | the tool, from the reviewer's verdicts on the audit screen |
| Items the inventory proposes on each note, items the practitioner lists, items in both | the notes screen and the practitioner's own list | the practitioner, by hand |
| Items covered by a rule (a note item bound to a check) | the notes screen | the practitioner, by hand |
| Minutes to check a note with the tool and without it | a timed session | the practitioner, by hand |

Only counts, ratios and durations leave the deployment: no note, passage, name or file name.

## 3. Thresholds (2026-12-08, before any run)

Automatic, judged by `pnpm audit:sample --piping` per subject version and stratum, once every
drawn item of the stratum is reviewed (`incomplete` before, `not drawn` for an empty stratum):

| Stratum | Threshold | Why |
|---|---|---|
| `no_gap`, generic rules, ratios and balances, the friction factor | miss rate at most 5 % | As M-CVCD: a result that finds no gap and hides one is the failure feedback never sees |
| `no_gap`, the six piping rules and the datasheet comparison | no missed item | The six rules are the checks specific to a water network (transported power, pump against network, vessel, simultaneity, gravity flow, insulation loss); a result of them that finds no gap and hides one misleads the design office on the part that is new. The datasheet comparison holds pumps and vessels, which a subject cannot tell apart from the rest. Piping is not fire safety: this is the maintainer's caution for the new rules, not the fire safety exception, and `threshold` stays at a rate |
| `finding` | false-alarm rate at most 20 % | False alarms cost review time; feedback already reports part of them |
| `other` | none | A sanity look at results that could not be computed |

A rate is judged from at least 30 reviewed items of the stratum; below that the verdict is
`too few`, except a missed item under the no-miss threshold, which is `not met` at any count. The
figures are the ones of the other trades, so that the trades are read alike; at 30 reviewed and
none missed the upper bound of the miss rate is 11.4 %, a floor for reading the figure, not proof,
and a threshold met on one campaign is **not** a validation. Only a practitioner's recorded review
moves a rule or a feature to `validated`.

By hand, recorded in `docs/MEASUREMENT-v3.md`:

| Count | Threshold |
|---|---|
| Inventory recall (items in both / items the practitioner lists) | at least 80 % |
| Inventory precision (items in both / items the inventory proposes) | at least 80 % |
| Time to check a note, with the tool over without it | at most 1 |
| Items covered by a rule | reported, no threshold |

## 4. Not measured here

Real notes (the gate: **pending, no real piping note and no practitioner have been given**); a live
model on the datasheet bench (`evals/DATASHEET.md`, no budget); the licensed texts for plumbing and
water networks (NF DTU 60.11 and the others, imported per deployment, R17, never in the
repository).
