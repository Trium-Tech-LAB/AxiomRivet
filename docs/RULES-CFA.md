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

## Tests

`engine/tests/low_current.rs` (worked examples, both reserves, amperes, seconds, refusals),
`tests/unit/lean-low-current.test.ts` (proved, refuted, altered certificate and forged products
rejected), `tests/db/note-pipeline.test.ts` (each rule from a note through the simulated model, a
person's validation, the engine and Lean, displayed as a fire safety rule),
`tests/unit/dictionary.test.ts`, `tests/unit/calc-note.test.ts`.
