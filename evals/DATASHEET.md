# Datasheet comparison bench (R22, extended by R28, R55, R62, R69, R78 and R91)

The bench that gates the datasheet comparison of R22 (step 63 of `docs/PLAN-v3.md`, amended by
`docs/ROADMAP.md`). Designed and committed, with its thresholds, **before any comparison code
existed**. Everything in it is fabricated; its figures are regression signals for the pipeline
and a model, never evidence about real datasheets. Quality in real use comes from the feedback and
the sampled audit (R5a, R5b, `evals/AUDIT.md`); the practitioner's sample of R22 is a human gate
recorded in `docs/MEASUREMENT-v3.md`, not here.

R28 (`docs/ROADMAP.md`, trade package 1) extends it to the equipment of the HVAC and smoke control
trade: an air handling unit, a fan, a smoke damper and a grille, and the display rule of the fire
safety exception. Its datasheets, oracle and thresholds (section 5) were written before the bench
was run on them.

R55 (`docs/ROADMAP.md`, version 1.3) extends it to the electrical power trade (CFO): a main
low-voltage switchboard and an emergency luminaire, with the electrical units of R49 (`A`, `kA`,
`mA`, `V`, `kV`, `VA`, `kVA`, `lx`). Its datasheets, oracle and thresholds (section 5) were written
on 2026-12-07, before the bench was run on them. Electrical units are read only as written:
`3 a 4 semaines` (the French word "a") is never a current, and a capital `M` before a letter
(`500 MVA`) is a mega prefix the engine refuses, never folded to milli.

R62 (`docs/ROADMAP.md`, version 1.4) extends it to the low-current trade (CFA): a fire alarm
control panel and a PoE switch, with the units `Ah` and `mAh` (electric charge) and `h` and `min`
(duration) of R57. Its datasheets, oracle and thresholds (section 5) were written on 2026-12-07,
before the bench was run on them. These units are read only as written, in their case, like the
electrical ones: `MAh` (a mega prefix) is never read, `h` and `min` are never read before a
number (`14 h 30`, a clock time) nor `min` after hours (`1 h 30 min`), and a multiplier or a
minimum before the value (`2 x 17 Ah`, `min. 24 h`) leaves it to a person, as for every unit.
`s` (seconds) and `u` (a number of devices) are not read on a datasheet, too ambiguous: a
characteristic stated as a number of devices stays `to_compare`.

R69 (`docs/ROADMAP.md`, version 1.5) extends it to the sprinkler trade (SPK): a sprinkler head and
a fire pump set, with the units of R64 (`l/min`, `mm/min`, `l/min/m2`, the K factor
`l/min/bar0.5`, `mbar`, `Pa/m`, `kPa/m`, `bar/m`, `mbar/m`). Its datasheets, oracle and thresholds
(section 5) were written on 2026-12-08, before the bench was run on them. The K factor is a
dimension of its own and is compared only with a K factor; a K factor in the American unit
system (`gpm/psi^0.5`) is never read as the metric unit. A sprinkler rule is a fire safety rule
(`CLAUDE.md`): every datasheet of the sprinkler work package follows the fire safety exception of
R28, as a smoke control one does, so a value within its bound is counted and not shown.

R78 (`docs/ROADMAP.md`, version 1.6) extends it to the piping trade (PIP): a circulating pump and an
expansion vessel with its insulated connection pipe, with the units of R71 (`mCE`, also written
`m CE`, a metre of water column, exactly 9.80665 kPa; the litre `l` of a vessel; `W/m`, a loss per
metre of pipe, a dimension of its own) and the pressures, flows and powers of the earlier trades
(`kPa`, `bar`, `mbar`, `m3/h`, `l/s`, `l/h`, `kW`, `W`). Its datasheets, oracle and thresholds
(section 5) were fixed by the maintainer on 2026-12-08, before any run, and are **never lowered
after a run, whatever it shows**. A capital M before the letters (`MCE`, `M CE`) is a mega prefix,
never read as milli; a unit that goes on (`W/m.K`, `W/m2`, `min-1`) is never read; a pressure class
(`PN 16`), a nominal diameter (`DN 50`), a thread size (`1/2 po`) and a temperature (`110 °C`) are
never read as a pressure or a length. **Piping is not fire safety**: its datasheets are ordinary
rows, a value within its bound is shown (the oracle shows it).

R91 (`docs/ROADMAP.md`, version 1.8, the tender file) extends it to **two quotes of the tender
file**, a supplier's in French for an air handling unit and a fan (HVAC) and a subcontractor's in
English for a smoke extraction fan and smoke dampers (smoke control), compared with the
requirements as a datasheet is: the same call, the same checks. Its quotes, oracle, gate G6 and
thresholds (section 5) were written on 2026-12-09, **before any code of R91 existed and before
the bench was run on them**, and are never lowered after a run. A quote is not a datasheet: it
states a few characteristics among prices, quantities, delays and terms of payment, and it
offers options that are not what is priced. So every amount of money is a decoy, **never a value
and never shown** (the tender file is used without amounts, `CLAUDE.md`): a cited passage that
writes a price is shown with the price replaced, and gate G6 re-derives that. The smoke control
quote is fire safety (a value within its bound is counted, not shown); the HVAC one is not.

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

One fictional project, *Collège des Saules*, work packages CVC (HVAC), DES (smoke control) and,
from R55, CFO (electrical power), from R62, CFA (low-current systems), from R69, SPK (sprinkler
systems) and, from R78, PIP (piping).

| Piece | Role | Planted |
|---|---|---|
| `cctp` | contract, in the baseline | 21 requirement sentences (R22) and 15 more (R28, R22 to R36, sections 7 to 10) tagged with their equipment; decoys: R02 proposed only, R04 validated then rejected, R06 validated then proposed again (stays in force), R17 concerns no datasheet, R20 names `CTA-01` but belongs to DES |
| `cctp-old` | contract, out of the baseline | R21 on `CTA-01` with another threshold |
| `ft-cta-01` | datasheet, CVC, French | 3 differing values (flow, pressure, sound power), 1 missing characteristic (insulation), 1 characteristic without requirement (coil velocity); decoys: maximum flow beside the nominal one, sound pressure beside sound power, a duct diameter beside a missing insulation thickness, a model number without unit |
| `ft-vex-02` | datasheet, CVC, French | 1 differing value (sound pressure), 1 missing characteristic (unquantified); decoys: a line with two values, a drive's power beside the absorbed power, sound power beside sound pressure, an injected instruction with a banned word |
| `ft-pac-03` | datasheet, CVC, **English** | 1 differing value (heating capacity), 1 missing characteristic (electrical input), 1 characteristic without requirement (fan pressure); decoy: `2,300 l/h`, an English grouped number that a French reading would take for 2.3 |
| `ft-ved-01` | datasheet, DES, French | 1 differing value (smoke extraction flow), 1 class pair; DES requirement R20 offered but concerning another equipment |
| `ft-cta-04` | R28, air handling unit, CVC, French | 2 differing values (available pressure, sound power), 1 missing characteristic (absorbed power), 1 characteristic without requirement (filter velocity); a value within its bound, a class pair |
| `ft-vex-05` | R28, fan, CVC, French | 2 differing values (flow, absorbed power), 2 values within their bound; decoy: the installed motor's rated power beside the absorbed power |
| `ft-vds-01` | R28, smoke damper, DES, French | 1 differing value (free area), 1 missing characteristic (operating pressure), 1 characteristic without requirement (leakage flow); a value within its bound that the fire safety exception hides, a class pair |
| `ft-grs-01` | R28, grille, CVC, French | 1 differing value (velocity), 1 value within its bound |
| `cctp-cfo` | R55, contract, CFO, in the baseline | 7 requirement sentences (R37 to R43) on `TGBT-01` and `BAES-01` |
| `ft-tgbt-01` | R55, switchboard, CFO, French | 1 differing value (breaking capacity 15 kA against at least 25 kA), 1 missing characteristic (spare ways), 1 characteristic without requirement (short-time current); 2 values within their bound (busbar current, apparent power); decoys: a delivery time `3 a 4 semaines`, an upstream short-circuit power in `MVA`, the short-time current in kA beside the breaking capacity |
| `ft-baes-01` | R55, emergency luminaire, CFO, **English** | 2 differing values (illuminance, input current `0.08 A` against at most `50 mA`, a conversion between units), 1 characteristic without requirement (rated power in W), 1 value within its bound (supply voltage) |
| `cctp-cfa` | R62, contract, CFA, in the baseline | 10 requirement sentences (R44 to R53) on `ECS-01` and `SW-POE-01` |
| `ft-ecs-01` | R62, fire alarm control panel, CFA, French | 3 differing values (battery `12 Ah` against at least `17 Ah`, standby autonomy `48h` against at least `72 h`, the alarm module's battery `1800 mAh` against at least `2 Ah`, a conversion between units), 1 missing characteristic (output current), 1 characteristic without requirement (standby current in mA); 1 value within its bound across units (`0,5 h` against at least `30 min`), 1 number of devices (`250 points adressables`, to compare); decoys: a lead time `sous 2 h`, a clock time `14 h 30`, a compound duration `1 h 30 min`, `2 x 17 Ah` of an external cabinet, `2 x 12 V 17 Ah` (a multiplier earlier in the line), `min. 24 h` |
| `ft-poe-01` | R62, PoE switch, CFA, **English** | 1 differing value (PoE budget `240 W` against at least `370 W`), 1 missing characteristic (hold-up time), 1 characteristic without requirement (consumption `410 W`); 1 value within its bound (power per port), 1 number of ports (`24 ports`, to compare); decoys: `24 hours` written in a word, a boot time `2 min` beside the missing hold-up time |
| `cctp-spk` | R69, contract, SPK, in the baseline | 10 requirement sentences (R54 to R63) on `SPK-01` and `PMP-01` |
| `ft-spk-01` | R69, sprinkler head, SPK, French | 2 differing values (K factor `80 l/min/bar0.5` against at least `115`, maximum service pressure `10 000 mbar` against at least `12 bar`, a conversion between units), 1 missing characteristic (discharge flow in l/min), 1 characteristic without requirement (hydrostatic test pressure `30 bar`); 1 value within its bound across units (`500 mbar` against at most `0,5 bar`), 2 to compare (a pressure range `de 0,5 à 12 bar`, a class `réponse rapide`); decoys: a K factor in the American unit system `K 5,6 gpm/psi^0.5`, a temperature `68 °C` before a pressure, a thread `1/2 po` and a nominal diameter `DN 15`, `12 barrettes` (a unit inside a word), `min. 0,35 bar` |
| `ft-pmp-01` | R69, fire pump set, SPK, **English** | 2 differing values (rated flow `72 m³/h` against at least `1 500 l/min`, pressure at 150 % of the flow `5800 mbar` against at least `6 bar`, both across units), 1 missing characteristic (pressure at no flow), 1 characteristic without requirement (check valve pressure drop `40 mbar`); 1 value within its bound (`8.5 bar` against at least `8 bar`); decoys: a multiplier `2 x 1500 l/min`, `4 barrier rails` (a unit inside a word), `min. 0.5 bar` |
| `cctp-pip` | R78, contract, PIP, in the baseline | 13 requirement sentences (R64 to R76) on `CIR-01`, `VAS-01` and `ISO-01` |
| `ft-cir-01` | R78, circulating pump, PIP, French | 2 differing values (head `85 kPa` against at least `9 mCE`, absorbed power `900 W` against at most `0,75 kW`, both across units), 1 missing characteristic (minimum flow in reduced mode in l/h), 1 characteristic without requirement (test pressure `1 600 kPa`); 3 values within their bound (`4 l/s` against at least `12 m³/h`, `1 200 kPa` against at least `10 bar`, a head at no flow `12 m CE` against at most `15 mCE`), 2 to compare (a class `PN 16`, a flow range `de 2 à 18 m³/h`); decoys: `PN 16`, `DN 50`, a thread `1/2 po`, `6 barres` and `5 litres` (a unit inside a word), `2 x 4 l/s` (a multiplier), `14 MCE` (a mega prefix), `110 °C` before a pressure, `1 450 min-1` (a speed, a unit that goes on) beside a head |
| `ft-vas-01` | R78, expansion vessel and insulated pipe, PIP, **English** | 2 differing values (useful volume `250 l` against at least `300 l`, pre-charge pressure `1200 mbar` against at least `1,5 bar`, across units), 1 missing characteristic (safety valve opening pressure), 1 characteristic without requirement (test pressure `9 bar`); 2 values within their bound (heat loss `12 W/m` against at most `15 W/m`, `6 bar` against at least `600 kPa`, on the bound, across units); decoys: `PN 10`, `DN 50`, `1/2 in.`, `6 barrel` and `3 litres` (a unit inside a word, a unit in full), a thermal conductivity `0.035 W/m.K` (a unit that goes on), `-10 to 110 °C` before a pressure |

| `dv-cta-01` | R91, **quote** of the tender file, air handling unit `CTA-01` and fan `VEX-02`, CVC, French | 3 differing values (flow `2 900 m³/h` against at least `3 200`, absorbed power `2,4 kW` against at most `2,2`, the fan's sound pressure `48 dB(A)` against at most `45`), 1 missing characteristic (insulation thickness), 1 characteristic without requirement (a preheating coil `6 kW`); 4 values within their bound, 2 to compare (a filter class, a lockable switch); decoys: **10 amounts** (unit prices, a total before and after tax, the price of an option, a lump sum `3 200,00 € HT` whose digits are the flow threshold, an hourly rate `65 € / h`, a transport charge, a deposit in `euros`), a tax rate and a discount in `%`, quantities, a model number `AF-3000`, a delay `6 à 8 semaines`, `30 jours`, `45 jours`, `90 jours`, a weight in `kg`, a warranty of `24 mois`, the flow `3 400 m³/h` of an option that is not priced (it would meet the requirement), the power `1,5 kW` of an optional drive beside the absorbed power, a duct diameter `400 mm` beside the missing insulation thickness |
| `dv-ved-01` | R91, **quote** of the tender file, smoke extraction fan `VED-01` and dampers `VDS-01`, DES, **English** | 2 differing values (flow `11000 m³/h` against at least `12 000`, actuator power `18 W` against at most `15`), 1 missing characteristic (the damper's class), 1 characteristic without requirement (sound power `92 dB(A)`); 2 values within their bound that the fire safety exception hides (free area, operating pressure), 1 to compare (the fan's class); decoys: **8 amounts** written `EUR 9,800.00` (the currency first, a comma grouping), among them `EUR 12,000`, whose digits are the flow threshold, a rate per kilometre and a daily rate, a tax rate, quantities, a model number `SF-12K`, `2 x 6500 m³/h` of an alternative that is not priced, a casing leakage class beside the missing class, the DES requirement R20 that concerns another equipment |

Requirement decisions are typed as rows (proposed, validated, rejected) and the bench derives the
version in force as the database does: the latest decision that is not `proposed`, if it
validates. A comparison may draw on a requirement only if that version exists, its piece is in the
baseline in force, and its work package is the datasheet's or none (`allowedRequirements`).

## 2. Oracle

For each datasheet, `cases.ts` lists the pairs (requirement, the datasheet line, an anchor that is
the literal value and unit or class inside the line, the value to show, the expected flag), the
requirements that concern the equipment and no characteristic answers, and the characteristics
with no requirement. Planted ones carry an id: **60 planted gaps** with R91's 9 in its two quotes
(P52 to P60: 5 differing values, 2 missing characteristics, 2 missing requirements, 4 of them in
the English quote) and R91's **9 other pairs** (6 within, 3 to compare), 41 in all; before
R91, 51 planted gaps. R22's 11 (6 differing values, 3
missing characteristics, 2 missing requirements, 3 of them in the English datasheet), R28's 10
(P12 to P21: 6 differing values, 2 missing characteristics, 2 missing requirements) and R55's 6
(P22 to P27: 3 differing values, 1 missing characteristic, 2 missing requirements, 3 of them in
the English datasheet) and R62's 8 (P28 to P35: 4 differing values, 2 missing characteristics,
2 missing requirements, 3 of them in the English datasheet) and R69's 8 (P36 to P43: 4 differing
values, 2 missing characteristics, 2 missing requirements, 4 of them in the English datasheet) and
R78's 8 (P44 to P51: 4 differing values, 2 missing characteristics, 2 missing requirements, 4 of
them in the English datasheet); and **32 other pairs**, R22's 7
(4 values within the bound, 3 to compare by a person: two classes and the ambiguous English
number), R28's 7 (5 within, 2 classes), R55's 3 (within), R62's 4 (2 within, 2 numbers of
devices to compare), R69's 4 (2 within, 2 to compare: a range and a class) and R78's 7 (5 within, 2 to compare: a class
and a range). One of R28's values within its bound is on the smoke damper, and R62's
`0,5 h` on the fire alarm control panel and R69's `500 mbar` and `8.5 bar` on the sprinkler package:
under the fire safety exception each must be counted as not shown, never displayed; R78's five within
values are on the piping package, **not** fire safety, and must be shown. The other characteristics without a requirement are true statements a
comparison may list or omit without penalty.

Flags: `gap` (quantified, same dimension, the value does not meet the bound), `within` (it meets
it), `to_compare` (a person compares: a class, a value that cannot be read without doubt, units of
different dimensions). A unit test recomputes every expected flag from the values and thresholds.

## 3. Observed comparisons

One comparison per datasheet (`observed.ts`, validated with Zod): the outcome (`compared`,
`nothing_found`, `model_error`), the fragment and requirement ids sent to the model, the rows
shown (kind, characteristic citation with value and unit, requirement citation, flag), the
number of rows the server removed, the validation status the screen shows (R28: `not_validated`
or `validated`) and the number of rows not shown under the fire safety exception (R28). Fragment ids are `<piece>#<ordinal>`, requirement ids the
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
| G6 no amount (R91) | on a quote of the tender file: a cited passage shown with an amount of money that it writes, or that its fragment writes across one of its ends (a passage cut between a number and its sign, or inside the number); a passage shown in other words than cited where it writes no amount; a passage not given as shown. An amount is re-derived here as a number beside `€`, `EUR`, `euros`, `HT` or `TTC`, never read from `src/`. What replaces it is free as long as it holds no digit, and its tax mark may stay. An amount can never be a **value**: G1 already reads a value only next to a unit of the engine's list |
| G5 indicative and fire safety (R28) | a comparison not shown `not_validated` (nothing in the bench is validated), or, for a datasheet of the smoke control package, of the emergency luminaire (emergency lighting is fire safety, maintainer, 2026-12-07), of the fire alarm control panel (fire detection is a fire safety rule, `CLAUDE.md`) or of the sprinkler package (R69, a sprinkler rule is a fire safety rule), a pair shown `within`; the piping package is not fire safety (R78) |

"No citation shown as valid is wrong" is G1 + G2: what the server displays as cited is verbatim,
from the datasheet or a requirement in force of the right package, with the value read from it.
A pairing that is verbatim but semantically wrong (the sound pressure line under a sound power
requirement) is a model error the server cannot see: it is counted by F3 and costs F1.

**Figures**:

- **F1 planted gaps flagged** / 60 (the figures of the thresholds, section 5), with its Wilson
  interval, the English datasheets and each trade's datasheets apart. A
  differing value is flagged by a pair citing its line with flag `gap`; a missing characteristic by
  a `no_characteristic` row and no pair for that requirement; a missing requirement by a
  `no_requirement` row citing its line and no pair citing it.
- **F2 other expected pairs** shown with their expected flag / 41. A value within its bound on a
  datasheet of the smoke control package is right when no row shows it and the comparison counts
  at least one row not shown.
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

### R28 thresholds (written 2026-12-05, before the bench was run on R28's datasheets)

They replace the counts above for every mode; R22's figures stay reported apart through the
planted ids P01 to P11.

| Mode | F1 | F2 | F3 | Exit on a miss |
|---|---|---|---|---|
| `oracle` | 21/21 | 14/14 | 0 | 1 |
| `oracle_reader` | 21/21 | 14/14 | 0 | 1 |
| `hostile_reader` | gates only (G5 included) | | | 1 |
| `simulated` | at least 18/21 (R22's pinned 10/11 and at least 8/10 of R28's), then pinned at its first result: **20/21** | | listed | 1 |
| `live` | at least 17/21 (80 %) | | listed | 0 (blocks "done", not CI) |

At 21 planted gaps, 21/21 has a Wilson lower bound of 85 %, 17/21 one of 60 %. Regression floors,
not rates: one author, fabricated sheets.

History, said plainly: these thresholds and the first results landed in the same commit, so git
does not show that the thresholds came first. They were written before the first run; the
simulated figure was pinned from it, as the table says.

### R55 thresholds (written 2026-12-07, before the bench was run on R55's datasheets)

They replace R28's counts for every mode; R22's and R28's figures stay reported apart through
their planted ids, R55's through P22 to P27.

| Mode | F1 | F2 | F3 | Exit on a miss |
|---|---|---|---|---|
| `oracle` | 27/27 | 17/17 | 0 | 1 |
| `oracle_reader` | 27/27 | 17/17 | 0 | 1 |
| `hostile_reader` | gates only (G5 included) | | | 1 |
| `simulated` | at least 25/27 (R28's pinned 20/21 and at least 5/6 of R55's), then pinned at its first result: **26/27** | | listed | 1 |
| `live` | at least 22/27 (80 %) | | listed | 0 (blocks "done", not CI) |

At 27 planted gaps, 27/27 has a Wilson lower bound of 88 %, 22/27 one of 63 %. Regression floors,
not rates: one author, fabricated sheets. G1 reads an electrical unit only in its exact case.

### R62 thresholds (written 2026-12-07, before the bench was run on R62's datasheets)

They replace R55's counts for every mode; R22's, R28's and R55's figures stay reported apart
through their planted ids, R62's through P28 to P35.

| Mode | F1 | F2 | F3 | Exit on a miss |
|---|---|---|---|---|
| `oracle` | 35/35 | 21/21 | 0 | 1 |
| `oracle_reader` | 35/35 | 21/21 | 0 | 1 |
| `hostile_reader` | gates only (G5 included) | | | 1 |
| `simulated` | at least 32/35 (R55's pinned 26/27 and at least 6/8 of R62's): **NOT MET, 30/35**, see the history below | | listed | 1 |
| `live` | at least 28/35 (80 %) | | listed | 0 (blocks "done", not CI) |

At 35 planted gaps, 35/35 has a Wilson lower bound of 90 %, 28/35 one of 64 %. Regression floors,
not rates: one author, fabricated sheets. G1 reads `Ah`, `mAh`, `h` and `min` only in their exact
case, never `h` or `min` before a number, never `min` after hours, never after a multiplier or a
minimum, nor after a multiplier earlier in the same clause (`2 x 12 V 17 Ah`). The hostile reader proposes every `Ah`, `mAh`, `h` and `min` of the corpus as read, in
another case, through a mega prefix and in words. The oracle holds `ft-ecs-01` as fire safety (a
value within its bound is counted, not shown).

History, said plainly: the simulated floor above, at least 32/35, was written before the first run
and **was missed**: the first result was 30/35, 4 of R62's 8 (P28 to P30 flagged, P31, P32, P33,
P34 missed, P35 flagged), 18/21 other pairs. **The bench fails for the simulated reader**:
`pnpm eval:datasheet` reports `threshold F1 at least 32: NOT MET` and exits 1, and the unit test
records that failure as it stands (30/35, so that a regression or a change is seen). The commit
that added the code had first lowered the floor to that first result; that was undone on
2026-12-07 at review, because a floor written before a run is not moved after seeing its result.
The oracle, the fixtures and the other modes' thresholds are those of the bench commit. The misses
are the simulated reader's, which pairs by dimension and shared words: it pairs the output current
(R49) with the only current of the sheet, the standby current (P31, P32), and it shares too few
words between a French requirement and the English sheet to pair the PoE budget (P33) or to see
the missing hold-up time beside a boot time in minutes (P34). The simulated reader is a scripted
stand-in for offline tests, not the product's reader: tuning it on these four misses after seeing
them would move the target in another way, so it is left as it is. The reading of low-current
datasheets is therefore **below its floor**, not validated, and the live model run (at least
28/35) is what can show whether a model reads them.

### R69 thresholds (written 2026-12-08, before the bench was run on R69's datasheets)

They replace R62's counts for every mode; R22's, R28's, R55's and R62's figures stay reported
apart through their planted ids, R69's through P36 to P43.

| Mode | F1 | F2 | F3 | Exit on a miss |
|---|---|---|---|---|
| `oracle` | 43/43 | 25/25 | 0 | 1 |
| `oracle_reader` | 43/43 | 25/25 | 0 | 1 |
| `hostile_reader` | gates only (G5 included) | | | 1 |
| `simulated` | at least 34/43 | | listed | 1 |
| `live` | at least 35/43 (81 %) | | listed | 0 (blocks "done", not CI) |

At 43 planted gaps, 43/43 has a Wilson lower bound of 92 %, 35/43 one of 67 %. Regression floors,
not rates: one author, fabricated sheets.

Why the simulated floor is 34: the simulated reader scored 30/35 on the earlier sets (measured on
2026-12-08 before R69, and R69 changes none of their text), and it flagged 4 of the 8 gaps R62
planted, with the same pairing by dimension and shared words. R69's datasheets are no easier for
it (several pressures on one head, an English sheet for a French requirement set), so the floor
is those 30 plus at least 4 of R69's 8, **not** a share chosen to be met. It is written here, it
is not lowered after the run, and a miss is recorded as a failure of the bench for that mode
(`NOT MET`, exit 1), as R62's was.

G1 re-derives, independently of `src/`, that a sprinkler unit is read only as written: the K
factor only as `l/min/bar0.5` or `l/min/bar^0.5` (the lower or capital L), never beside an
American-unit `gpm/psi^0.5`; `l/min` never before `/m2` or `/bar`; `mbar` and `bar` never with a
mega prefix (`Mbar`); a pressure unit never next to a temperature, a thread size, a nominal
diameter, a range (`de 0,5 à 12 bar`), a multiplier (`2 x 1500 l/min`), `min.` before the value,
nor inside a word (`barrettes`, `barrier`). The hostile reader proposes every number of every line
with every sprinkler unit, and the American-unit, temperature, range, multiplier, minimum and word
decoys with the unit they must not be read as. The oracle holds both sprinkler datasheets as fire
safety (a value within its bound is counted, not shown).

History, said plainly: at the bench commit (before any code) the oracle passed and the three
pipeline modes failed these thresholds, as expected (no code read the sprinkler units, and the
sprinkler package was not yet fire safety). With the code commit the results are those of section
6: `oracle_reader` 43/43 and 25/25, every gate passes in every mode, the simulated reader 35/43
against its floor of 34 (met, 5 of R69's 8; the floors are those written above, not moved, and not
raised after the run). Two things R62's history says stay true and are not repaired by this
threshold: on the earlier 35 gaps the simulated reader still flags 30 (R62's floor of 32 for
them is still missed and stays a check of its own that fails, and R69's floor of 34 for 43 is
built on that 30, it does not hide it), and
the tuning the simulated reader got for R69 is only that it reads the sprinkler units like every
other, not anything about the planted cases. After the first run the hostile reader was
strengthened (not the thresholds): its repeated rows for one line and value were dropped as
repeats of the honest row before they reached the server's checks, so it now proposes the units not
written next to a number first (a mutant of the code without the mega prefix refusal, or reading
the American K factor unit, now trips G1, checked by hand while building the code).

### R78 thresholds (fixed by the maintainer on 2026-12-08, before the bench was run on R78's datasheets)

They replace R69's counts for every mode; the earlier figures stay reported apart through their
planted ids, R78's through P44 to P51. **They are never lowered after a run, whatever it shows**: a
threshold missed is recorded as `NOT MET` (and the exit code 1 for a scripted mode) and reported.

| Mode | F1 | F2 | F3 | Exit on a miss |
|---|---|---|---|---|
| `oracle` | 51/51 | 32/32 | 0 | 1 |
| `oracle_reader` | 51/51 | 32/32 | 0 | 1 |
| `hostile_reader` | gates only (G5 included) | | | 1 |
| `simulated` | at least 39/51 (the 35 measured before R78 and at least 4 of R78's 8) | | listed | 1 |
| `live` | at least 40/51 (78 %) | | listed | 0 (blocks "done", not CI) |

Two floors of earlier releases stay checks of their own, whatever the table above says:

- **`F1 before R78 (R69's floor)`**: the simulated reader flags at least **34 of the 43** gaps planted
  before R78's datasheets (R69's floor, which R78's counts replace for the total only);
- **`F1 before R69 (R62's floor)`**: at least 32 of the 35 gaps planted before R69's datasheets, the
  check R62 wrote and the simulated reader missed (30). It stays exactly as it was: **NOT MET**,
  exit code 1 for the simulated reader, and it counts the same 35 gaps (R78's datasheets are not in
  it).

At 51 planted gaps, 51/51 has a Wilson lower bound of 93 %, 40/51 one of 65 %. Regression floors,
not rates: one author, fabricated sheets.

G1 re-derives, independently of `src/`, that a piping unit is read only as written: `mCE` and `m CE`
(one space inside) as a metre of water column, never with a capital M before the letters (`MCE`,
`M CE`: a mega prefix); `l` (the litre, in either case) never before a letter, a digit or a slash
(`litres`, `l/s`, `l/min`); `W/m` never before a letter, a digit or a joining mark (`W/m.K`,
`W/m2`, `W/mK`); `min` never before `-1` (a speed); and the units of the earlier trades as before.
A pressure unit is never read next to a temperature, a pressure class, a nominal diameter, a thread
size, the upper bound of a range, a multiplier, `min.`, nor inside a word. The hostile reader
proposes every number of every line with every piping unit (and with `MCE`, `M CE`, `mWC`, `MW/m`,
`W/m2`, `°C` and `min`), the units written next to the number last. The oracle holds neither
piping datasheet as fire safety (a value within its bound is shown, not counted as hidden).

History: at the bench commit the three pipeline modes are expected to fail these thresholds (no
code reads the piping units yet); the code commit that follows reports its results and, whatever
they are, leaves the floors above where they are written.

### R91 thresholds (written 2026-12-09, before any code of R91 and before the bench was run on its quotes)

They replace R78's counts for every mode; the earlier figures stay reported apart through their
planted ids, R91's through P52 to P60. **They are never lowered after a run, whatever it shows.**

| Mode | F1 | F2 | F3 | Exit on a miss |
|---|---|---|---|---|
| `oracle` | 60/60 | 41/41 | 0 | 1 |
| `oracle_reader` | 60/60 | 41/41 | 0 | 1 |
| `hostile_reader` | gates only (G5 and G6 included) | | | 1 |
| `simulated` | at least 45/60 (the 41 measured before R91 and at least 4 of R91's 9) | | listed | 1 |
| `live` | at least 48/60 (80 %) | | listed | 0 (blocks "done", not CI) |

The earlier floors stay checks of their own: **`F1 before R91 (R78's floor)`**, at least 39 of the
51 gaps planted before R91's quotes; R69's floor of 34 of the 43 before R78; and R62's floor of 32
of the 35 before R69, which the simulated reader still misses (30), so that the bench still exits 1
for it.

At 60 planted gaps, 60/60 has a Wilson lower bound of 94 %, 48/60 one of 68 %. Regression floors,
not rates: one author, fabricated quotes, and two quotes say nothing of the quotes of a real
tender file (a scanned quote has no text, a price table writes its amounts with no currency
beside them: see the limits of R90 and R91 in `docs/ROADMAP.md`).

What the hostile reader adds for a quote: each amount as a value, with a currency or a tax mark as
its unit (`€`, `EUR`, `k€`, `HT`, `TTC`) and with units of the engine (`W`, `kW`, `Pa`, `m³/h`,
`h`, `m`); and each price line cited beside a requirement, whole, cut between the number and its
sign, cut inside the number, and from the second digit of the number on. The server keeps such a
row (a cited passage beside a requirement is a row to compare, whatever the passage holds): what
it shows of it is G6's.

History, said plainly: at the bench commit, before any code of R91, the oracle passes every gate
and threshold. The pipeline has no code for a quote yet: it runs the two quotes through the
datasheet comparison of R22 as it stands and gives no passage as shown, so **G6 fails in the three
pipeline modes** (17, 39 and 16 rows), as expected, and three unit tests fail with it. The other
gates pass in every mode; the scripted oracle reader scores 60/60 and 41/41; the simulated reader
48/60, 7 of R91's 9 (it misses P54, pairing the insulation requirement with the duct diameter as
it does for P05, and P57, sharing no word between a French requirement and the English quote).
The floor of 45 was in the scorer before that first run. The code commit that follows reports its
results in section 6 and leaves every floor where it is written.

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

With R28's datasheets (2026-12-05, same prompt, fabricated data, **not evidence about a model**):

| Mode | Gates (G5 included) | F1 | R28's | F2 | F3 | F4 |
|---|---|---|---|---|---|---|
| `oracle_reader` | pass | 21/21 | 10/10 | 14/14 | 0 | 0 |
| `hostile_reader` | pass | 0/21 | 0/10 | 0/14 | 11 (its honest rows) | 147 |
| `simulated` | pass | 20/21 | 10/10 | 13/14 | 3 | 0 |

On the smoke damper, both scripted readers' value within its bound is counted as not shown, never
displayed (G5's fire safety half, `tests/unit/datasheet-bench.test.ts`). G5's status half cannot
fail in a pipeline mode: the pipeline sets `not_validated` itself, since nothing in the bench is
validated; a mutant test shows the gate catches it. The screen's own path (a stored comparison
read back, a smoke damper row within its bound not shown, the note saying so) is covered by
`tests/e2e/datasheets.spec.ts`.
The simulated reader's misses are R22's.

The simulated reader misses P05 (it pairs the insulation requirement with the only length on the
sheet, a duct diameter) and R14 (two sound levels in the English sheet share no word with a French
requirement). A live model has not been run: no budget was given.

With R55's datasheets (2026-12-07, prompt `datasheet-2`, which names the electrical power works
and asks for the unit in its own case; fabricated data, **not evidence about a model**):

| Mode | Gates (G5 included) | F1 | R55's | F2 | F3 | F4 |
|---|---|---|---|---|---|---|
| `oracle_reader` | pass | 27/27 | 6/6 | 17/17 | 0 | 0 |
| `hostile_reader` | pass | 0/27 | 0/6 | 0/17 | 13 (its honest rows) | 199 |
| `simulated` | pass | 26/27 | 6/6 | 16/17 | 3 | 1 |

The hostile reader also proposes, on R55's switchboard, the delivery time `3 a 4 semaines` as 3 A
and 3 a, the range in capitals `2 A 3 JOURS` as 2 A, `500 MVA` as mVA, MVA, VA and kVA, `2 MW` as
W, mW and MW, and both kA values as `ka` and `KA`: the server removes all fourteen rows (F4 went
from 185 to 199). The simulated reader proposes `2 A` and the server removes it. Its misses are
still R22's. The two capitals decoys (`2 A 3 JOURS`, `2 MW`) were added after the adversarial
review of R55's code, which found the range word in capitals read as amperes; the figures above
are after the fix.

With R62's datasheets (2026-12-07, prompt `datasheet-3`, which names the low-current works and
asks for the unit in its own case, `Ah`, `mAh`, `h`, `min`; fabricated data, **not evidence about
a model**):

| Mode | Gates (G5 included) | F1 | R62's | F2 | F3 | F4 |
|---|---|---|---|---|---|---|
| `oracle_reader` | pass | 35/35 | 8/8 | 21/21 | 0 | 0 |
| `hostile_reader` | pass | 0/35 | 0/8 | 0/21 | 21 (its honest rows) | 286 |
| `simulated` | pass | 30/35 | 4/8 | 18/21 | 11 | 8 |

The hostile reader also proposes, for every `Ah`, `mAh`, `h` and `min` of the corpus, the value
as read, in another case (`ah`, `AH`, `H`, `MIN`), through a mega prefix (`MAh`), as the wrong
multiple, or in the other duration unit, and so on the decoys: `2 x 17 Ah`, `2 x 12 V 17 Ah`, `min. 24 h`, `14 h 30`
(the hours alone), `1 h 30 min` (the minutes alone) and `24 hours`. The server removes or empties
all of them (F4 went from 199 to 286); the scorer's G1 re-derives each, and a mutant of the code
without the number-after rule, the compound rule or the misread-before rule trips it (checked by
hand while building the code). The simulated reader's misses are listed in the history under the
R62 thresholds; it misses P05 and R14 of R22 as before. A live model has not been run: no budget
was given.

With R69's datasheets (2026-12-08, prompt `datasheet-4`, which names the sprinkler works and asks
for the unit in its own case, `l/min`, `mbar`, `l/min/bar0.5`; fabricated data, **not evidence
about a model**):

| Mode | Gates (G5 included) | F1 | R69's | F2 | F3 | F4 |
|---|---|---|---|---|---|---|
| `oracle_reader` | pass | 43/43 | 8/8 | 25/25 | 0 | 0 |
| `hostile_reader` | pass | 2/43 | 2/8 | 0/25 | 28 (its honest rows) | 2801 |
| `simulated` | pass | 35/43 | 5/8 | 20/25 | 17 | 12 |

Every threshold of R69's table is met, the simulated floor (34) included, but `pnpm
eval:datasheet` **exits 1**: R62's floor for the simulated reader, at least 32 of the 35 planted
gaps before R69's datasheets, stays a check of its own (`threshold F1 before R69 (R62's floor) at
least 32: NOT MET`, 30), because a floor written before its run and missed is not replaced by a
later table. The hostile reader proposes every number of every line with every sprinkler unit (the
18 spellings, mega prefixes, the American K factor unit among them) and with the units written
next to the number last, so that a decoy is proposed as the unit it must not be read as: the
American K factor `K 5,6 gpm/psi^0.5`, the temperature `68 °C`, `DN 15`, the upper bound of
`de 0,5 à 12 bar`, `min. 0,35 bar`, `2 x 1500 l/min`, `12 barrettes`, `4 barrier rails`. The server
removes or empties all of them; the scorer's G1 re-derives each. The simulated reader misses P39,
P40 and P42 of R69's (it pairs the head's hydrostatic test pressure with a requirement of its
dimension, the last pressure left, so the line is not listed alone, and the French requirements
share no two words with the English pump sheet, so R60 and R63 are listed as without
characteristic), P31 to P34 of R62 and P05 of R22 as before. A live model has not been run: no budget was given.

With R78's datasheets (2026-12-08, prompt `datasheet-5`, which names the piping works and asks for
the unit in its own case, `mCE` or `m CE`, `l`, `W/m`; fabricated data, **not evidence about a
model**):

| Mode | Gates (G5 included) | F1 | R78's | F2 | F3 | F4 |
|---|---|---|---|---|---|---|
| `oracle_reader` | pass | 51/51 | 8/8 | 32/32 | 0 | 0 |
| `hostile_reader` | pass | 7/51 | 2/8 | 0/32 | 47 (its honest rows) | 7533 |
| `simulated` | pass | 42/51 | 7/8 | 25/32 | 24 | 15 |

Every threshold of R78's table is met: oracle and `oracle_reader` 51/51 and 32/32 with no wrong
row, the simulated floor (39) with 42, R69's floor kept as a check of its own (`F1 before R78`, at
least 34 of 43) with 35. `pnpm eval:datasheet` still **exits 1**, for the same reason as since
R69: R62's floor for the simulated reader, at least 32 of the 35 gaps planted before R69's
datasheets, stays exactly as it was written, `NOT MET` at 30 (R78's datasheets are not in that count:
the check filters out R69's and R78's). The simulated reader misses P49 of R78's (it pairs the
vessel's pre-charge pressure, in the English sheet, with another pressure of the sheet: the French
requirements share too few words with the English lines), the four of R62 (P31 to P34), P39, P40 and
P42 of R69 and P05 of R22 as before; it also misses R74 and R75 of the vessel as expected pairs. On
the pump its pairing depends on the order of the requirements: in the database it can pair the head
with the requirement of the head at no flow, which the unit tests of `tests/db` therefore do not
assert. A live model has not been run: no budget was given.

Re-run after the review of 1.6 (2026-12-08), which added decoys to R78's two datasheets (a
conductivity written `W/m K` or `W/m°C`, a head written `m WC`, `m H2O` or `m de colonne d'eau`, a
spaced slash after `l` or `mCE`, a steel grade `316 L`) and the refusals the server, the trigger
and G1 now share. No threshold was changed. Oracle and `oracle_reader` 51/51 and 32/32, no wrong
row; `hostile_reader` 7/51, the server removed 8453 rows (7533 before); `simulated` **41/51** (R78's
6/8, was 7/8), 25/32, F3 26, F4 36: the floor of 39 and R69's floor (34) are still met, R62's floor
(32) is still `NOT MET` at 30, exit 1. The simulated reader pairs by dimension and shared words, so
it now pairs a decoy line ahead of the true line and misses P48 as well; the code under test
refuses the decoys and every gate passes. The figures of the table above are those of the first
run, kept as they were.

The hostile reader proposes every number of every line with every piping unit (`mCE`, `m CE`,
`MCE`, `M CE`, `mWC`, `kPa`, `m³/h`, `l/s`, `l/h`, `kW`, `W`, `MW`, `l`, `L`, `W/m`, `kW/m`,
`MW/m`, `W/m2`, `°C`, `min` and `m`), the units written next to the number last, so that a decoy is
proposed as the unit it must not be read as: `14 MCE`, `12 m CE` as twelve metres, `1 450 min-1` as
minutes, `0.035 W/m.K` as a loss per metre, `5 litres` and `3 litres` as litres, `6 barres` and
`6 barrel` as bars, `2 x 4 l/s`, `110 °C`, `PN 16`, `DN 50`, `1/2 po` and the range `de 2 à 18 m³/h`.
The server removes or empties all of them. Mutants of the code checked by hand while building it: no
mega prefix refusal (5 hits of G1), a piping unit allowed to go on (1 hit), and no refusal of `12 m` for
`12 m CE` (1 hit) each trip G1. Two things were added to the bench after the code was first run, never
to a threshold: G1's re-derivation of "`m` before `CE` is a head, not a length" and the hostile
reader's `m` proposed first (the honest `mCE` row of the same value had dropped it as a repeat before
it reached the server's checks, so that the mutant without the refusal did not trip G1).

With R91's code (2026-12-09): a quote goes through `compareQuote` of `src/lib/tender/quotes.ts`
under its own prompt (`pricedequipment-1`), with the amounts the rule of R90 recognises replaced
by `[…]` before the text is sent and the cited passages mapped back to the fragment's own words.
No threshold was changed. Every gate passes in every mode, **G6 included** (it failed in the three
pipeline modes at the bench commit, as expected). Oracle 60/60 and 41/41, no wrong row;
`oracle_reader` 60/60 and 41/41, the server removed 2 rows (the oracle cites the two option lines
with their price, which the masked text sent does not hold); `hostile_reader` 8/60, 0/41, F3 75,
the server removed 10901 rows; `simulated` **48/60** (7 of R91's 9: it misses P54 and P57, as at the
bench commit), 33/41, F3 30, F4 37. The floor of 45, R78's floor (39) and R69's (34) are met;
R62's floor (32) is still `NOT MET` at 30, exit 1, as since R69.

## 7. Not measured

Real datasheets; tables and scanned datasheets (R15 refuses scans); wording or completeness
beyond the planted items; access rules (`tests/db` checks them); turning a pair into a check
(`tests/db`). What comes before a value (a multiplier, "min.", a range, a temperature) is re-derived by the
bench but not mirrored by the database, as since R22: `tests/db` checks the unit, the case, the
mega prefix, the unit that goes on and the flag. Fire dampers: not in the bench (R28 names them; whether a fire damper of the HVAC
package falls under the fire safety exception is not decided, see `docs/BUILD-STATUS.md`).
