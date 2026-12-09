# Rules of the engine for electrical power (R50 to R53)

What the rule engine (`engine/`) and the Lean checker (`lean/Check/Rules.lean`) compute for the
electrical power package of version 1.3, approved by the maintainer on 2026-12-06. The general
behaviour of every rule (exact rationals, certificate, Lean recomputation, no value of the trade in
the code, refusals as `not_verifiable`) is the one described in [RULES-HVAC.md](RULES-HVAC.md),
"What every rule does".

**Status: not validated.** Until an electrical practitioner reviews them (continuous improvement,
ROADMAP.md), every rule of this file ships `not_validated` with the label "not validated,
indicative result". The tool does not replace the initial verification of the installation by an
inspection body nor any certificate the installation needs before energising.

**No value of the trade is written in the code.** Utilisation and simultaneity factors, power
factors, tabulated currents, correction factors, resistivities and breaking capacities come from
the note, the contract or the deployer's imported tables (R17), validated by a person. The tables
of NF C 15-100 never enter the repository; tests use invented tables under invented references.

## Units (R49)

| Dimension | Units as written | SI |
|---|---|---|
| current | `A`, `kA`, `mA` | `A` |
| voltage | `V`, `kV` | `V` |
| active power | `W`, `kW` | `W` |
| apparent power | `VA`, `kVA` | `VA` |
| illuminance | `lx`, `lux` | `lx` |
| cross-section | `mm2`, `m2` (an area) | `m2` |
| resistivity (R52) | `ohm.mm2/m`, `Ω·mm²/m`, `ohm.m`, `Ω·m` | `ohm.m` |
| reactance per length (R52) | `ohm/m`, `mohm/m`, `mΩ/m`, `ohm/km`, `Ω/km` | `ohm/m` |
| resistance, reactance (R53) | `ohm`, `Ω`, `mohm`, `mΩ` | `ohm` |

The ohm is read from either of its code points (Ω U+03A9, Ω U+2126); as for the ampere, `mΩ`
is the milliohm, never a megohm. A unit written with a capital M before a letter (`MVA`, `MW`,
`MA`, `MΩ`) is a mega prefix, which folding to lower case would turn into milli: the engine and
Lean refuse it (`not_verifiable`) rather than misread it by 10⁹; a person enters the value in kVA,
kW, kA or Ω. A capital M before a digit or a sign (`M3/h`, `M/s`) is still the metre. An apparent power is never compared with an active power, nor added to one: the engine and Lean
keep them as two dimensions. The calculation-note reader takes the electrical units in capitals
only (`A`, `V`, `VA`), so the French word "a" is never read as amperes.

## The rules

| Rule | Kind (R20) | Inputs | A | B | Comparators |
|---|---|---|---|---|---|
| `power_balance` (R50) | balance | `source.N` (powers), `consumer.N.power`, `consumer.N.utilisation`, `consumer.N.simultaneity` (ratios), `power_factor` (ratio, only when needed) | Σ sources | Σ (P × K<sub>u</sub> × K<sub>s</sub>), divided by cos φ when needed, + threshold or × (1 + threshold) | any |
| `device_rating_vs_design_current` (R51) | balance | `device_rating` (I<sub>n</sub> or I<sub>r</sub>), `design_current` (I<sub>B</sub>) | I<sub>n</sub> | I<sub>B</sub> + threshold, or × (1 + threshold) | `ge` `gt` |
| `permissible_current_vs_device` (R51) | balance | `tabulated_current`, `correction.N` (ratios, none or more), `device_rating`, `device_factor` (ratio > 0, only when the governing text sets one) | I<sub>z</sub> = tabulated × Π corrections | (device factor ×) I<sub>n</sub> + threshold, or × (1 + threshold) | `ge` `gt` |
| `voltage_drop` (R52) | recomputed value | `phase_factor` (b), `current` (I), `length` (L), `cross_section` (S), `resistivity` (ρ), `reactance` (x), `power_factor` (cos φ), and exactly one of `phase_to_neutral_voltage` (V) or `line_voltage` (U) | ΔU = b I L (ρ cos φ / S + x sin φ), times √3 between phases with b = 1; in volts, or over the voltage read | threshold | `le` `lt` |
| `breaking_capacity_vs_short_circuit` (R53) | balance | `breaking_capacity` (I<sub>cu</sub>), `short_circuit_current` (I<sub>k</sub>, as stated) | I<sub>cu</sub> | I<sub>k</sub> + threshold, or × (1 + threshold) | `ge` `gt` |
| `breaking_capacity_vs_impedance` (R53) | recomputed bound | `breaking_capacity`, `voltage` (U), `factor.N` (ratios > 0, none or more), `loop_resistance` (R), `loop_reactance` (X) | I<sub>cu</sub> | F U / √(R² + X²) + threshold, or × (1 + threshold), F = Π factors | `ge` `gt` |

### Power balance (R50)

- **Sources** are the supply, the transformer or the generator powers the note states, in `kW` or
  `kVA`, all in one dimension. **Consumers** are the stated loads, each with its stated
  utilisation and simultaneity factors, all in one dimension. The factors are taken as stated:
  the rule does not bound them, a person validates each one.
- **Power factor.** When the consumers are active powers (`kW`) and the sources apparent powers
  (`kVA`), the demand is divided by the stated `power_factor`, which must be greater than 0 and at
  most 1 (`out_of_range:power_factor` otherwise); without it the result is `not_verifiable`. When
  both sides have one dimension, a `power_factor` is refused (`unexpected_input`) rather than
  ignored. Active sources against apparent consumers is refused (`dimension_mismatch`).
- **Threshold.** The requirement is a power reserve, in the source's dimension (Σ sources ≥ demand
  + 20 kVA), or a ratio taken on the demand side (Σ sources ≥ demand × 1.2). A ratio on zero
  demand is refused, as for every balance rule.
- **Worked example** (`engine/tests/electrical.rs`, `tests/unit/lean.test.ts`,
  `tests/db/electrical-rules.test.ts`). Loads of 200 kW (K<sub>u</sub> 0.8, K<sub>s</sub> 0.9)
  and 150 kW (1, 0.6), power factor 0.8: demand 144 + 90 = 234 kW, / 0.8 = 292.5 kVA. With a
  20 % reserve, B = 351 kVA: a 400 kVA transformer is satisfied, a 315 kVA one violated. With a
  20 kVA reserve, B = 312.5 kVA and 315 kVA is satisfied.
- **Lists.** At most 100 sources and 100 consumers (`MAX_LIST_ITEMS`); the Lean templates raise
  the recursion depth so that a full list is proved, not refused.
- **Lean.** Method `powerBalance`: consumers are `weighted` terms (power × utilisation ×
  simultaneity), the power factor is accepted only between 0 and 1 and only when consumers are
  active and sources apparent; a forged power factor is rejected.

### Cable sizing chain (R51)

- **Order.** The chain is checked link by link, in the order the governing text sets: first the
  protective device against the design current (I<sub>B</sub> ≤ I<sub>n</sub>), then the cable
  against the device (I<sub>n</sub> ≤ I<sub>z</sub>). Each link is a check of its own on the same
  object (a circuit), so each has its own result, proof and feedback; a link not checked is
  visible as missing on the checks screen, never assumed.
- **Permissible current.** I<sub>z</sub> is the tabulated current of the cable for its method of
  installation, insulation and section, times every correction factor (grouping, temperature,
  soil, ...), as stated in the note or entered by a person from the deployer's imported tables
  (R17: a passage of a standard held in `licensed_text`, or a manual value with its note). The
  tool reads no table itself and holds none: which table line applies is the person's choice,
  validated with the value. Correction factors are not bounded (some exceed 1).
- **Device factor.** When the governing text compares the cable with the device current times a
  factor (for instance for fuses), that factor is the optional `device_factor`, stated or entered
  from the same tables, positive; without it the device current is taken as it is. The tool never
  assumes one.
- **Threshold.** A reserve as a current (I<sub>z</sub> ≥ I<sub>n</sub> + 5 A) or as a ratio taken
  on the device side (I<sub>z</sub> ≥ 1.1 × I<sub>n</sub>); for a contract that only requires the
  chain to hold, the person validates a threshold of 0 A. Each link says that one current covers
  another, so it binds a minimum only (`ge`, `gt`): a maximum would read the reserve as a ceiling,
  and both the database and the engine refuse it.
- **Optional factor not validated.** Only validated values reach the engine. A device factor
  entered but not validated, or rejected, is not sent, and the device current is then taken as
  it is: the result lists the inputs it used, and the person checks there that the factor the
  governing text requires is among them.
- **Worked example** (invented table values). I<sub>B</sub> = 52 A, a 63 A breaker: 63 ≥ 52 is
  satisfied; with a 20 % reserve, 52 × 1.2 = 62.4 A, satisfied; with 25 %, 65 A, violated. A
  tabulated current of 100 A with factors 0.91 and 0.8: I<sub>z</sub> = 72.8 A ≥ 63 A,
  satisfied; 80 A gives 58.24 A, violated; with a device factor of 1.2, 75.6 A > 72.8 A,
  violated.
- **Lean.** Methods `deviceRating` and `permissibleCurrent`: the corrections are plain ratio
  terms multiplied together, the device factor a positive ratio; a certificate computed with a
  factor that is then dropped, or a correction written in amperes, is rejected.

### Voltage drop (R52)

Version 2 of the rule (audit of 1.7, migration `20270121100000`). Version 1 read a free phase
factor and one voltage of unstated nature: a factor of 1 beside the voltage between phases gave
the drop of one phase over the voltage between phases, a percentage 1.73 times too low, with
nothing on the screen to tell. A result of version 1 is marked to revalidate ("the rule was
revised since this result") and a check set up before waits for its reference voltage. The
workflow follows: a deliverable is not submitted on a result of an earlier version of its rule
(`AR005`, run the check again), and a revision that already holds one, submitted before the rule
changed, is blocked at checking and approval until a derogation is recorded on it.

- **Formula.** ΔU = b · I · L · (ρ · cos φ / S + x · sin φ): the design current, the length, the
  section, the resistivity and the reactance per length of the conductor (from the note or the
  deployer's tables, never assumed), and the power factor. The cosine is greater than 0 and at
  most 1. A voltage drop is a maximum: `le` or `lt` only.
- **Phase factor.** b is exactly 1 (three-phase circuit) or 2 (single-phase circuit, out and
  back). Any other number is refused (`out_of_range:phase_factor`): a note that folds the root of
  three into its factor ("b = 1,732") is entered with b = 1 and the voltage between phases.
- **Reference voltage, always one and named by its nature.** Exactly one of
  `phase_to_neutral_voltage` (V, 230 V on a 400 V network) or `line_voltage` (U, between phases)
  is read, against a threshold in volts as against a ratio, because it says which drop the
  requirement speaks of. None is refused (`missing_input:phase_to_neutral_voltage_or_line_voltage`),
  both are refused (`conflicting_inputs`), and the `voltage` input of version 1 is no longer read
  (`unexpected_input:voltage`).

  | b | Voltage read | Drop computed | Against a ratio |
  |---|---|---|---|
  | 1 | phase to neutral, V | I L (…) | over V |
  | 1 | between phases, U | √3 · I L (…) | over U |
  | 2 | phase to neutral, V | 2 I L (…) | over V |
  | 2 | between phases, U (a single-phase circuit between two phases) | 2 I L (…) | over U |

  The engine applies the root of three itself, in the one case that takes it; a person never
  enters it. Limit: the tool cannot tell whether the voltage a note states is the one named; the
  person who validates the value chooses the input, and the screen names both.
- **The sine is never an input.** A stated sine untied to the stated cosine could show a smaller
  drop than the true one, so it is refused (`unexpected_input:sine`) and the sine is always
  derived from the cosine. sin φ = √(1 − cos² φ) is in general irrational. The engine isolates the root and
  squares: with P = b I L ρ cos φ / S and Q = b I L x, ΔU ≤ D (D the threshold, times U against a
  ratio) holds exactly when P ≤ D and Q² (1 − cos² φ) ≤ (D − P)² (both strict for `lt`); when P
  alone exceeds D the drop does too, and the certificate is 1 against 0. The certificate is on
  those squares, so the decision is exact, never rounded. The value shown is ΔU with the sine
  rounded up to 12 digits (the least n / 10¹² whose square reaches 1 − cos² φ); Lean checks both
  the squared certificate and that the sine shown is that rounding, and recomputes the value
  shown from it. The value shown is therefore an upper bound of the drop, exact when the sine is
  (cos φ = 0.8); known limit: a drop within 10⁻¹² of the bound may show a value a hair above a
  bound it satisfies; the decision is the exact one.
- **The root of three is never rounded either.** Between phases with b = 1 the engine decides
  √3 · (P + Q sin φ) ≤ D with A = 3 P², B = 3 Q² (1 − cos² φ) and E = D² − A − B: the drop is
  within the bound exactly when E ≥ 0 and 4 A B ≤ E² (both strict for `lt`), and the certificate
  is that pair, or 1 against 0 when E is negative. The value shown multiplies the drop of one
  phase by the root of three rounded up to 12 digits (1.732050807569, proved the least such
  bound in Lean): an upper bound, as for the sine.
- **Worked example** (invented resistivity and reactance). 100 A over 50 m of 25 mm², ρ = 0.0225
  Ω·mm²/m, x = 0.08 mΩ/m, cos φ = 0.8 (sin φ = 0.6 exactly), three-phase, b = 1. One phase:
  ΔU = 5000 × (0.00072 + 0.000048) = 3.84 V, 1.670 % of 230 V phase to neutral: satisfied against
  1.7 %, violated against 1.6 %. Between phases: √3 × 3.84 = 6.651 V, 1.663 % of 400 V, the same
  two results. (Version 1 would have shown 3.84 V over 400 V, 0.96 %.) With cos φ = 0.85: about
  4.036 V, 1.755 % of 230 V, violated against 1.7 %.
- **Lean.** Methods `voltageDropDerived` (drop of one phase or of a single-phase circuit) and
  `voltageDropLine` (between phases, b = 1: the certificate on 4 A B and E², the value shown with
  the rounded root); a certificate of one method sent under the other is rejected. A sine one unit of the twelfth digit too high or too low,
  or any other sine than the rounding of the stated cosine's, is rejected. Without the value the
  engine showed, nothing is sent to Lean (no proof).

### Breaking capacity and short-circuit current (R53)

- **Stated current.** The breaking capacity of the device against the short-circuit current the
  note states at its point of installation, with a margin as a current or a ratio.
- **Recomputed current.** I<sub>k</sub> = F · U / √(R² + X²): U the stated voltage, R and X the
  stated resistance and reactance of the fault loop up to that point, F the product of the
  factors the governing text sets (voltage factor, load factor), each stated or entered by a
  person, none assumed; which voltage (phase to neutral or between phases) and which loop the
  note uses is the person's to validate with the values. With E the capacity less the threshold
  (or over one plus it), E ≥ I<sub>k</sub> holds exactly when E ≥ 0 and E² (R² + X²) ≥ (F U)²
  (strictly for `gt`): squares, no root, so the decision is exact. A threshold larger than the
  capacity is violated (certificate 0 against 1). The current shown, and the bound shown beside
  the capacity, use I<sub>k</sub> rounded up to 12 digits (in amperes), the recomputed value shown
  on the checks screen: an upper bound of the current, not its exact value; Lean checks the
  squared certificate and that rounding.
- **Discrimination** between devices comes from the manufacturers' tables: the tool never
  computes it and no rule of the catalog is meant for it. The note inventory lists a stated
  discrimination as an item (inventory hint of the dictionary) for a person to settle by review
  (`reviewed`) or as not applicable. Nothing in the database stops a person from binding a
  generic `threshold` check to such an item's value: that compares a number, it does not verify
  discrimination.
- **Worked example** (invented impedances and factor). 230 V, F = 1.05, R = 12 mΩ, X = 16 mΩ:
  Z = 20 mΩ, I<sub>k</sub> = 241.5 / 0.020 = 12 075 A. A 15 kA device is satisfied, a 10 kA one
  violated; with a 25 % margin 15 093.75 A, 15 kA is violated; with R = X = 10 mΩ, I<sub>k</sub>
  ≈ 17 076.6 A, 20 kA satisfied, 17 kA violated.
- **Lean.** The stated current uses the method of R51's first link (`deviceRating`, a current
  covering another); the recomputed one `shortCircuit`, with `leastUpperRoot` for the rounding.
  A current shown one unit of the twelfth digit low, or a factor dropped, is rejected.

### Lighting and emergency lighting (R54)

- **Stated values, never recomputed.** Illuminance and uniformity are computed by the designer's
  software. Their stated values are checked with the generic `threshold` rule against a validated
  requirement: a maintained illuminance in lx (template `illuminance_min`; an emergency one takes
  the fire safety rule below) and a uniformity as a ratio (template
  `illuminance_uniformity_min`, minimum over average). The check proves the comparison of the
  stated value with the bound, nothing of how the value was computed. Worked example (invented,
  `FAB-STD-150`): 520 lx against at least 500 lx is satisfied; a uniformity of 0.55 against at
  least 60 % is violated; a value in lx against a ratio is not verifiable.
- **Emergency lighting units, reconciled.** On the screen "Emergency lighting"
  (`/projects/$projectId/lighting`), a producer or checker of ours enters each room or escape
  route of an electrical power note with the units the note gives it, citing an exact passage
  of the note (`record_lighting_zone`, insert-only table `lighting_zone`, migration
  `20270111101000`). The units are set against the DPGF and schedule pieces in force of an
  electrical power package or common to all, and against the drawings of an electrical power
  package only when a person switches that source on for the view and R21 has read tags there:
  the same reconciliation as the smoke zones of R27 (`reconcileZones`), with the same limits
  (only the units entered are looked for; an extra unit only under a tag prefix the entered
  units use; R21 not measured on real drawings, said on the screen).
- **Safety installation.** Emergency lighting is treated as fire safety: the feature
  `lighting_reconciliation` is marked fire safety, only possible gaps are listed (a unit found is
  counted, never listed), and each listed gap or list takes a report (`send_item_feedback`,
  kind `lighting_reconciliation_item`, checked against the zone of the note that lists the tag;
  an extra only on a document of an electrical power package or common to all, a whole list only
  on a project with an electrical power package). The screen carries the fire safety line beside
  the electrical statement. A design office reads and enters nothing of it.
- **Emergency illuminance, fire safety** (maintainer's decision, 2026-12-07). A stated emergency
  lighting illuminance (template `emergency_illuminance_min`) is checked with its own rule,
  `emergency_illuminance`: the engine runs `threshold`, the subject is fire safety, so until a
  fire safety validator validates it a result finding no gap is never shown
  (`not_shown_fire_safety`), only possible gaps (migrations `20270111101300`,
  `20270111101400`). It binds an illuminance, minimum or maximum (a maximum shows only possible gaps
  too), read from the requirement's kind or its unit (`lx`, `lux`, spaces ignored). The database decides which requirement is an emergency one from its
  validated text and cited passage: an illuminance naming safety, emergency, evacuation, escape
  or anti-panic lighting (`sécurité`, `secours`, `BAES`, `BAEH`, `balisage`, `évacuation`,
  `anti-panique`, `emergency`, `escape`, `egress`, `evacuation`, `safety`, `exit`), or any
  illuminance a person checks with the rule. There `threshold` becomes the emergency
  illuminance rule when the check is set up (from the checks screen or a datasheet row alike; so
  does `smoke_threshold`, which a fire safety datasheet sends, outside a smoke control package),
  and a `threshold` result is recorded under it, so a requirement revised into an emergency one,
  by a person or a change order, shows only possible gaps at its next run; a rule that is not a
  fire safety one is refused (`AR041`). A result computed before the revision stays marked to
  revalidate. On the datasheet screen, a row paired with an emergency requirement, and any
  datasheet naming emergency lighting (BAES, emergency luminaire, exit sign), hide a value found
  within its bound, as R28 does for dampers. Limits: the reading by terms errs towards fire
  safety (an office illuminance whose text mentions safety shows possible gaps only); an
  emergency illuminance whose text and passage name none of the terms, such as a requirement
  read from a clause with no passage, is checked as an ordinary one unless a person chooses the
  rule, so M-CFO draws `threshold` at zero misses (`evals/CFO.md`); the Excel export
  marks a result to revalidate in its state column, with the reason and the result computed
  before in a column of its own (any rule; audit of 1.7).
- **Statement.** The checks screen of a project with an electrical power package and the
  emergency lighting screen say that the tool replaces neither the initial verification of the
  installation by an inspection body nor any certificate the installation needs before it is
  energised, with the full statement one action away.

### Electrical datasheets (R55)

The datasheet comparison of R22 (`src/lib/datasheet/compare.ts`) reads the electrical units of
R49 on a datasheet of any package: a breaking capacity in kA against a minimum, a current in A
against a maximum in mA, an apparent power in kVA, a voltage, an illuminance. The flag (`gap`,
`within`, `to_compare`) is computed by the server, never the model, across the multiples of one
dimension, and the database computes it again before it stores a row (migration
`20270111101100`, `datasheet_unit` and the citation trigger).

- **Units as written.** An electrical unit is read from a datasheet only in its own case (`A`,
  `kA`, `mA`, `V`, `kV`, `VA`, `kVA`, `lx`, `lux`): "3 a 4 semaines" is never 3 amperes, `ka` or
  `KA` is not read, and `A` is never read before a number ("2 A 3 JOURS", the French range word
  in capitals, unaccented). A unit written with a mega prefix (`500 MVA`, `2 MW`, `30 MA`, `5 Mm`) is
  never read, neither as milli nor without its prefix: the value is left to a person. The HVAC
  units are still read in any case, as before.
- **Prompt.** `datasheet-2` names the electrical power works and asks for the unit in its own
  case: a new version of the feature, not validated (the results of `datasheet-1` keep theirs).
- **Bench.** `evals/DATASHEET.md`: a main switchboard (French) and an emergency luminaire
  (English), 6 planted gaps and 3 values within their bound, thresholds written before the bench
  ran on them; simulated reader 26/27, R55's 6/6; no live model run (no budget).
- **Fire safety.** An emergency luminaire's datasheet of the electrical power package shows its
  values within their bound: the fire safety exception of R28 covers smoke control and dampers.
  Whether emergency lighting should show possible gaps only is the open point of R54, the
  maintainer's decision.

### Calculation models after the 1.7 audit (R109, R113, R114, 2026-12-09)

Not validated by any practitioner (R5a). No figure of NF C 15-100 or of any standard is in the
repository: k and the minimum sections are values a person reads in the table the deployment
imported (R17) and enters with their source; the tests use invented values.

- **Voltage drop cumulated from the origin (`cumulated_voltage_drop`, R109).** Inputs
  `section.N`, the validated drop of each section from the origin (feeder, sub-feeder, final
  circuit), all in volts or all as a share of the voltage, never mixed. A = their sum, B = the
  bound; maximum. A bound in percent over drops in volts is refused (no reference voltage). Each
  section's own drop stays checked by R52; this rule only adds them, exactly, so Lean needs no
  bracket.
- **Thermal withstand (`conductor_thermal_withstand`, R113).** A = (k S)², B = I² t (t read in any
  duration unit, × 3600 since durations are stored in hours), or the let-through energy of the
  device in A²s or kA²s, plus the margin (an energy, or a ratio of B); minimum. Either the energy,
  or the current and the time: both, or a part, is refused (`unexpected_input`,
  `missing_input`). k is read in A·s^0.5/mm² (or per m²). The same rule checks a phase or a
  protective conductor, each with its own k.
- **Section of the neutral or the protective conductor (`conductor_section_vs_table`, R114).**
  A = the section, B = the minimum of the table row a person chose and validated, plus the
  reserve (a section or a ratio); minimum. The tool chooses no row.

## Tests

- `engine/tests/electrical.rs`: worked examples satisfied and violated, reserves as a quantity
  and in percent, currents in kA and mA, one dimension per side, every refusal; for the voltage
  drop, the decision by squaring equal to the exact rational one on angles with a rational sine,
  for every threshold from 0.50 % to 2.50 % and both comparators, the rounded-up sine the least
  twelve-digit upper bound, a stated sine refused, the root of three taken between phases with
  b = 1 only and its decision equal to a twelve-digit bracket's, a phase factor other than 1 or 2,
  no voltage, both voltages and the `voltage` of version 1 refused; a maximum refused on every rule that says one
  current covers another; a mega prefix refused.
- `tests/unit/lean.test.ts`: the same examples proved and refuted, a forged power factor or
  device factor and a correction in amperes rejected, a sine untied to the cosine rejected, a
  power balance of 100 consumers (the most a list holds) proved.
- `tests/db/electrical-rules.test.ts`: checks run on an electrical package (formal proof,
  indicative, not validated), not verifiable without the power factor, each rule refused on a
  requirement of another quantity, an unknown input refused.
- `tests/e2e/electrical-checks.spec.ts`: the electrical group on the checks screen, a power
  balance and the first link of the cable chain run from the screen, en and fr.
- R54: `tests/unit/lighting-reconcile.test.ts` (each planted missing and extra unit, counts, the
  drawings off until switched on, no pattern), `tests/db/emergency-lighting.test.ts` (the same
  through the database, every guard, insert-only, what each account reads and enters, a report
  on a gap), the stated illuminance and uniformity in `tests/db/electrical-rules.test.ts`, and
  `tests/e2e/lighting.spec.ts` (the statement on both screens, a room entered, its gaps listed
  and reported, the drawings switched on, en and fr). Fixture `note-eclairage-cfo.docx`.
- R55: `tests/unit/datasheet-compare.test.ts` (units as written, the French word "a", mega
  prefixes, flags across multiples), `tests/unit/datasheet-bench.test.ts` (the corpus and two
  gate mutants: a folded unit, a value read in MVA), `tests/db/datasheet.test.ts` (the two
  datasheets compared through the database under `datasheet-2`, and forged rows refused: a
  folded unit, the French word "a", a mega prefix folded, kept or dropped, a flag across
  multiples), `tests/e2e/datasheets.spec.ts` (a switchboard compared on its screen: 15 kA flagged,
  400 kVA within, neither the delivery time nor the MVA line read, en and fr). Fixtures
  `datasheet-cctp-cfo.docx`, `datasheet-tgbt-01.docx`,
  `datasheet-baes-01-en.docx`.
