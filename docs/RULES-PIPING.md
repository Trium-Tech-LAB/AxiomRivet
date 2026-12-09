# Rules of the engine for piping (R71 to R77)

What the rule engine (`engine/`) and the Lean checker (`lean/Check/Rules.lean`) compute for the
piping package of version 1.6, approved by the maintainer on 2026-12-07. The general behaviour of
every rule (exact rationals, certificate, Lean recomputation, no value of the trade in the code,
refusals as `not_verifiable`) is the one described in [RULES-HVAC.md](RULES-HVAC.md), "What every
rule does"; the rules this package copies are in [RULES-SPRINKLER.md](RULES-SPRINKLER.md) (the
pressure of a path, the bracket of a stated loss) and [RULES-CFO.md](RULES-CFO.md) (a root decided
by squaring).

**Status: not validated, not fire safety.** Every rule of this file ships `not_validated` with the
label "not validated, indicative result" on every result and export, a feedback button on every
result and a sampled audit (R5a). Piping is not a fire safety trade: these are ordinary
`not_validated` subjects (`fire_safety = false`, migration `20270117100100`), so their results
show `satisfied` or `violated` for one validated requirement on one object, with the assurance
level and the label beside it, as the HVAC rules do. Nothing is aggregated into a statement on a
network, a document or a project. The gate of R71 is a piping practitioner's review, not done.

**No value of the trade is written in the code.** The simultaneity coefficient, the Strickler
coefficient, the expansion coefficient of water, the thermal conductivity of an insulation, the
density and the heat capacity of the fluid, the atmospheric pressure a note adds to gauge
pressures, the reserves and the minimum flows come from the note, the contract or the deployer's
imported texts (R17: NF DTU 60.11 and the texts for heating and cooling water networks), validated
by a person. No text of these standards enters the repository, and the fixtures use invented
values. The only constants in the code are conversions of units, the bounds of pi and of e (below)
and the formulas themselves.

## Units (R71)

| Dimension | Units as written | Reference |
|---|---|---|
| pressure | `mCE`, `m CE`, `mWC`, `m WC`, and since the audit of 1.7 `daPa`, `hPa`, `mmCE`, `mm CE`, `mmWC` (added to `Pa`, `kPa`, `bar`, `mbar`) | `Pa` |
| slope | `mm/m`, `cm/m`, `%` | a ratio, `1` |
| loss per metre of an insulated pipe | `W/m` | own dimension, `W/m` |
| volume | `l`, `L` (read by the note reader since R74; the engine has read them since R20) | `m3` |

- A metre of water column is exactly 9.80665 kilopascals (980665 / 100 pascals). A capital M
  before the letter is a mega prefix and is refused, never read as milli (`MCE`, `M CE`, `MWC`,
  `Mbar`); spaces between the prefix and the letter do not matter (`mega_prefix`).
- A slope is a ratio, however it is written: 12 mm/m, 1.2 cm/m and 1.2 % are the same 12/1000.
- A loss per metre of pipe in `W/m` is a dimension of its own (`PowerPerLength` in the engine,
  `.powerPerLength` in Lean): it converts to no other, so a power against a loss per metre is a
  `dimension_mismatch`. The new quantity kind `power_per_length` (migration `20270117100000`) is
  entered by a person; flows, velocities, pressures, powers, volumes, diameters and a slope reuse
  `volume_flow`, `velocity`, `pressure`, `power`, `volume`, `length` and `ratio`.
- The calculation-note reader reads `mCE`, `mWC` (lower-case m only), `mm/m`, `cm/m`, `W/m` and a
  litre in either case, placed after every unit that starts with it (`l/s`, `l/min`, `l/h` win);
  they are kept out of `ENGINE_UNIT_KINDS` as R57 and R64 did for theirs (`NOTE_UNIT_KINDS` of
  `src/lib/calc-note/numbers.ts`).
- **Added by the audit of 1.7** (`tests/unit/note-reader-audit.test.ts`). `daPa` is 10 Pa, `hPa`
  100 Pa, a millimetre of water column (`mmCE`, `mm CE`, `mmWC`, `mm WC`) exactly 9.80665 Pa; a
  `mm` before a water-column word is no length. A heat transfer coefficient written `W/m².K`,
  `W/m2.K`, `W/m²K`, `W/(m².K)` or with °C is folded to `w/(m2.k)`, with no kind. A minus sign
  written as a hyphen, a minus sign (U+2212), or a dash (U+2010 to U+2013) is read: "–7 °C" is
  −7 °C, no longer 7 °C. A unit that goes on in brackets (`0,45 W/(m³/h)`, `0,5 l/(s.m²)`) is not
  read in part: the number is counted as not read, as are a range written without spaces
  (`10-20 Pa`, and `10 000–12 000 m³/h`, whose last three digits were read as a value of 0), a
  product (`2x16 A`), a power of ten (`1e3 Pa`), a number stuck to a dash after something else
  (`CTA-12 kW`, the second value of `12 kW–15 kW`) and a head spelt in words (`12 m d'eau`,
  `12 mm de colonne d'eau`). A lower-case `ce` before a lower-case word is the French
  demonstrative, no water column (`30 mm ce qui donne` is 30 mm). In a document in English a
  comma right after a lone zero is a decimal mark (`0,045` is 0.045, it was read as 45). A number alone, with no unit,
  is still not listed (page and article numbers would flood the list). A number that reads two
  ways (`1,200`, `1.200`; never one that starts with zero) keeps its mark up to the screen, which
  offers both readings, and the database refuses a validation that states no value (`AR112`). The
  datasheet comparison has its own reader and unit list (`src/lib/datasheet/compare.ts`), which
  this audit lot did not extend.
- **What the note reader refuses or reads otherwise (review of 1.6, S2).** A thermal conductivity
  written `0,035 W/m.K`, `W/m K`, `W/m·K`, `W/mK`, `W/m-K`, `W/m°C`, `W/m.°C`, `W/m °C`,
  `W/(m.°C)` is folded to the engine's `w/(m.k)` (the unit R77's conductivity input is read in, no
  quantity kind as for `W/(m.K)`), never read as `W/m`, the loss per metre of pipe. A head per
  metre `0,015 mCE/m` (also `m CE/m`, `mWC/m`) is listed as written, unit `mce/m`, with no kind:
  the engine does not convert it, so no rule reads it and it is never taken for a head. `m CE` and
  `m WC` accept a no-break or narrow no-break space inside. A bare `m` followed by `C.E.`, `ce`,
  `wc`, `H2O`, `de colonne d'eau` or `d'eau` is no length (`12 m de long` is still one). A unit
  followed by a slash, a point or a middle dot and a letter or a degree sign is another unit and
  is not read (`0,012 m/m`, `100 W/K`, `5 Pa.s`, `5 kW·h`; `24 h/24` still reads `24 h`). `316 L`,
  `316L`, `304 L`, `304L` (steel grades), an `L` before an equals sign (`Tronçon 3 L = 12 m`) and
  an `l` before an apostrophe (`2 l'emporte`) are no litres. **A lone `l` or `L` in a cell is a
  unit only in brackets (`(l)`, `[L]`) or in a number format**: unbracketed, it is as often the
  symbol of a length (`L | h` is a header of symbols, not a row of units), so a litre column
  whose units sit unbracketed in a row of their own keeps its values without a unit, for a person
  to give. Narrowest safe rule chosen: only the one-letter litre, no other single letter.

**Pure numbers.** The expansion coefficient of water (`expansion`) and the Strickler coefficient
(`strickler`) are written without a unit in a note (`Coefficient de dilatation : 0,0312`,
`K = 71`): the pattern of `public.pure_number_input_pattern()` gains both (migration
`20270117100200`, mirrored by `PURE_NUMBER_INPUT` in `src/lib/checks/rules.ts`; a unit test compares
both with the engine's sources). The simultaneity `coefficient` and the `fitting.N.zeta` were
already in it. **The slope is not a pure number input**: a bare "1,2" is a percentage as often as a
ratio, so a slope is read only with a unit, and a bare number is refused (below).

## Rules (R72 to R77)

R72, R73 and R74 are a capacity (A) against a demand (B) plus the validated reserve, absolute or
relative (B × (1 + reserve)), a minimum only (`ge`, `gt`), Lean method `covers`-like with its own
terms. R75 and R76 are capacities decided without a root. R77 is a deviation with a logarithm. A
second tolerance on the requirement is refused (`tolerance` is the reserve), as in every rule
whose margin is its threshold.

- **`transported_power_vs_emitters` (R72)**: the power the flow carries, ρ · cp · Q · ΔT, against
  the sum of the powers of the emitters or units it feeds (list `emitter.N`, plain powers, at
  least one) plus the reserve. Fixed inputs `flow`, `density`, `heat_capacity`,
  `temperature_difference`, all positive. The difference is read **as a difference**: 17 °C and
  17 K are the same 17 K, and a negative or zero difference is refused (a swapped supply and
  return is a sign error, never taken in absolute value). Exact rationals: A is the power carried,
  B the sum plus the reserve. Lean method `transportedPower`. Requirement kinds: `power` or
  `ratio`. The water velocities of R72's first part are the existing `pipe_water_velocity_max`
  (R29).
- **`pump_pressure_vs_network` (R73)**: the pressure available at the pump (fixed input
  `pump_available`, in Pa, bar or mCE) against the pressure the network needs, the sum of the
  losses stated along it: sections (loss per metre × length, `section.N.loss_per_m`,
  `section.N.length`), fittings (coefficient × dynamic pressure, `fitting.N.zeta`,
  `fitting.N.velocity`, with the stated fluid `density`, optional but needed as soon as a fitting
  is listed) and plain pressures (`component.N`: a heat exchanger, a valve, a boiler). The same
  code as `fan_pressure_vs_network` and `sprinkler_pressure_vs_path`: the capacity input is the
  only difference. A minimum only. Requirement kinds: `pressure` or `ratio`. **The friction
  factor of the water network is the rule of R25a, built once**: `friction_loss_consistency`
  compares a stated loss per metre with the Colebrook value of the stated velocity, diameter,
  roughness, viscosity and density, so a water loss per metre is checked by the same gate, the
  viscosity and the density being the note's.
- **`expansion_vessel` (R74)**: the stated volume of the vessel (A) against the volume required,
  V · e · Pf / (Pf − Pi), V the water volume of the installation, e its expansion coefficient (a
  pure number), Pi and Pf the initial and final pressures in absolute terms (B). Fixed inputs
  `vessel_volume`, `water_volume`, `expansion`, `initial_pressure`, `final_pressure` and
  `atmospheric_pressure`, **all required** (review of 1.6, M1). A note that states gauge pressures
  gives the atmospheric pressure it assumes, which is added to both; a note that states absolute
  pressures enters an atmospheric pressure of **0**, explicitly. Without the input the check does
  not run (the engine says `missing_input:atmospheric_pressure`): omitting it used to take gauge
  pressures as absolute and understated the volume required by about a quarter (850 l, e = 0,0312,
  1,3 and 3,7 bar gauge: 40,89 l instead of 52,08 l with 1,0133 bar). The initial pressure with the
  atmospheric pressure added must be positive, the atmospheric pressure is never negative. The
  final pressure must exceed the initial one. Exact rationals; a relative reserve multiplies the volume
  required. Lean method `expansionVessel`. Requirement kinds: `volume` or `ratio`.
- **`domestic_simultaneity` (R75)**: the probable flow of the outlets of a domestic water
  network, Qp = c · S / √(n − 1), c the simultaneity coefficient the note states (a pure number),
  S the sum of the base flows of the outlets listed (`outlet.N`, plain volume flows, all
  positive), n the stated count (fixed input `count`, a whole number written with the unit `u`,
  two at least), against the stated design flow (`design_flow`) that must cover Qp plus the
  reserve. **Decided by squaring**, all values being positive: with E the design flow less the
  reserve (or over one plus it), E ≥ Qp holds exactly when E ≥ 0 and E² (n − 1) ≥ c² S², strictly
  for `gt`; A and B of the certificate are those two exact rationals. A reserve that alone exceeds
  the design flow gives 0 against 1: it fails whatever the outlets. **The probable flow shown is
  rounded up** to 12 decimals in m3/s (a demand is never understated), the least n/10^12 whose
  square reaches (c S)² / (n − 1); Lean receives it as a fourth fixed input (scale 12) and checks
  it itself (`leastUpperRoot`), so that a proof never stands beside a wrong displayed value. Lean
  method `simultaneity`. Requirement kinds: `volume_flow` or `ratio`. **Version 2 (R106,
  2026-12-09)**: beside the outlets one by one, groups of identical outlets, `group.N.flow` (the
  base flow of one outlet) and `group.N.outlets` (their number, a positive whole number with the
  unit `u`); either list may be empty, not both. n counts every outlet of every group and S adds
  each group's flow times its number, so that a building's main is no longer cut at the 100 items
  of a list (the limit stays on items). Lean receives a group as a `linear` term (a flow times a
  number) and checks that the count is the sum of the outlets. Without a group, the result of
  version 1.
- **`gravity_flow` (R76)**: the flow a gravity pipe carries by Manning-Strickler, Qc = K · S ·
  Rh^(2/3) · i^(1/2), K the Strickler coefficient the note states (a pure number, the formula in
  SI), S the wetted area, Rh the hydraulic radius, i the slope, against the flow it must carry
  plus the reserve. **Decided by sixth powers**, all values being positive: Qc ≥ B exactly when
  Qc⁶ ≥ B⁶, with Qc⁶ = K⁶ S⁶ Rh⁴ i³, integers once the fractions are cross-multiplied. **The
  capacity shown is rounded down** to 12 decimals in m3/s (a capacity is never overstated), the
  greatest n/10^12 whose sixth power is at most Qc⁶; Lean receives it as a sixth fixed input and
  checks it (`greatestLowerRoot6`). Fixed inputs `flow`, `strickler`, `wetted_area`,
  `hydraulic_radius`, `slope`. Lean method `gravityFlow`. Requirement kinds: `volume_flow` or
  `ratio`.
- **`insulation_heat_loss_consistency` (R77 with R25b)**: the stated loss per metre S (W/m) of an
  insulated pipe against q = 2π · λ · ΔT / ln(De / Di), λ the conductivity of the insulation the
  note states, ΔT the temperature difference between the fluid and the ambient (a difference, as
  in R72), De the outer diameter (with the insulation) and Di the inner one, De above Di. A
  maximum only (`le`, `lt`) on the deviation |S − q|, or |S − q| / q against a ratio. Requirement
  kinds: `power_per_length` or `ratio`. Decided as the Hazen-Williams rule of R66 is, see below.
  The stated insulation **thickness** against a required minimum is a plain `threshold`
  (R77 in the roadmap), not a rule of this file. **Version 2 (R106, 2026-12-09)**: an optional
  input `surface_coefficient`, the outer surface coefficient h in `W/(m2.K)` (positive), for a
  note that adds the surface resistance: q = π · ΔT / (ln(De / Di) / (2λ) + 1 / (h · De)),
  written q = 2π · λ · ΔT / (ln(De / Di) + 2λ / (h · De)). The case of the 1.7 audit (DN 50 under
  30 mm, λ = 0,035, ΔT = 50 K) gives 15,92 W/m without h and 14,56 W/m with h = 9: a note stating
  14,56 W/m was reported as a gap by version 1. Without h, the result of version 1.

### How R77 is decided

ln r, r = De / Di, is not a rational. The engine brackets it with witnesses p/q ≤ ln r ≤ p'/q,
each certified with integer powers: p/q ≤ ln r when e_hi^p ≤ r^q, and ln r ≤ p'/q when r^q ≤
e_lo^p', with e_lo = 2718281828459045 / 10^15 and e_hi = 2718281828459046 / 10^15 (the two
rationals are written once in the engine and once in Lean, which does not read the engine's).
pi is bracketed by 333/106 < π < 355/113, as the pipe rule of R20 brackets it. The loss then
lies in [q_lo, q_hi] with q_lo = 2 λ ΔT π_lo / p'/q and q_hi = 2 λ ΔT π_hi / (p/q). With h
(version 2), the shift s = 2λ / (h De) is added to both ends of the bracket of the logarithm:
q_lo = 2 λ ΔT π_lo / (p'/q + s) and q_hi = 2 λ ΔT π_hi / (p/q + s); Lean computes s from the
sixth fixed input.

The stated loss is compared with every q of the bracket: a deviation at most the threshold for the
largest deviation of the bracket proves that the maximum holds; above it for the smallest (zero
when S lies inside the bracket) proves that it fails. Otherwise the bracket is refined: the
witnesses are tried at the denominator **1/1000**, then **1/10000**; if the second is not enough,
the result is `too_close_to_decide`, left to a person with no formal proof. The interval
[q_lo, q_hi] in W/m is shown beside the result and the witnesses are what Lean receives. Lean
methods `insulationUpper` (the largest deviation proves a maximum holds) and `insulationLower` (the
smallest proves it fails) check the two inequalities on the witnesses (`logBelow`, `logAbove`, with
Nat arithmetic), that they are at most 10000 in denominator and 50000 in numerator, and recompute
both losses and the deviation.

### Pressure drop of a valve from its Kv (R110, 2026-12-09)

`valve_pressure_drop_consistency`: A = |stated − (Q / Kv)² bar|, B = the threshold (a pressure,
or a ratio of the recomputed drop), maximum. Kv is written as what it is by definition, the flow
under a drop of one bar (m³/h, or any flow unit), so that Q / Kv is a pure number and the drop
exact: Lean recomputes it. Example: 2.5 m³/h through Kv 5 m³/h is 0.25 bar. Not validated by
any practitioner (R5a); not fire safety (its alias runs in a fire safety package).

## Refusals

A refusal is a `not_verifiable` result with its reason, never a `satisfied` or `violated`, and no
formal proof:

- `unit_required:slope`: the slope is a bare number (unit `1` or `-`). It is never read as a ratio
  or as a percentage.
- `count_mismatch:count`: the stated count is not the number of outlets listed. `out_of_range:count`:
  fewer than two outlets (the formula divides by n − 1). A count that is not a whole number is
  refused (`not_whole`).
- `non_positive_input:pressure_difference`: the final pressure does not exceed the initial one;
  `non_positive_input:initial_pressure`: the initial pressure, with the atmospheric pressure added,
  is not positive.
- `non_positive_input:temperature_difference` (zero) and, at entry, a negative difference (the
  database refuses it, constraint `check_input_value_check`, the engine `invalid_value`).
- `outer_diameter_not_above_inner`, `non_positive_input:*` for a zero or negative inner diameter,
  conductivity, area, radius, coefficient or flow.
- `dimension_mismatch:*` and `unknown_unit:*` for a value in the wrong dimension or a unit the
  engine does not read, `MCE` and the other mega prefixes among them;
  `comparator_not_supported` for a maximum on a capacity and a minimum on a deviation;
  `unexpected_input:*` for an input the rule does not read (the fan's `fan_available` on the pump's
  rule).
- `too_close_to_decide`: a deviation of R77 inside the second bracket (or a ratio of diameters so
  close to one that the logarithm has no lower witness).
- `missing_input:atmospheric_pressure` from the engine when a request reaches it without the
  atmospheric pressure of R74; at entry a required input missing means the check does not run and
  no result is recorded.

## Choices

The most cautious, which a practitioner may revise:

- the six rules are ordinary `not_validated` subjects, not fire safety;
- no coefficient is written in the engine: simultaneity, Strickler, expansion, conductivity, the
  properties of water and the atmospheric pressure are inputs. A note with a coefficient the tool
  does not read stays "not checked by the engine" with a human review (R19);
- the slope must carry a unit; a bare number is refused rather than guessed;
- the atmospheric pressure of R74 is required, 0 meaning that the pressures are absolute: the tool
  never adds a standard atmosphere of its own and never assumes that a pressure is absolute;
- the count of R75 must equal the number of outlets listed, so that the sum and the count describe
  one network, and is two at least;
- the demand shown is rounded up and the capacity shown is rounded down, so that a displayed value
  never flatters the result;
- a temperature difference in degrees Celsius is a number of kelvin, never converted as a level;
- the reserve (`tolerance`) is the requirement's threshold; a second tolerance is refused.

## Limits

- **Not validated by any practitioner (R5a).** The gate of R71 is a piping practitioner's review,
  not done; nothing of this file is validated. The measurement M-piping on real notes (R78) is
  pending its notes and a practitioner.
- The tool does not size a network, find the critical branch or choose a coefficient: it compares
  what a note states with what the formula gives from the note's own coefficients. The losses
  listed are those the note gives, not checked to be those of one path.
- The expansion volume is the first-order formula with the stated expansion coefficient; the
  pre-charge pressure of the vessel and its acceptance factor are not modelled.
- R77 checks the stated loss of a cylindrical pipe: no support, no valve, no moisture, no radiation.
  Because of the bracket of pi (333/106 to 355/113, about 3 parts in 100 000), a threshold finer
  than about that share of the loss is `too_close_to_decide` however thin the bracket of the
  logarithm; the ratio of diameters is limited to ln r below 5.
- Lean accepts at most 12 decimals and 24 digits in the written inputs of R77, and 12 decimals for
  the displayed flows of R75 and R76. A flow shown in l/h may therefore sit within 1e-12 m3/s of
  the bound it is compared with (the display rounds, the certificate does not: the certificate and
  the state stay right).
- A metre of water column is exactly 9806,65 Pa; the head of a pump in metres of hot water or of a
  glycol mixture is not (about 3 % less pressure at 80 °C than the same head of cold water). A note
  must state the head as a pressure, or the person converts it with the density of the fluid; the
  tool does not.
- A bare expansion coefficient meant as a percentage ("3,12" for 3,12 %) is read as 3,12, that is
  312 %: the volume required is overstated, so a vessel that is large enough shows a false
  `violated`, the safe direction. The pure number is read as written, and the note should write
  0,0312.
- The sampled audit of this package (M-piping) is `evals/PIPING.md` (R78); its datasheets are the
  next section.

## Datasheets of a piping package (R78)

The datasheet comparison of R22 (step 63 of `docs/PLAN-v3.md`) reads the piping units of R71 on a
datasheet, in a list of their own (`PIPING_UNIT_KINDS`, `pipingUnit`, `datasheetUnitKind` in
`src/lib/requirements/values.ts`; `readValue`, `FACTORS` and `flagOf` in
`src/lib/datasheet/compare.ts`), and the database mirrors it. It copies R69's
([RULES-SPRINKLER.md](RULES-SPRINKLER.md), "Datasheets of a sprinkler package").

- **Units read.** `mCE`, also written `m CE` (one space inside), a metre of water column, exactly
  9.80665 kPa, so `85 kPa` against at least `9 mCE` (88.26 kPa) is a gap; `l`, the litre of a vessel,
  in either case, a volume compared with a volume only; `W/m`, a loss per metre of insulated pipe, a
  dimension of its own compared with another loss per metre only. `kPa`, `bar`, `mbar`, `m³/h`,
  `l/s`, `l/h`, `kW` and `W` are read as before, and compared across their units (`900 W` against at
  most `0,75 kW`, `4 l/s` against at least `12 m³/h`, `1200 mbar` against at least `1,5 bar`). `mWC`
  (the English spelling the engine reads) and `m3` are not read on a datasheet: the value stays to
  compare. The note reader and the requirement proposals keep their own lists.
- **A capital M before a letter is a mega prefix** and refuses the value (`MCE`, `M CE`, `MWC`,
  `MW/m`), in the unit and in the passage, with or without a space, never read as milli. A head
  `m CE` is never read as twelve metres either (`12 m CE`: the length `m` followed by `CE` is
  refused, in the application and in the database).
- **Never read** (as for every unit since R22, and for these units a joining mark before a letter
  or a digit): a unit that goes on (`0,035 W/m.K`, `W/mK`, `W/m2`, `1 450 min-1`, `5 l/min`), a unit
  inside a word or in full (`6 barres`, `6 barrel`, `5 litres`), a value after a multiplier
  (`2 x 4 l/s`), after `min.` or `max.` or a sign, the upper bound of a range (`de 2 à 18 m³/h`), a
  temperature next to a pressure (`110 °C`) and a pressure class, a nominal diameter or a thread
  size (`PN 16`, `DN 50`, `1/2 po`) as a value (none of them is next to one of the units), a
  grouping of the other language. The value of a class (`PN 16`) is not read: its pair stays to
  compare.
- **Refused after the review of 1.6** (M2, S1; compare.ts, the citation trigger of migration
  `20270117100400` and the scorer of the bench say the same): a thermal conductivity written
  another way is no loss per metre (`0,035 W/m K`, `W/m°C`, `W/m.°C`, `W/m °C`, `W/m-K`, French or
  English); a head written as a column of water is no length (`12 m WC`, `12 m C.E.`, `12 m H2O`,
  `12 m de colonne d'eau`, `12 m d'eau`, but `12 m de long` is still a length); a litre, a head or a
  loss per metre followed by a slash, with or without spaces, is another quantity (`5 l / min`,
  `0.02 mCE / m`); `316 L`, `316L`, `304 L` and `304L` are steel grades, never litres (so a vessel
  of exactly 304 or 316 litres is not read either: a person compares, the safe direction).
- **Not fire safety.** A datasheet of a piping work package is an ordinary one: the exception of
  R28 does not apply to it, a value within its bound is shown (with the label "not validated,
  indicative result"), only a person's marking can make a datasheet fire safety.
- **Prompt and features.** `datasheet-5` names the piping works and asks for the unit in its own
  case (`mCE` or `m CE`, `l`, `W/m`); migration `20270117100300` adds the units to
  `datasheet_unit`, the mask of the mega prefix now covers the spaces, `m CE` is read in the
  citation trigger, and version 5 of the features `datasheet_comparison` and
  `datasheet_comparison_fire_safety` (every version of the comparison has its fire safety
  counterpart, a test checks it), both not validated.
- **Bench** (`evals/DATASHEET.md`, section 5, thresholds fixed by the maintainer on 2026-12-08 and
  written before the code, commit `R78 bench`): a circulating pump (French) and an expansion vessel
  with its insulated pipe (English), 8 planted gaps (P44 to P51), 7 other pairs, decoys. Oracle and
  `oracle_reader` 51/51 and 32/32, every gate passes in every mode, the simulated reader 41/51
  against its floor of 39 (met, 6 of R78's 8; it was 42/51 and 7 of 8 before the decoys of the review
  of 1.6 were added, see below) and 35/43 against R69's floor of 34 (met); R62's
  floor of 32 for the earlier 35 gaps (30) is still missed. A live model run has not been done.
- **Tests**: `tests/unit/datasheet-compare.test.ts` (each unit, each decoy refused, flags across
  units, a head in `m CE`), `tests/unit/piping-datasheet.test.ts` (not fire safety, the dimension of
  each unit), `tests/unit/datasheet-bench.test.ts` (mutants), `tests/db/datasheet.test.ts` (forged
  rows refused by the trigger, a pair turned into an ordinary `threshold` check, within rows shown),
  `tests/e2e/datasheets.spec.ts` (English and French).

Not done, and the most cautious choices: a pump curve, a vessel's sizing table or an insulation's
conductivity chart (tables, scans) are not read; a thermal conductivity in `W/m.K` is never a
loss per metre; no value of the trade is written in the code or the bench beyond fabricated ones. A
person turns a quantified pair into a check as for any datasheet (R22); the check carries the unit
as written (`m CE` included, which the engine reads). Not validated by any practitioner (R5a): the
gates are a piping practitioner's review and a live model run, neither done.

## Tests

`engine/tests/piping.rs` (the units, worked examples satisfied and violated for each rule with
their boundaries, `ge` and `gt`, absolute and relative reserves, the refusals, the 12-decimal
rounding of R75 and R76 against integer arithmetic, the bracket of R77 checked with integers
independently of the engine and its refinement to `too_close_to_decide`, proptests against exact
integers and floating point), `tests/unit/lean-piping.test.ts` (each rule proved and refuted by
Lean, altered certificates and displayed values rejected, forged witnesses),
`tests/db/piping-rules.test.ts` (each rule through the database, the engine and Lean, satisfied and
violated with the not validated label, the quantity kinds each rule binds, the inputs it reads
against the database, the refusals), `tests/db/note-pipeline.test.ts` (each rule from a fabricated
note through the simulated model, a person's validation, the engine and Lean, with a pure number
written bare, a pressure in mCE, a slope in mm/m and cm/m, and the lists),
`tests/unit/pure-number-inputs.test.ts`, `tests/unit/calc-note.test.ts`,
`tests/e2e/piping-checks.spec.ts` (a requirement and a check of one piping rule through the
screens, with the label).
