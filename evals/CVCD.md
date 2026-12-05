# Measurement M-CVCD (R30)

The measurement that ends trade package 1 (`docs/ROADMAP.md`, R30): on real HVAC and smoke
control notes, **counts only**, the first sampled audit of the CVCD rules and features. This file
holds what the tool computes and the thresholds, **written on 2026-12-05, before any run**. The
figures go to `docs/MEASUREMENT-v3.md`, from a reviewer's recorded verdicts; until then R30 is
"built, gate pending". Nothing here is a figure: no run on real notes has been made.

```bash
pnpm audit:sample --project <uuid> --cvcd    # draws a campaign (R5b) and prints its CVCD sample
pnpm audit:sample --report <campaign> --cvcd # the CVCD sample of a campaign, judged
```

Code: `evals/lib/cvcd.ts` (subjects, thresholds, judgement, report), `scripts/audit-sample.ts`.
Tests: `tests/unit/cvcd.test.ts` (judgement against a hand computation),
`tests/db/sampled-audit-cvcd.test.ts` (the command on a fabricated project with CVCD notes).

## 1. The CVCD sample

A campaign of R5b (`evals/AUDIT.md`) draws per subject and stratum, and rates are given per
subject and stratum only. The CVCD sample is therefore **the CVCD subjects' lines of a campaign**:

- every rule a check runs: in 0.9 all of them are HVAC or smoke control rules (R3, R20, R24, R25,
  R27, R29);
- the datasheet comparison (R22, R28).

The campaign itself is not restricted to them: a restricted campaign would move the start of the
project's next campaign and drop the other subjects' results from every later audit (a campaign
starts where the previous one ended, `evals/AUDIT.md`). The other subjects' items are drawn and
reviewed as in any campaign; `--cvcd` prints only the CVCD lines. When a later trade (R49 onwards)
adds rules or reuses `threshold`, the cut must move to the trade of the result's work package, in
the database.

Not in the sample: the calculation-note inventory (R19) has no validation subject, no feedback
and no audit population yet (`docs/BUILD-STATUS.md`, R19); its recall and precision are counted by
hand (section 2).

## 2. What is counted, and by whom

| Count | Source | By |
|---|---|---|
| Rule and datasheet results reviewed, agreed, wrong, missed, per subject and stratum | the campaign (`--cvcd`) | the tool, from the reviewer's verdicts on the audit screen |
| Items the inventory proposes on each note, items the practitioner lists, items in both | the notes screen and the practitioner's own list | the practitioner, by hand |
| Items covered by a rule (a note item bound to a check) | the notes screen | the practitioner, by hand |
| Gaps flagged, confirmed or rejected by the practitioner | the campaign's `finding` strata | the tool |
| Minutes to check a note with the tool and without it | a timed session | the practitioner, by hand |

Only counts, ratios and durations leave the deployment: no note, passage, name or file name.

## 3. Thresholds (2026-12-05, before any run)

Automatic, judged by `pnpm audit:sample --cvcd` per CVCD subject version and stratum, once every
drawn item of the stratum is reviewed (`incomplete` before, `not drawn` for an empty stratum):

| Stratum | Threshold | Why |
|---|---|---|
| `no_gap`, HVAC rules and datasheet comparison | miss rate at most 5 % | A result that finds no gap and hides one is the failure feedback never sees |
| `no_gap`, smoke control rules (fire safety) | no missed item | Life safety: a not-shown result hiding a gap is never accepted |
| `finding` | false-alarm rate at most 20 % | False alarms cost review time; feedback already reports part of them |
| `other` | none | A sanity look at results that could not be computed |

Each rate is printed with its 95 % Wilson interval; at 30 reviewed `no_gap` and none missed the
upper bound is 11.4 % (`evals/AUDIT.md`). A threshold met on one campaign is **not** a
validation: moving a rule to `validated` stays the validator's decision, on the guideline of
`evals/AUDIT.md` (at least 60 reviewed `no_gap`, none missed).

By hand, recorded in `docs/MEASUREMENT-v3.md`:

| Count | Threshold |
|---|---|
| Inventory recall (items in both / items the practitioner lists) | at least 80 % |
| Inventory precision (items in both / items the inventory proposes) | at least 80 % |
| Time to check a note, with the tool over without it | at most 1 |
| Items covered by a rule | reported, no threshold |

80 % is the PRD's figure for right references, reused as a floor; it is a measurement target of
this tool, not a normative value of the trade.

## 4. Not measured here

Real notes (the gate); the inventory's quality on fabricated notes (`tests/db/note-inventory.test.ts`
checks its citations, not its recall); acoustics (R26, not built); equipment tags (R21) and the
reconciliation of R27.
