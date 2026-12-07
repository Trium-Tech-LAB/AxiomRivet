# Measurement M-CFO (R56)

The measurement that ends trade package 2 (`docs/ROADMAP.md`, R56): on real electrical power
(CFO) notes, **counts only**, the first sampled audit of the electrical rules and of the datasheet
comparison on electrical equipment. This file holds what the tool computes and the thresholds,
**written on 2026-12-07, before any run**. The figures go to `docs/MEASUREMENT-v3.md`, from a
reviewer's recorded verdicts; until then R56 is "built, gate pending". Nothing here is a figure:
no run on real notes has been made.

```bash
pnpm audit:sample --project <uuid> --cfo    # draws a campaign (R5b) and prints its CFO sample
pnpm audit:sample --report <campaign> --cfo # the CFO sample of a campaign, judged
```

Code: `evals/lib/cfo.ts` (subjects, thresholds), `evals/lib/trade-sample.ts` (judgement and
report, shared with M-CVCD), `scripts/audit-sample.ts`, and in the database
`sampled_audit_report_by_trade` (migration `20270111101200`). Tests: `tests/unit/cfo.test.ts`
(judgement against a hand computation), `tests/db/sampled-audit-cfo.test.ts` (the command on a
fabricated project with electrical and HVAC checks).

## 1. The CFO sample

A campaign of R5b (`evals/AUDIT.md`) draws per subject and stratum. Since 1.3 a subject is shared
by trades: `threshold` checks an HVAC flow and a stated emergency illuminance, the datasheet
comparison reads an air handling unit and a switchboard. The CFO sample is therefore **the lines
of a campaign for the results of the electrical power work packages**, cut in the database:

- a check result belongs to the work package of the deliverable it checks, else of its
  requirement; a datasheet row to the package of the compared datasheet; a result of no work
  package is in no trade's sample (it stays in the full report);
- the population of each stratum is counted again for those packages over the campaign's period
  (results are insert-only), and the items drawn among them keep their latest verdict. A draw that
  is uniform within a stratum stays uniform within the part of it a trade holds, so a rate read
  here is the rate of the trade's results; its interval is wider, the trade's items being fewer;
- the subjects measured: the generic rules (`threshold`, the velocities, the ratios, the balance,
  the classes) and the electrical rules of R50 to R53, and the datasheet comparison (R55).

The campaign itself is not restricted to them, for the reason `evals/CVCD.md` gives: a restricted
campaign would move the start of the project's next campaign. M-CVCD uses the same cut since R56
(HVAC and smoke control packages).

Not in the sample: the emergency lighting reconciliation (R54) is a computed list with feedback
and no row-by-row audit, like the smoke control reconciliation (R27); the calculation-note
inventory (R19) is counted by hand (section 2).

## 2. What is counted, and by whom

| Count | Source | By |
|---|---|---|
| Rule and datasheet results reviewed, agreed, wrong, missed, per subject and stratum | the campaign (`--cfo`) | the tool, from the reviewer's verdicts on the audit screen |
| Items the inventory proposes on each note, items the practitioner lists, items in both | the notes screen and the practitioner's own list | the practitioner, by hand |
| Items covered by a rule (a note item bound to a check) | the notes screen | the practitioner, by hand |
| Emergency lighting units missing or extra, confirmed or rejected by the practitioner | the emergency lighting screen | the practitioner, by hand |
| Gaps flagged, confirmed or rejected by the practitioner | the campaign's `finding` strata | the tool |
| Minutes to check a note with the tool and without it | a timed session | the practitioner, by hand |

Only counts, ratios and durations leave the deployment: no note, passage, name or file name.

## 3. Thresholds (2026-12-07, before any run)

Automatic, judged by `pnpm audit:sample --cfo` per subject version and stratum, once every drawn
item of the stratum is reviewed (`incomplete` before, `not drawn` for an empty stratum):

| Stratum | Threshold | Why |
|---|---|---|
| `no_gap`, power balance, current ratings, voltage drop, generic ratios and balances | miss rate at most 5 % | As M-CVCD: a result that finds no gap and hides one is the failure feedback never sees |
| `no_gap`, breaking capacity rules, `emergency_illuminance`, `threshold` and datasheet comparison | no missed item | A device that cannot break the fault current is a fire risk; `emergency_illuminance` carries the stated emergency lighting illuminance (R54, fire safety: its `no_gap` results are hidden from users but drawn and reviewed here); `threshold` still carries an emergency illuminance whose text names none of the terms the database looks for, and the datasheet comparison emergency luminaires, which a subject cannot tell apart from the rest. `emergency_illuminance` added on 2026-12-07 with the maintainer's decision, before any run |
| `finding` | false-alarm rate at most 20 % | False alarms cost review time; feedback already reports part of them |
| `other` | none | A sanity look at results that could not be computed |

A rate is judged from at least 30 reviewed items of the stratum; below that the verdict is
`too few`, except a missed item under the no-miss threshold, which is `not met` at any count. The
figures are M-CVCD's, so that both trades are read alike; the same reading applies (`evals/CVCD.md`,
section 3): at 30 reviewed and none missed the upper bound of the miss rate is 11.4 %, a floor for
reading the figure, not proof, and a threshold met on one campaign is **not** a validation.

By hand, recorded in `docs/MEASUREMENT-v3.md`:

| Count | Threshold |
|---|---|
| Inventory recall (items in both / items the practitioner lists) | at least 80 % |
| Inventory precision (items in both / items the inventory proposes) | at least 80 % |
| Emergency lighting units the reconciliation lists that the practitioner confirms | reported, no threshold |
| Time to check a note, with the tool over without it | at most 1 |
| Items covered by a rule | reported, no threshold |

## 4. Not measured here

Real notes (the gate); the cable sizing chain against the deployer's own tables (R51 runs on
invented tables in the tests; a real run needs the deployer's licensed tables imported, R17);
discrimination between protective devices (R53 lists it for human review only, it computes
nothing); the drawings source of the emergency lighting reconciliation (R21's measurement on real
drawings is pending); a live model on the datasheet bench (`evals/DATASHEET.md`, no budget).
