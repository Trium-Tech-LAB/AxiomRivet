# Rules of the engine for low-current systems (R57 to R61)

What the rule engine (`engine/`) and the Lean checker (`lean/Check/Rules.lean`) compute for the
low-current package (CFA) of version 1.4, approved by the maintainer on 2026-12-07. The general
behaviour of every rule (exact rationals, certificate, Lean recomputation, no value of the trade in
the code, refusals as `not_verifiable`) is the one described in [RULES-HVAC.md](RULES-HVAC.md),
"What every rule does".

**Status: not validated, fire safety.** Every rule of this file ships `not_validated` with the
label "not validated, indicative result". The three rules are fire safety subjects (the most
cautious choice): the same rule checks a fire alarm panel's battery or loop and the power supply
of operated safety devices as well as a PoE switch of a camera network, and a fire detection rule
is a fire safety rule. Until a fire safety validator validates them, their results show only
possible gaps: a check that finds none is "not shown". The tool never takes the role of the fire
safety system coordinator and certifies nothing.

**No value of the trade is written in the code.** Consumptions, budgets, standby and alarm
durations, battery coefficients, panel capacities and maximum link lengths come from the note, the
contract or the deployer's imported texts (R17: NF S 61-970, the NF S 61-93x series, the ISO/IEC
11801 series), validated by a person. No text of these standards enters the repository.

## Units (R57)

| Dimension | Units as written | Reference |
|---|---|---|
| number of devices, ports, addresses | `u` | `u` |
| duration | `h`, `min`, `s` | `h` |
| electric charge (battery capacity) | `Ah`, `mAh` | `Ah` |

A number of devices is never a number of occupants (`pers`): the engine and Lean keep them as two
dimensions. Durations are in hours and charges in ampere-hours, so that a current in amperes
times a duration gives the charge directly. `MAh` (a mega prefix) is refused. The calculation-note
reader reads `Ah` and `mAh` in their case, and `h`, `min`, `s` and `u` in lower case.

## Rules (R58 to R60)

Each is a capacity (A) against what it feeds (B) plus the validated reserve: absolute (in the
capacity's unit) or relative (B × (1 + reserve)). Only a minimum (`ge`, `gt`); Lean method `covers`.

- **`power_budget` (R58)**: the budget of a PoE switch or a power supply, in W or in A (fixed
  input `budget`), against the sum over the devices of their consumption times their number
  (list `device.N.consumption`, `device.N.count`; the number is optional, one device without it).
  Consumptions share the budget's dimension; a number is a whole number of `u`. Requirement kinds:
  `power`, `current` or `ratio`.
- **`battery_autonomy` (R59)**: the stated capacity (fixed input `capacity`, Ah) against the
  charge of its loads, the sum over the states of the system of the current times the duration
  (list `load.N.current`, `load.N.duration`), both as the note states them, the durations from the
  governing text. **The coefficient the governing text sets on that charge is the requirement's
  relative reserve**: a coefficient of 1.25 is entered as a reserve of 25 %. Requirement kinds:
  `electric_charge` or `ratio`.
- **`loop_capacity` (R60)**: the panel's capacity of a loop (fixed input `capacity`, `u`) against
  the devices of its lines (list `device.N`, `u`), whole numbers. Requirement kinds: `device_count`
  or `ratio`.
- **Link lengths (R60)**: a stated link length against the validated maximum is the generic
  `threshold` rule on a `length` (dictionary template "Maximum length of a link").

Lean reads a device as a consumption times a number (`Term.linear`, power or current times a
`number`) and a load as a current times a duration (`Term.linear`, a `charge`); any other product
is rejected.

## Dictionary (R57)

`src/lib/dictionary/dictionary.ts`, trade `low_current`: templates (PoE and power supply reserves,
battery coefficient as a margin, standby and alarm durations, loop address reserve, devices per
line, link length), deliverables (block diagrams, device layouts, power budget and battery notes,
identity file and correspondence table of the fire safety system, cabling test report,
acceptance report) and the inventory hints passed to the note reader. The new quantity kinds
(`device_count`, `duration`, `electric_charge`) are validated by a person; the requirement prompt
(`requirement-4`) does not propose them.

## Correspondence table against smoke control (R61)

The correspondence table of the fire safety system (or its identity file) is a document of the
register in a low-current work package, whatever its register kind. A producer or checker of
ours enters each of its safety zones, with the detection zones that trigger it and the operated
safety devices it acts on, citing an exact passage of the table (migration `20270115100300`,
insert-only `correspondence_row`, `record_correspondence_row`; a row of the same safety zone
replaces the earlier one, a withdrawal removes it). Screen `/projects/$projectId/fire-detection`,
in the menu of accounts that see a low-current package.

Reconciled when read (`src/lib/fire-detection/reconcile.ts`), counted, each gap with both sources:

- a smoke zone of a smoke control note (R27) that no safety zone names;
- a safety zone that is no smoke zone (a compartment or a door group may be one: a name to review);
- a fan or operated device of a smoke zone that the safety zone of the same name does not operate;
- a device operated by a safety zone, under a tag prefix the smoke zones use, that the smoke zone
  of the same name does not list;
- the operated devices against the schedules and bills in force of a low-current package or
  common to every package and, only when a person switches the source on for the view, the
  drawings read by R21 (R27's `reconcileZones`).

Fire safety: the feature subject `fire_detection_reconciliation` is marked fire safety, so only
possible gaps are listed, an item found is counted and never listed, the screen carries the fire
safety statement, and the tool never takes the role of the fire safety system coordinator. Each
gap and each list as a whole takes a report (`send_fire_detection_feedback`, checked against the
row, smoke zone, listing or drawing that lists it).

Choices and limits:

- zones are matched by name (case and spaces ignored, one key in the database and on the screen:
  a correction written with other spaces replaces the row), devices by the tag the project's
  pattern reads; a different naming of the same zone shows as two gaps, listed for a person;
- a fan or device of a matched smoke zone that the pattern does not read is listed and counted
  as not compared, never dropped; a report is taken only on a current row or smoke zone;
- the detection zones are entered, shown and kept, but compared with nothing: no other source of
  the tool holds them (R27's notes have smoke zones only);
- an account that reads the table but no smoke control note (limited to the low-current package)
  sees every safety zone as no smoke zone; the screen says so (more gaps, never fewer);
- the drawings source stays off by default: R21 is not measured on real drawings.

## Datasheets (R62)

The datasheet comparison of R22 (R28 for the fire safety exception, R55 for the electrical units)
compares a low-current datasheet, a fire alarm control panel, a PoE switch, a power supply or a
battery, with the validated requirements of its work package.

- **Units as written.** `Ah` and `mAh` (electric charge) and `h` and `min` (duration) are read
  from a datasheet only in their own case, from a list of their own
  (`LOW_CURRENT_UNIT_KINDS` in `src/lib/requirements/values.ts`, apart from `ENGINE_UNIT_KINDS`):
  `ah`, `AH`, `H`, `MIN` are not read, `MAh` (a mega prefix) is never read, `24 hours`, `24 heures`
  and `30 minutes` are not read. `48h`, without a space, is read. `h` and `min` are never read
  before a number (`14 h 30`, a clock time, is not 14 hours; `1 h 30 min` is read neither as 1 h
  nor as 30 min), as `A` is not before a number since R55. A multiplier or a minimum before the
  value (`2 x 17 Ah`, `min. 24 h`), or a multiplier earlier in the same clause (`2 x 12 V 17 Ah`:
  two batteries, not the capacity of the whole), leaves it to a person, as for every unit. The database
  does not mirror these readings of what comes before a value, as since R22. The comparison
  converts across multiples of one dimension, exactly: 0.5 h against at least 30 min is within,
  1800 mAh against at least 2 Ah is a gap, in `compare.ts` and again in the database (where the
  minute is the base of the durations, so that a minute stays exact).
- **Not read on a datasheet.** `s` (seconds: a response time, a delay, easily another quantity)
  and `u` (a number of devices, ports or addresses: "250 points adressables", "24 ports") are too
  ambiguous in running text. A characteristic stated as a number of devices stays `to_compare`
  for a person; the requirement may be written in `u`. The calculation-note reader still reads
  them (R57), where a column header or a label states them.
- **Prompt.** `datasheet-3` names the low-current works and asks for the unit in its own case: a
  new version of the feature `datasheet_comparison` and of `datasheet_comparison_fire_safety`
  (migration `20270115100400`), not validated; the earlier versions stay enabled, so their
  results keep their label and their audit.
- **Fire safety.** A datasheet that names fire alarm or fire detection equipment follows the fire
  safety exception, by its wording (`namesFireAlarm`, `src/lib/datasheet/fire-safety.ts`, French
  and English: "équipement de contrôle et de signalisation", "centrale d'alarme incendie",
  "détection incendie", "détecteur de fumée", SSI, CMSI, "fire alarm", "fire detection", "smoke
  detector"): its values within their bound are counted, not shown, until a fire safety validator
  validates `datasheet_comparison_fire_safety`, as for a smoke damper and an emergency luminaire;
  a person may mark it either way. A low-current work package is not fire safety by itself: a PoE
  switch or a power supply of a camera network shows its values within. After the adversarial
  review the terms also take a detector, detection, panel, alarm, trigger or sounder up to three
  words before fire, smoke, heat or flame, manual call points, sounders, the safety power supply
  (AES), EN 54, and in English call points, sounders, heat detectors and fire panels. The bare
  acronym `ECS` is read only on a datasheet of a low-current package: elsewhere, in French HVAC,
  it is also the domestic hot water, and a hot water cylinder would be hidden by mistake. Not done: a row paired with a fire alarm requirement
  on a datasheet that names no such term (as a row paired with an emergency lighting requirement
  is hidden on any datasheet, R54): the datasheet, not the requirement, decides here.
- **Units that go on (adversarial review).** An exponent or a joining mark glued to a letter or a
  digit after the unit (`1450 min-1`, `min⁻¹`, `6 h-1`, `17 A.h`, `17 A·h`), an ampere followed by
  an hour (`17 A h`), `24 h sur 24` and a duration in days and hours (`2 j 12 h`, code only) are
  never read; the database mirrors all but the last, and also refuses `1 h  30 min` with any
  spacing and a value after a fraction slash (`1½ h`).
- **Bench.** `evals/DATASHEET.md`: a fire alarm control panel (French) and a PoE switch (English),
  8 planted gaps (4 differing values, two across units; 2 missing characteristics; 2 missing
  requirements), 4 other pairs, decoys for each trap above; thresholds written before the bench
  ran on them (oracle 35/35 and 21/21); the simulated reader scores 30/35, **below the floor
  written for it (32/35): the bench fails for it**, the floor stays at 32 and
  `evals/DATASHEET.md` says why; the reading of low-current datasheets is below its floor and not
  validated; no live model run (no budget).
- **Gate.** A low-current practitioner's review of the comparison on real datasheets, and a live
  model run: not done. Until then the comparison ships "not validated, indicative result".

## Tests

`engine/tests/low_current.rs` (worked examples, both reserves, amperes, seconds, refusals),
`tests/unit/lean-low-current.test.ts` (proved, refuted, altered certificate and forged products
rejected), `tests/db/note-pipeline.test.ts` (each rule from a note through the simulated model, a
person's validation, the engine and Lean, displayed as a fire safety rule),
`tests/unit/dictionary.test.ts`, `tests/unit/calc-note.test.ts`; R61:
`tests/unit/fire-detection-reconcile.test.ts`, `tests/db/fire-detection.test.ts` (planted gaps,
guards, insert-only, accounts, reports), `tests/e2e/fire-detection.spec.ts` (en and fr).
R62: `tests/unit/datasheet-compare.test.ts` (units as written, every decoy, flags across multiples),
`tests/unit/datasheet-bench.test.ts` (the corpus and the gate mutants), `tests/unit/fire-alarm.test.ts`
(the terms and what they do not name), `tests/db/datasheet.test.ts` (the two datasheets compared
through the database under `datasheet-3`, forged rows refused: another case, a mega prefix, a
clock time, a compound duration, a word, a flag across multiples, `s` and `u`; the panel read as
fire safety, its value within hidden in the audit), `tests/e2e/datasheets.spec.ts` (the panel
compared on its screen, en and fr). Fixtures `datasheet-cctp-cfa.docx`, `datasheet-ecs-01.docx`,
`datasheet-poe-01-en.docx`.
