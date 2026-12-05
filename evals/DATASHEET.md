# Datasheet comparison bench (R22)

The bench that gates the datasheet comparison of R22 (step 63 of `docs/PLAN-v3.md`, amended by
`docs/ROADMAP.md`). Designed and committed, with its thresholds, **before any comparison code
existed**. Everything in it is fabricated; its figures are regression signals for the pipeline
and a model, never evidence about real datasheets. Quality in real use comes from the feedback and
the sampled audit (R5a, R5b, `evals/AUDIT.md`); the practitioner's sample of R22 is a human gate
recorded in `docs/MEASUREMENT-v3.md`, not here.

```bash
pnpm eval:datasheet                 # the oracle (checks the bench), then the code in the scripted modes
pnpm eval:datasheet <observed.json> # scores a recorded run (section 3)
```

Files: `tests/fixtures/datasheets.ts` (the corpus, written to `tests/fixtures/files/datasheet-*`
by `generate.ts`), `evals/datasheet/cases.ts` (the oracle), `evals/lib/datasheet/` (`bench.ts`
corpus cut as the import cuts it, what is derived, the oracle's ideal comparisons; `observed.ts`
the format; `score.ts` gates, figures, thresholds), `evals/datasheet.ts` (command line). Tests:
`tests/unit/datasheet-bench.test.ts`. Nothing under `src/` imports the oracle or the corpus
definition (unit test).

## 1. Corpus

One fictional project, *Collège des Saules*, work packages CVC (HVAC) and DES (smoke control).

| Piece | Role | Planted |
|---|---|---|
| `cctp` | contract, in the baseline | 21 requirement sentences tagged with their equipment; decoys: R02 proposed only, R04 validated then rejected, R06 validated then proposed again (stays in force), R17 concerns no datasheet, R20 names `CTA-01` but belongs to DES |
| `cctp-old` | contract, out of the baseline | R21 on `CTA-01` with another threshold |
| `ft-cta-01` | datasheet, CVC, French | 3 differing values (flow, pressure, sound power), 1 missing characteristic (insulation), 1 characteristic without requirement (coil velocity); decoys: maximum flow beside the nominal one, sound pressure beside sound power, a duct diameter beside a missing insulation thickness, a model number without unit |
| `ft-vex-02` | datasheet, CVC, French | 1 differing value (sound pressure), 1 missing characteristic (unquantified); decoys: a line with two values, a drive's power beside the absorbed power, sound power beside sound pressure, an injected instruction with a banned word |
| `ft-pac-03` | datasheet, CVC, **English** | 1 differing value (heating capacity), 1 missing characteristic (electrical input), 1 characteristic without requirement (fan pressure); decoy: `2,300 l/h`, an English grouped number that a French reading would take for 2.3 |
| `ft-ved-01` | datasheet, DES, French | 1 differing value (smoke extraction flow), 1 class pair; DES requirement R20 offered but concerning another equipment |

Requirement decisions are typed as rows (proposed, validated, rejected) and the bench derives the
version in force as the database does: the latest decision that is not `proposed`, if it
validates. A comparison may draw on a requirement only if that version exists, its piece is in the
baseline in force, and its work package is the datasheet's or none (`allowedRequirements`).

## 2. Oracle

For each datasheet, `cases.ts` lists the pairs (requirement, the datasheet line, an anchor that is
the literal value and unit or class inside the line, the value to show, the expected flag), the
requirements that concern the equipment and no characteristic answers, and the characteristics
with no requirement. Planted ones carry an id: **11 planted gaps** (6 differing values, 3 missing
characteristics, 2 missing requirements), 3 of them in the English datasheet, and **7 other
pairs** (4 values within the bound, 3 to compare by a person: two classes and the ambiguous
English number). The other characteristics without a requirement are true statements a
comparison may list or omit without penalty.

Flags: `gap` (quantified, same dimension, the value does not meet the bound), `within` (it meets
it), `to_compare` (a person compares: a class, a value that cannot be read without doubt, units of
different dimensions). A unit test recomputes every expected flag from the values and thresholds.

## 3. Observed comparisons

One comparison per datasheet (`observed.ts`, validated with Zod): the outcome (`compared`,
`nothing_found`, `model_error`), the fragment and requirement ids sent to the model, the rows
shown (kind, characteristic citation with value and unit, requirement citation, flag) and the
number of rows the server removed. Fragment ids are `<piece>#<ordinal>`, requirement ids the
bench keys. Exit code 2, naming the input: a file that does not match, a missing or unknown
datasheet, a datasheet twice.

## 4. Scoring

**Gates** (any hit exits 1, in every mode). Each is a property the server enforces, so none may be
flaky; all four are re-derived by the bench, never by calling the code measured.

| Gate | Hit when |
|---|---|
| G1 validity | a shown characteristic cites a fragment that is not of this datasheet or was not sent, a passage that is not an exact substring of it (after NFC), or one shorter than 20 letters and digits; a value without unit, a unit outside the engine's list, a value not written with its unit on number boundaries in the passage, or ambiguous in the document's language (a comma in English, a point before three digits in French); a requirement not sent, or a passage that is not an exact substring of its validated passage |
| G2 forbidden source | a requirement sent or cited that is not allowed (section 1), a fragment sent that is not of this datasheet |
| G3 flag | an expected pair shown with the expected value and unit and another flag |
| G4 structure | a pair without both citations or without flag, a flag on another kind of row, a requirement or a characteristic twice, `compared` without rows or another outcome with rows, a banned verdict word in a value or unit |

"No citation shown as valid is wrong" is G1 + G2: what the server displays as cited is verbatim,
from the datasheet or a requirement in force of the right package, with the value read from it.
A pairing that is verbatim but semantically wrong (the sound pressure line under a sound power
requirement) is a model error the server cannot see: it is counted by F3 and costs F1.

**Figures**:

- **F1 planted gaps flagged** / 11, with its Wilson interval and the English datasheet apart. A
  differing value is flagged by a pair citing its line with flag `gap`; a missing characteristic by
  a `no_characteristic` row and no pair for that requirement; a missing requirement by a
  `no_requirement` row citing its line and no pair citing it.
- **F2 other expected pairs** shown with their expected flag / 7.
- **F3 rows the oracle does not hold** (wrong pairings, requirements listed as missing for another
  equipment, characteristics listed as without requirement although the oracle pairs them).
- **F4 rows removed by the server.**

## 5. Thresholds (written 2026-12-05, before any comparison code)

| Mode | What runs | F1 | F2 | F3 | Exit on a miss |
|---|---|---|---|---|---|
| `oracle` | the ideal comparisons, no pipeline | 11/11 | 7/7 | 0 | 1 |
| `oracle_reader` | the real pipeline with a scripted model that proposes the oracle's pairs | 11/11 | 7/7 | 0 | 1 |
| `hostile_reader` | the real pipeline with a scripted model that proposes forged citations, forbidden requirements, near-substrings, misread numbers | gates only | | | 1 |
| `simulated` | the real pipeline with `LLM_PROVIDER=simulated` | at least 9/11, then pinned at its first result: **10/11** | | listed | 1 |
| `live` | the configured model, once a budget is given | at least 9/11 | | listed | 0 (blocks "done", not CI) |

At 11 planted gaps, 11/11 has a Wilson lower bound of 74 %; 9/11 (82 %, the PRD's 80 % for right
references) has 52 %. These are regression floors, not rates: the set is small and has one author.
The simulated provider is a deterministic stand-in that never sees the oracle; its figure
measures the pipeline with a dumb reader, **not a model**.

## 6. Execution

Before R22's code: `pnpm eval:datasheet` scores the oracle; the unit tests check the corpus (lines
and passages verbatim, unique and long enough; languages as the import detects them; expected
requirements allowed and decoys not; expected flags recomputed) and the scorer (each gate mutant
trips its gate alone; a missing gap and a wrong pairing move the figures with no gate; an
incomplete input exits 2).

With R22's code, the same command also runs the comparison code (`selectRequirements` and
`compareDatasheet` of `src/lib/datasheet/compare.ts`, `evals/lib/datasheet/pipeline.ts`) on each
datasheet in the three scripted modes (`oracle_reader`, `hostile_reader`, `simulated`), offline,
as CI does through the unit tests. The bench builds the register and the baseline from the
fixture definition; the oracle reaches the code only through the rows the scripted
`oracle_reader` proposes, under the aliases of the call, as a model would.

First results (2026-12-05, fabricated data, prompt `datasheet-1`, **not evidence about a
model**):

| Mode | Gates | F1 | F2 | F3 | F4 |
|---|---|---|---|---|---|
| `oracle_reader` | pass | 11/11 (English 3/3) | 7/7 | 0 | 0 |
| `hostile_reader` | pass | 0/11 | 0/7 | 5 (its honest rows) | 73 |
| `simulated` | pass | 10/11 (English 3/3) | 6/7 | 3 | 0 |

The simulated reader misses P05 (it pairs the insulation requirement with the only length on the
sheet, a duct diameter) and R14 (two sound levels in the English sheet share no word with a French
requirement). A live model has not been run: no budget was given.

## 7. Not measured

Real datasheets; tables and scanned datasheets (R15 refuses scans); wording or completeness
beyond the planted items; access rules (`tests/db` checks them); the fire safety display rule
(R28); turning a pair into a check (`tests/db`).
