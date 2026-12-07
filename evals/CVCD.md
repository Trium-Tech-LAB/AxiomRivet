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

- every rule a check runs on an HVAC or smoke control package: the general rules (R3), the
  generic kinds (R20) and the rules of R24, R25, R27 and R29;
- the datasheet comparison (R22, R28).

The campaign itself is not restricted to them: a restricted campaign would move the start of the
project's next campaign and drop the other subjects' results from every later audit (a campaign
starts where the previous one ended, `evals/AUDIT.md`). The other subjects' items are drawn and
reviewed as in any campaign; `--cvcd` prints only the CVCD lines.

Amended 2026-12-07 (R56), before any run: 1.3 adds electrical rules and reuses `threshold` and the
datasheet comparison, so the sample is now also cut by the trade of the result's work package, in
the database (`sampled_audit_report_by_trade`, the HVAC and smoke control packages; the cut is
described in `evals/CFO.md`, section 1), and the electrical rules are not CVCD subjects. The
thresholds are unchanged.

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
| `no_gap`, HVAC rules | miss rate at most 5 % | A result that finds no gap and hides one is the failure feedback never sees |
| `no_gap`, smoke control rules and datasheet comparison | no missed item | Life safety: a not-shown result hiding a gap is never accepted. The datasheet comparison is one subject for HVAC and smoke damper datasheets, so it takes the stricter threshold |
| `finding` | false-alarm rate at most 20 % | False alarms cost review time; feedback already reports part of them |
| `other` | none | A sanity look at results that could not be computed |

A rate is judged from at least 30 reviewed items of the stratum; below that the verdict is
`too few`, except a missed item under the no-miss threshold, which is `not met` at any count.

Each rate is printed with its 95 % Wilson interval; at 30 reviewed `no_gap` and none missed the
upper bound is 11.4 % (`evals/AUDIT.md`), so even `met` at 30 does not show a miss rate under
5 %: it is a floor for reading the figure, not proof. A threshold met on one campaign is **not** a
validation: moving a rule to `validated` stays the validator's decision, on the guideline of
`evals/AUDIT.md` (at least 60 reviewed `no_gap`, none missed).

Amended 2026-12-05, still before any run, after the branch's review: the datasheet comparison's
`no_gap` moved from the 5 % row to the no-miss row, and the minimum of 30 reviewed items and the
`too few` verdict were added. The first version judged a stratum from a single item.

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
