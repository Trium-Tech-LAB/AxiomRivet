# Rules of the engine for sprinkler systems (R64 to R67)

What the rule engine (`engine/`) and the Lean checker (`lean/Check/Rules.lean`) compute for the
sprinkler package of version 1.5, approved by the maintainer on 2026-12-07. The general
behaviour of every rule (exact rationals, certificate, Lean recomputation, no value of the trade in
the code, refusals as `not_verifiable`) is the one described in [RULES-HVAC.md](RULES-HVAC.md),
"What every rule does"; the low-current rules this package copies are in
[RULES-CFA.md](RULES-CFA.md).

**Status: not validated, fire safety.** Every rule of this file ships `not_validated` with the
label "not validated, indicative result". All six rules are fire safety subjects (a sprinkler rule
is a fire safety rule, CLAUDE.md): until a fire safety validator validates them, their results show
only possible gaps, and a check that finds none is "not shown". The tool never says that a
sprinkler installation is sufficient, and **the insurer's or certifier's approval is never
implied**: the statement of `validation.fireSafety` says that the tool replaces neither the
insurer's or certifier's approval nor the acceptance tests on site, and it stands on the checks
screen of every deliverable of a sprinkler work package (also before any check is set up), as it
does for a smoke control one.

**No value of the trade is written in the code.** Design densities, design areas, durations,
K factors, Hazen-Williams coefficients, minimum flows and pressures, and the hazard classes come
from the note, the contract or the deployer's imported rule book (R17: the insurers' rule book
APSAD R1, NF EN 12845), validated by a person. No text of these standards enters the repository,
and the fixtures use invented values. The only constants in the code are conversions of units and
of the formulas themselves (below).

## Units (R64)

| Dimension | Units as written | Reference |
|---|---|---|
| volume flow | `l/min` (added to `m3/s`, `m3/h`, `l/s`, `l/h`) | `m3/s` |
| flow per area, a density | `mm/min`, `l/min/m2`, `l/(min.m2)` (also `l/min/m²` and `·`) | `m3/s/m2` |
| K factor of a head | `l/min/bar0.5`, written `l/min/bar^0.5`, `l/min/bar½`, `l/min/√bar` as well | own unit |
| pressure | `mbar` (added to `Pa`, `kPa`, `bar`) | `Pa` |
| linear pressure loss | `kPa/m`, `bar/m`, `mbar/m` (added to `Pa/m`) | `Pa/m` |

A capital M before a letter is a mega prefix and is refused, never read as milli (`Mbar/m`).

**Pure numbers.** A Hazen-Williams coefficient, a power factor or a loss coefficient is written
without a unit: `Coefficient de Hazen-Williams C = 120`, `cos φ : 0,85`. The note reader reads a
number at the end of a line, after a label and a colon or an equals sign, with no unit
(`labelledPureNumberOf`, `src/lib/calc-note/numbers.ts`); in a table, a bare cell was already
read. Such a value fills only an input the engine reads as a pure number (`Dimension::Ratio`):
`bind_note_item_input` enters it with the unit `1` when the input's name matches
`public.pure_number_input_pattern()` (migration `20270116100200`, mirrored by
`PURE_NUMBER_INPUT` in `src/lib/checks/rules.ts`; a unit test compares both with the engine's
sources), and refuses it for any other input (a diameter, a flow, a stated loss).

One millimetre per minute is one litre per minute per square metre: both are 1/60000 m3/s per m2.
The K factor is a dimension of its own, `KFactor` in the engine and `.kFactor` in Lean, with a
1:1 factor in its own unit: only `head_discharge` reads it and it converts to nothing else. The
calculation-note reader reads them in either case of the L and folds every spelling of the K
factor to `l/min/bar0.5`, the one the engine reads (NFKC turns `½` into a fraction slash, which
the aliases of `numbers.ts` also fold). They are kept out of `ENGINE_UNIT_KINDS`, as R57 did for
the low-current units: the requirement proposals do not read them; the datasheet comparison reads
them from a list of its own (R69, below).
New quantity kinds (migration `20270116100000`): `k_factor` and `volume`, entered by a person;
densities, flows, pressures and durations reuse `flow_per_area`, `volume_flow`, `pressure` and
`duration`.

## Rules (R65 to R67)

Each is a capacity (A) against a demand (B) plus the validated reserve, absolute or relative
(B × (1 + reserve)), a minimum only (`ge`, `gt`), Lean method `covers`, except the two rules
that need more.

- **`sprinkler_design_flow` (R65)**: the demand the note states for the design area (fixed input
  `design_flow`, a volume flow) against the sum over the design areas of density times area (list
  `design_area.N.density`, `design_area.N.area`, at least one, both positive) plus the allowances,
  hose streams for instance (list `allowance.N`, plain volume flows, optional). Lean reads each
  area as `Term.linear` (a flow per area times an area, a volume flow). Requirement kinds:
  `volume_flow` or `ratio`.
- **`head_discharge` (R65)**: the discharge of a head, Q = K √P, against the minimum flow of a
  head the requirement states (an absolute volume flow). Decided by squaring, all values being
  positive: K² P ≥ Qmin², with P in bar, Q in litres per minute (strictly for `gt`). A and B of
  the certificate are those exact rationals. **The discharge shown is rounded down** to 12
  decimals in m3/s (a minimum is never overstated): the engine shows the greatest n/10^12 whose
  square is at most the true square, and Lean receives it as a third fixed input (`m3_s`, scale
  12) and checks it itself (`greatestLowerRoot`: n²·q₂ ≤ q₁·10^24 < (n+1)²·q₂); `Problem.display`
  returns it, so that a proof never stands beside a wrong displayed value. A zero K or P is
  `non_positive_input`; a relative threshold is refused (`relative_threshold_not_supported`):
  the discharge is the compared quantity, a ratio has no reference. Requirement kind
  `volume_flow` only.
- **`sprinkler_pressure_vs_path` (R66)**: the pressure available at the start of the most remote
  path (fixed input `available_pressure`) against the pressure it needs, the sum of the losses
  stated along the path: sections (loss per metre × length), fittings (coefficient × dynamic
  pressure, with the stated fluid `density`) and plain pressures (`component.N`: the pressure at
  the most remote head, the static head as a pressure, the loss of the valve set). The same code
  as `fan_pressure_vs_network`, generalised by the name of its capacity input; a minimum only.
  Requirement kinds: `pressure` or `ratio`.
- **`hazen_williams_consistency` (R66 with R25b)**: the stated loss per metre S against the
  Hazen-Williams loss of the stated flow Q (l/min), internal diameter d (mm) and coefficient C
  (a pure number, unit `1`; a note writes it bare, `C = 120`, see "Pure numbers" below):

  J (bar/m) = 605000 · Q^1.85 / (C^1.85 · d^4.87)

  The constant 605000 is the conversion of the metric form of the formula, not a table of a
  standard; C comes from the note. The exponents are 185/100 and 487/100, so
  J^100 = 605000^100 · Q^185 / (C^185 · d^487) and a rational x is at most J exactly when
  x^100 · C^185 · d^487 ≤ 605000^100 · Q^185, naturals once the fractions are cross-multiplied.
  The engine finds rationals lo ≤ J ≤ hi (a floating point value only places the first, the two
  integer inequalities are then checked, and a few steps of ±1 correct it), first with 12
  significant digits, then, by exact bisection on integers, with 24. Converted to Pa/m (× 100 000),
  the deviation |S − J| (or |S − J| / J against a ratio) is compared with the threshold over the
  whole of [lo, hi], as R25a does: at most it for every J of the bracket proves that the maximum
  holds, above it for every J that it fails; otherwise the next bracket, then
  `too_close_to_decide`, left to a person. The interval [lo, hi] in Pa/m is shown beside the result
  (`interval`) and the witnesses in bar/m are what Lean receives (`wit`). A maximum only
  (`le`, `lt`); requirement kinds `pressure_per_length` or `ratio`. Lean methods `hazenUpper`
  (the largest deviation proves a maximum holds) and `hazenLower` (the smallest proves it fails)
  check the two inequalities with Nat arithmetic (`hwBelow`, `hwAbove`) and recompute the
  deviation from the witnesses.
- **`water_supply_vs_demand` (R67)**: the stated pressure of the supply or of the pump curve at
  the demand flow (fixed input `supply_pressure`) against the pressure demanded (fixed input
  `demand_pressure`) plus the reserve. Lean `covers` with plain terms. Requirement kinds:
  `pressure` or `ratio`.
- **`tank_volume` (R67)**: the volume of the tank (fixed input `tank_volume`) against the flow
  times the duration (fixed inputs `flow`, `duration`), the duration being the one the applicable
  rule book sets, read from the note or the requirement. Durations have the hour as their base
  unit (R57), so the term is the flow in m3/s × the duration in hours × 3600: the same factor in
  the engine and in `Term.val` of Lean for exactly that pair of dimensions, which Lean accepts
  as a `Term.linear` of dimension volume (`volume` is allowed among the dimensions of `covers`).
  Requirement kinds: `volume` or `ratio`.

### Sprinkler demand from the heads in operation (R111, 2026-12-09)

`sprinkler_heads_flow`: A = the stated design flow (or the supply's), B = Σ over groups of the
flow of one head × the number of heads in operation (`head_group.N.flow`, `head_group.N.heads`, a
whole number), plus the allowances of R65 (`allowance.N`), plus the reserve (a flow or a ratio);
minimum. The number of heads and the flow of one come from the imported rule book or the note,
through a person. A fire safety rule: until validated, a demand the design flow covers is never
shown, one it does not cover is a possible gap. Lean checks each group as a flow times a number.

## Choices

The most cautious, which a practitioner may revise:

- the six rules are fire safety subjects, as R58 to R60 were;
- `head_discharge` takes an absolute minimum flow only, never a ratio;
- the Hazen-Williams coefficient is a stated input of the pipe, never a default by material; the
  formula's own conversion constant is the only number in the code;
- design area and density are listed as they stand in the note: there is no lookup from a hazard
  class (`hazard_class` is a class the generic `classification_match` compares, its scale
  validated by a person);
- the written inputs of the Hazen-Williams rule keep the engine's 12 digits on each side of the
  decimal mark (`MAX_DIGITS`); Lean refuses more than 12 decimals and 24 digits, and brackets of
  more than 40 digits, so that the powers it raises stay bounded (`hazenWitnesses`).

## A sprinkler or low-current package is fire safety as a whole (review of 1.5)

An adversarial review found that a value of a sprinkler package that no rule of its own reads (a
design density, a design area, a supply duration, a hazard class) was checked with the general
rules (`threshold`, `ratio_min`, `classification_match`), whose results showed `satisfied`
unmasked under the fire safety statement; the same held for a low-current package since R57.
Migration `20270116100700`: there, as in a smoke control package, every check runs a fire safety
rule. A general rule set up on a deliverable or a requirement of a sprinkler or low-current
package becomes its fire safety alias (`fire_safety_threshold`, `fire_safety_ratio_min`,
`fire_safety_ratio_max`, `fire_safety_sum_balance`, `fire_safety_class_match`,
`fire_safety_pipe_velocity`): the same engine rule, version and Lean template, under a fire safety
subject of its own, so that its results show only possible gaps until a fire safety validator
validates it. Since the audit of 1.7 (migration `20270123100100`) every rule of the engine has
such an alias and none is refused there; fire safety follows the requirement in any work package
(docs/RULES-HVAC.md, "Which checks are fire safety"). A check set up before its deliverable or
requirement moved into such a package records its next result under the alias, and its earlier
results are displayed as fire safety ones. The checks screen offers every rule there. Tests:
`tests/db/fire-safety-packages.test.ts`, `tests/db/fire-safety-requirement.test.ts`.

The decimal shown beside an exact fraction (`≈`) keeps four significant digits below one (at most
twelve decimals), so that a head's 0.0016 m3/s is no longer shown as its bound, 0.00175 m3/s,
both "0.002" before (`decimal`, `engine/src/lib.rs`). It stays an approximation of the fraction
the engine compared and Lean checked.

## Limits

- **Not validated by any practitioner (R5a).** The gate of R64 is a sprinkler practitioner's
  review, not done; nothing of this file is validated.
- The hydraulically most remote path, the design area, the density and the allowances are as the
  note states them: the tool does not find the most remote head or choose a design area (no
  hydraulic network is modelled) and does not check that the losses listed are those of the path.
- The supply pressure is a stated value at the demand flow: no pump curve is interpolated.
- A bracket of 24 digits is the finest tried: a stated loss that equals the formula's value to
  twenty digits is `too_close_to_decide`.
- Heads and installations against the note, the schedules and the drawings (R68) and the
  datasheets of a sprinkler package (R69) are described below; the measurement (R70) is built
  as a sampled audit command, its figures pending real notes and a practitioner (`evals/SPRINKLER.md`).

## Tests

`engine/tests/sprinkler.rs` (worked examples satisfied and violated for each rule, units,
refusals, a planted `too_close_to_decide`, the 24-digit refinement, a proptest that the bracket
satisfies the integer inequalities and contains the floating point value, a proptest that the
discharge is rounded down),
`tests/unit/lean-sprinkler.test.ts` (each rule proved and refuted by Lean, a certificate altered by
one unit rejected, a discharge rounded up or down by one unit, in another unit or for another K
rejected, forged brackets, terms that are no flow or volume rejected, a seeded differential test
against the engine on random pipes), `tests/db/note-pipeline.test.ts` (each rule from a
fabricated note through the simulated model, a person's validation, the engine and Lean, displayed
as a fire safety rule, and the planted Hazen-Williams case left to a person),
`tests/unit/dictionary.test.ts`, `tests/unit/calc-note.test.ts`.

## Heads and installations against drawings (R68)

The valve sets (installations) of a sprinkler work package, each with the number of heads a
document states for it, counted in the hydraulic calculation note, in the valve set schedule, in
the schedules and bills in force and in the drawings (R21), each possible gap listed. A producer or
checker of ours enters each installation, citing an exact passage of the document (migrations
`20270116100300` for the result kind `sprinkler_reconciliation_item` and `20270116100400` for the
insert-only `sprinkler_installation_row`, `record_sprinkler_installation_row` and
`send_sprinkler_feedback`; a row of the same installation of the same document replaces the earlier
one, a withdrawal removes it). Screen `/projects/$projectId/sprinkler`, in the menu of accounts
that see a sprinkler package.

A row is `note` when its document is a register entry of kind `calculation_note` of a sprinkler
work package, `schedule` when it is an entry of kind `other` (the valve set schedule). The database
derives the source from the register entry (a source given to the function is checked against it)
and refuses any other document: a datasheet, a drawing, a method statement, a document of another
trade. The installation is the valve set tag, stored with its spaces collapsed (NFKC) and shaped as
a tag (a letter or a digit, then letters, digits, space, `.`, `_`, `/` or `-`, 40 characters at
most), so that every possible gap on it can be reported; the head count is a whole number from 0 to
100000, or none when the document states none.

Reconciled when read (`src/lib/sprinkler/reconcile.ts`), counted, each gap with its sources:

- `installation_in_note_not_in_schedule` and `installation_in_schedule_not_in_note`: an installation
  one source names and the other does not (compared by tag, case and spaces ignored), only when each
  source has at least one row; otherwise the screen says which source has none and lists nothing,
  instead of listing every installation as missing;
- `heads_differ`: the same installation with a head count stated in both sources and different,
  both values, both documents and both passages shown (each pair of a note row and a schedule row);
- `heads_not_stated`: a row whose document states no head count, to review whatever the other
  source holds;
- the installations against the schedules and bills in force of a sprinkler package or common to
  every package, and, only when a person switches the source on for the view, against the drawings
  read by R21 (R27's `reconcileZones`, one zone per row, the zone being its document, one item, its
  valve set): missing from the schedules or the drawings, extra in them (under a prefix the rows
  use), not read by the tag pattern.

Every count is the length of its list; an installation or a head count found is counted and never
listed. Fire safety: the feature subject `sprinkler_reconciliation` is marked fire safety, so only
possible gaps are listed, nothing says that an installation or its heads are complete or
sufficient, the screen carries the fire safety statement, and the insurer's or certifier's approval
is never implied. Each gap and each list as a whole takes a report (`send_sprinkler_feedback`,
checked against the current row, listing or drawing that lists it, including the other source for
the two installation lists and for `heads_differ`).

Choices (the most cautious) and limits:

- **Head counts are never compared with the drawings.** R21 reads equipment tags only and a head
  carries none; the drawings are compared for the valve sets only. The screen says so.
- the documents are those of the register (execution documents), the note or the valve set
  schedule; a schedule imported as a contract piece of the baseline is not an entry of the
  reconciliation (it is among the schedules and bills in force the installations are set against);
- two rows of one installation in two documents of one source are both kept and both listed where
  they are gaps (nothing is dropped); an installation named by a note and a schedule that both miss
  from the bill shows once per row;
- a row entered on an earlier index of a document is counted and not reconciled, as R61 does;
  the database checks a person's report against the same current index of each document
  (`is_current_register_document`, migration 20270117100500), so a valve set a revision removed is
  reported as the screen lists it;
- the valve set schedule template of the register is an entry of kind `other`, the kind the
  reconciliation reads as the schedule side;
- matching is by tag: a different writing of the same valve set shows as two gaps, listed for a
  person; a valve set the tag pattern does not read is listed as not read, compared by name between
  the two documents;
- the tool does not count heads in a drawing, check that the head count of a valve set is the
  design's, or find the valve set of a head: a person enters what the documents state;
- not validated by any practitioner (R5a): the gate is a sprinkler practitioner's review, and R21's
  measurement on real drawings before the drawings source is relied on, neither done.


## Datasheets of a sprinkler package (R69)

The datasheet comparison of R22 (step 63 of `docs/PLAN-v3.md`) reads the sprinkler units of R64 on a
datasheet, in a list of their own (`SPRINKLER_UNIT_KINDS`, `datasheetUnitKind` in
`src/lib/requirements/values.ts`; `readValue`, `FACTORS` and `flagOf` in
`src/lib/datasheet/compare.ts`), and the database mirrors it.

- **Units read.** `l/min` (a volume flow, 0.06 m3/h: `72 m³/h` against at least `1 500 l/min` is a
  gap), `mm/min` and `l/min/m2` (`m²` too; flow per area, a millimetre per minute is a litre per
  minute per square metre), the K factor `l/min/bar0.5` or `l/min/bar^0.5`, `mbar` (100 Pa) and
  `Pa/m`, `kPa/m`, `bar/m`, `mbar/m` (pressure per length). `bar`, `kPa` and `Pa` are read as
  before. The lower-case and the capital L are both the litre; every unit is read folded and the
  database folds it too.
- **A capital M before a letter is a mega prefix** and refuses the value (`Mbar`, `MBAR`, `Mbar/m`,
  `MPa/m`), in the unit and in the passage, never read as milli.
- **The K factor is a dimension of its own.** It is compared with another K factor, in either
  spelling, and with nothing else: a K factor against a requirement in `l/min`, or a pressure
  against a K factor requirement, is `to_compare`, never a gap or within (`flagOf`, and
  `datasheet_flag_of` in the database, which refuses a stored flag that disagrees). A K factor in
  another unit system (`gpm/psi^0.5`) or spelled another way (`l/min/bar½`, `l/min/√bar`) is in no
  list: it is never read, the pair stays to compare. A K factor is never converted.
- **Never read** (as for every unit since R22): a unit that goes on (`l/min` before `/m2` or
  `/bar0.5`, `bar` before `/m`, `mm` before `/min`; and, for these units, a joining mark before a
  letter or a digit: `5 l/min·m2`, `6 mbar-1`), a unit inside a word (`12 barrettes`, `4 barrier`),
  a value after a multiplier (`2 x 1500 l/min`), after `min.` or `max.` or a sign, the upper bound
  of a range (`de 0,5 à 12 bar`), a temperature next to a pressure (`68 °C`) and a thread size or a
  nominal diameter (`1/2 po`, `DN 15`) as a value, a grouping of the other language
  (`1,200 l/min` in English, `1.200` in French). What comes before a value is the application's
  rule (`readValue`); the database checks the unit, its case and mega prefix, the unit that goes
  on, the number boundaries and the flag, as since R22.
- **Fire safety.** A datasheet of a sprinkler work package follows the exception of R28 like a
  smoke control one (`sprinklerPackages` of `fireSafetyReason`, `packagesOf` of
  `compare.server.ts`; a datasheet with no work package in a project that has a sprinkler package
  too): a value within its bound is counted and not shown while the feature
  `datasheet_comparison_fire_safety` is not validated, only possible gaps are listed, the screen's
  reason says so (`datasheets.fireSafety.reasons.package`, en and fr). A person's marking does not
  lift the exception of a sprinkler package, as for smoke control.
- **Prompt and features.** `datasheet-4` names the sprinkler works and asks for the unit in its own
  case (`l/min`, `mbar`, `l/min/bar0.5`); migration `20270116100500` adds version 4 of the features
  `datasheet_comparison` and `datasheet_comparison_fire_safety`, both not validated.
- **Bench** (`evals/DATASHEET.md`, section 5, written before the code, commit `R69 bench`): a
  sprinkler head (French) and a fire pump set (English), 8 planted gaps (P36 to P43), 4 other pairs,
  decoys. Oracle and `oracle_reader` 43/43 and 25/25, every gate passes in every mode, the
  simulated reader 35/43 against its floor of 34 (met); on the earlier 35 gaps it still flags 30,
  R62's floor of 32 for them is still missed. A live model run has not been done (no budget).
- **Tests**: `tests/unit/datasheet-compare.test.ts` (each unit, each decoy refused, flags across
  units, the K factor beside other dimensions), `tests/unit/sprinkler-datasheet.test.ts` (fire
  safety by package, the dimension of each unit), `tests/unit/datasheet-bench.test.ts` (mutants),
  `tests/db/datasheet.test.ts` (forged rows refused by the trigger), `tests/e2e/datasheets.spec.ts`
  (English and French).

Not done, and the most cautious choices: a person turns a quantified pair of a sprinkler datasheet
into a check as for any datasheet (R22): the rule is the fire safety variant of the threshold,
`smoke_threshold`, as for a smoke control or a fire alarm datasheet (its name says smoke, kept
for the datasheets of every fire safety package; a general rule on a check of such a package
becomes its fire safety alias, see above); a pump curve, a head's hydraulic table or a valve set's loss
chart (tables, scans) are not read (R15 refuses scans, tables are not extracted); no value of the
trade is written in the code or the bench beyond fabricated ones. Not validated by any
practitioner (R5a): the gates are a sprinkler practitioner's review and a live model run, neither
done.
