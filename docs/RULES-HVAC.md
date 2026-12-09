# Rules of the engine for HVAC and smoke control (R20, R23 to R25, R27, R29)

What the rule engine (`engine/`) and the Lean checker (`lean/Check/Rules.lean`) compute for the
generic rule kinds of R20 and the HVAC and smoke control package of 0.9, chosen by the maintainer
on 2026-12-04: every rule he listed but acoustics, then acoustics (R26) with the certified bounds of
R25b, approved on 2026-12-07 (section "Acoustics" below).

**Status: usable as checks (0.9).** A check can be set up, filled and run with every rule
below on the checks screen; a person validates the requirement (a quantity, or a required class
with its scales) and every input value first. Inputs are entered by hand or from a cited passage:
the calculation-note inventory of R19 does not propose them yet. Until a practitioner of the
trade reviews them (continuous improvement, ROADMAP.md), every rule ships `not_validated`, and a
smoke control rule shows only possible gaps.

## In the application

- **Rules a check uses.** The rules of the table below under their engine names, and five smoke
  control rules of their own: `smoke_threshold`, `smoke_ratio_min`, `smoke_ratio_max`,
  `smoke_opening_velocity` (runs `duct_air_velocity_max`, flow over free area) and
  `smoke_class_match`. They run the generic engine rule but are fire safety subjects of the
  validation catalog (R5a): a result that finds no gap is "not shown" and a gap is a "possible
  gap" until a validator granted fire safety validates that rule; validating the generic rule for
  ventilation never validates it for smoke control.
- **Which checks are fire safety** (audit of 1.7, migration `20270123100100`). Fire safety is a
  matter of the requirement, no longer of the single trade of its work package. A requirement is
  a fire safety one by its work package (trade `smoke_control`, `sprinkler` or `low_current`), by
  a person's mark, or, when no person decided, by the terms of its validated text and passage:
  everything a datasheet of R28 is read by (a fire or smoke damper, emergency lighting, fire
  detection and alarm, sprinkler equipment) and the words of fire and smoke themselves, in French
  and English (`public.names_fire_safety`). The terms are read on the validated version in
  force and on the version a result was computed on: either makes it one. The reading leans
  towards finding one: a false positive only hides a result that finds no gap. Heat names fire
  beside a detector only, so that a heat pump or a heat recovery is left alone. A person marks a
  requirement either way from the checks screen (`set_requirement_fire_safety`, insert-only,
  audited): saying it is one is open to the producer, the change manager, the checker and the
  approver. Lifting it (saying it is not one, or taking back a person's "yes") may show results
  that find no gap: it takes a reason, the change manager's, checker's or approver's role, and
  an account that neither set up nor ran a check of the requirement, the separation a
  derogation asks for. The mark of a fire safety work package is never lifted. A check is a
  fire safety one when its requirement is, or when its deliverable belongs to such a package.
- **No rule is refused.** Every rule of the engine has a fire safety alias (`fire_safety_` and
  the engine rule; the six of 1.5 keep their names), a validation subject of its own at the
  version of the engine rule it runs. A check of a fire safety requirement is set up under it,
  whatever rule the person picks, and each result is recorded under it. In a smoke control
  package, or on a requirement a smoke control rule already checks, the five generic rules that
  smoke control has run as their smoke control rule and every other one as its alias: the fan
  pressure rule there, the voltage drop of a control line in a low-current package. Validating
  the generic rule never validates its alias. The rule is read again at each result: asked for
  by its alias on a smoke control check, a rule that smoke control has still runs as the smoke
  control rule, and a check whose requirement is no longer a fire safety one records its next
  result under the general rule (the result recorded before stays as it was).
- **Results recorded before.** A result recorded under a rule that is not a fire safety one, on
  a requirement that is one now (marked, moved or reworded since, or recorded before the
  migration),
  is displayed as a fire safety result nobody validated on every reading (checks, dashboard,
  workflow, sampled audit, note inventory, export) and is marked to revalidate; a revision is not
  submitted on it. Run again, the check records under the fire safety rule. Two refusals remain:
  in a project with a smoke control package, a deliverable without a package takes no rule that
  is not a fire safety one (`AR040`), and a requirement already checked by another rule takes no
  smoke control rule nor the emergency illuminance one.
- **A result is read as displayed** (migration `20270123100200`). The stored state, values,
  snapshot, certificate, proof and assurance level of a result, and the frozen content of a
  revision, are granted to no account: `shown_result` and `revision_checks` serve them within
  the caller's scope, masked where the screen masks them, and no assurance level stands beside
  a result that is not shown. The digest of a revision covers its content without the states
  and assurance levels (`content_digest`): a member could otherwise rebuild the content with
  each candidate and compare. A revision submitted before keeps the digest it was signed with.
- **At approval** (migration `20270123100300`, maintainer, 2026-12-08). A fire safety check on
  which the tool states nothing blocked the approval until a reasoned derogation, check by
  check, on a result the screen does not show. The approver or the regulatory officer, who
  neither produced nor checked the revision, now signs once the list of these checks
  (`acknowledge_fire_safety`, insert-only, audited); the signature covers the list read, and a
  list that changed since is refused. It says that the tool states nothing on them, and nothing
  else. A possible gap, a result to run again and a result of a revised rule still take a
  reasoned derogation each.
- **Lists.** Items `prefix.N` or `prefix.N.field`, N from 1 to 100. A proposed item blocks the run
  until it is decided; a rejected item is left out of the run (a gap it leaves is refused by the
  engine, a last item simply drops). The screen shows rejected items with their status. An item
  validated or rejected after a run (a list item, an optional input, a label) marks that result
  "to revalidate" with the item named; a proposal alone does not.
- **Classes.** A required class is one requirement version holding the required label and the
  scale of each component (at most 6 components, the engine's limit), written by the person who
  validates it; only that decision writes it.
  The stated class is a list of labels, items 1 to n with no gap, else not verifiable.
- **Temperatures.** An input in `°C` or `degC` may be negative; no other value may.
- **Known limits.** The one-line fire safety statement is on the checks screen and in the export,
  not yet on the dashboard and audit screens (their results keep the R5a masking and label). A
  result does not say that a rejected last list item was left out. Pipe velocity version 2 stays
  enabled in the catalog next to version 3, because catalog rows cannot be updated.

## What every rule does

Each rule compares a value **A** with a bound **B**, both exact rationals computed from the inputs
as written (converted to SI) and from the threshold of a requirement a person validated. The
engine returns A (`value`), B (`effective_bound`), the threshold as written (`bound`) and the
certificate `lhs = a*d`, `rhs = c*b` for A = a/b and B = c/d reduced. Lean recomputes A and B
from the same inputs, written by the server into a generated module of digits and constructor
names only, and proves or refutes the comparison (`templates/Holds.lean`, `Refutes.lean`).

- **No value of any trade is written in the code.** Thresholds, margins, densities, heat
  capacities, rates per area and class scales all come from the request: the contract, the
  deployer's imported standards (R17) or the note itself, validated by a person.
- **No tolerance** on these rules: their margin is their threshold. A non-zero tolerance is
  `not_verifiable` (`tolerance_not_supported`) rather than combined in a way nobody validated.
- **A ratio threshold** (`%`, or `1` for a plain number) is relative where the rule says so;
  otherwise the threshold has the dimension of A.
- **Temperatures** may be written in `°C` (or `degC`), negative with a hyphen-minus or U+2212, or
  in `K`; they are converted to kelvin (t + 273.15) and refused below absolute zero. No other
  value may be negative. A **tolerance** in `°C` is a difference: 2 °C is 2 K, never 275.15 K,
  and it takes no sign (engine and Lean alike; this also holds for the `threshold` rule).
- **A relative margin on zero** is refused (`non_positive_input`): an overpressure of 10 % over
  a zero extract says nothing.
- **Lean checks the display too**: the reduced A and B the engine shows must be the ones Lean
  computes, not only their cross products.
- **Lists** are numbered from 1 without gaps, at most 100 items each (`too_many_items`).
- Anything wrong with the inputs (missing, unknown unit, wrong dimension, zero divisor) gives
  `not_verifiable` with its reason, never a result.

## The rules

| Rule | Kind (R20) | Inputs | A | B | Comparators |
|---|---|---|---|---|---|
| `ratio_min`, `ratio_max` | ratio | `numerator`, `denominator` (> 0) | numerator / denominator | threshold, of the quotient's dimension | min: `ge` `gt`; max: `le` `lt` |
| `sum_balance` | balance | `part.N`, `total` | \|Σ parts − total\| | threshold, or threshold × total if a ratio | `le` `lt` |
| `supply_extract_overpressure` | balance | `supply.N`, `extract.N` (flows) | Σ supply | Σ extract + threshold, or × (1 + threshold) | any |
| `supply_extract_underpressure` | balance | `supply.N`, `extract.N` | Σ extract | Σ supply + threshold, or × (1 + threshold) | any |
| `installed_power_vs_load` | balance | `installed.N`, `load.N` (powers) | Σ installed | Σ load + threshold, or × (1 + threshold) | any |
| `fan_pressure_vs_network` | balance | `fan_available`, `section.N.loss_per_m`, `section.N.length`, `fitting.N.zeta`, `fitting.N.velocity`, `density` (with fittings only), `component.N` | fan available pressure | Σ (loss per metre × length) + Σ (ζ × ρ v² / 2) + Σ components, + threshold or × (1 + threshold) | any |
| `stated_duct_velocity` | recomputed result | `flow`, `area` (> 0), `stated` | \|stated − flow / area\| | threshold, or threshold × recomputed | `le` `lt` |
| `coil_power_consistency` | recomputed result | `flow`, `density`, `heat_capacity`, `temperature_in`, `temperature_out`, `stated` | \|stated − ρ c<sub>p</sub> Q \|Δt\|\| | threshold, or threshold × recomputed | `le` `lt` |
| `water_flow_consistency` | recomputed result | `power`, `density`, `heat_capacity`, `temperature_supply`, `temperature_return`, `stated` | \|stated − P / (ρ c<sub>p</sub> \|Δt\|)\| | threshold, or threshold × recomputed | `le` `lt` |
| `heat_recovery_efficiency` | ratio | `temperature_outdoor`, `temperature_extract`, `temperature_supply` (between the other two, else `temperature_outside_range`) | \|t<sub>supply</sub> − t<sub>outdoor</sub>\| / \|t<sub>extract</sub> − t<sub>outdoor</sub>\| | threshold (ratio) | any |
| `classification_match` | class | `stated_class`; requirement `required_class`, `scales`, `scales_validated` | components whose stated rank reaches the required rank | number of components | `ge` |
| `pipe_water_velocity_max` (version 3) | velocity | `flow`, `diameter` | 4Q / (π d²), π bracketed | threshold ± tolerance | any: a maximum is decided on the upper velocity, a minimum on the lower one |

The relative margin of the balance rules is taken on the other side: an overpressure of 10 % means
Σ supply ≥ 1.1 × Σ extract. A specification that states it on the supply side
((Σ supply − Σ extract) / Σ supply) must be converted by the person who validates the requirement.

### How the roadmap's checks map to these rules

- **R24**: flow per occupant or per area, air changes: `ratio_min` (`m3/h/pers`, `l/s/m2`,
  `vol/h`). Network balance: `sum_balance`. Velocities: `duct_air_velocity_max` (minimum and
  maximum, step 31). Recomputed velocity: `stated_duct_velocity`. Balancing report: `sum_balance`
  with one part (measured) against its total (design). Supply and extract per zone: the two
  pressure rules. Coil and exchanger power: `coil_power_consistency`. Heat recovery:
  `heat_recovery_efficiency`.
- **R25**: `fan_pressure_vs_network`. Its linear loss per metre is the one the note states; since
  2026-12-07 that stated loss is itself checked against Colebrook by `friction_loss_consistency`
  (R25a, section "Friction loss" below). The recomputed loss is an interval, not one rational, so
  it is not fed into the fan rule: the two checks together cover the stated value.
- **R27**: extraction flow against the requirement: `threshold`, or `ratio_min` per area or volume
  of the zone. Make-up air against extraction: `ratio_min` and `ratio_max` (flow / flow, `%`).
  Velocity at openings: `duct_air_velocity_max` (flow over the free area). Pressure differential:
  `threshold`. Classes of smoke fans and dampers: `classification_match`. The reconciliation of
  zones, fans and devices is counted by the application, not by the engine.
- **R29**: losses and gains against installed power per room: `installed_power_vs_load`. Water
  flow: `water_flow_consistency`. Pipe velocity: `pipe_water_velocity_max`, minimum and maximum.
- **R29a** (2026-12-07): the steady-state loss of a room recomputed, `heat_loss_consistency`
  (section "Heat losses" below), then against the emitter with `installed_power_vs_load`. A
  dynamic cooling load is not recomputed: its components against its stated total with
  `sum_balance`, and its method marked "not checked by the engine" on the note (R19).

### Classes

A class is a list of components, each on its own scale ordered from lowest to highest by a person
(for example a temperature scale and a duration scale for a smoke fan). The stated class satisfies
the required one when every component's rank reaches the required rank. A label absent from its
scale, a scale that repeats a label (folded: no white space, lower case), a component count that
differs, or a scale not validated by a person (`scales_validated` false) is `not_verifiable`.

Lean proves the comparison of the ranks. The lookup of a label on its scale is computed twice,
independently, by the engine (Rust) and by the server (TypeScript) before Lean runs; it is not
itself proved by Lean. The tool compares a stated class with a required one: it never verifies a
test report or a certificate (ROADMAP.md, "Fire safety: what the tool must never claim").

## Acoustics (R26 with R25b, 2026-12-07)

Three rules, all `not_validated`, in the HVAC group of the checks screen:

| Rule | Inputs | Compared | Comparators |
|---|---|---|---|
| `sound_level_sum` | `band.N.level` (dB), `band.N.weighting` (dB, optional, may be negative) | 10 log10 Σ 10^((L + C) / 10) against the bound | any |
| `sound_room_level` | the bands, `directivity` Q (> 0), `distance` r (> 0), `room_constant` R (> 0) | the same level plus 10 log10(Q / (4 π r²) + 4 / R) | any |
| `sound_attenuation_chain` | `source_level` (dB), `attenuation.N` (dB) | source − Σ attenuations against the bound | any |

The bound is a level in dB(A) or dB with two decimals at most; a relative threshold is refused.
dB and dB(A) are two units the engine never converts into each other: no other rule compares a
value in one with a bound in the other (`dimension_mismatch`). In these three rules the levels,
weightings and attenuations may be written in either, and the result is in the bound's unit: the
person who validates the inputs decides that the weighting corrections are an A weighting.
A level, a weighting correction or a bound with more than two decimals is refused
(`too_many_decimals`), so that each power of ten has an exponent with a denominator of at most
1000. The attenuations together may not exceed the source level (`out_of_range:attenuation`). No
attenuation, weighting correction or room constant is written in the code: each comes from the
note or the imported text through a person.

**How a level is decided (R25b).** 10^(L/10) is not a rational. For each band the engine finds
rationals lo and hi with lo^q <= 10^p <= hi^q (exponent p / q), with 12 significant digits, then
16, 20 and 24 while undecided; Lean checks each bracket by raising it to the integer power q.
Against a maximum, the sum of the upper ends times the room factor at π's lower bracket
(333/106) at most the lower end of 10^(M/10) proves that the requirement holds, and the sum of
the lower ends (π at 355/113) above the upper end of 10^(M/10) that it fails; against a minimum,
the reverse. Otherwise the result is `not_verifiable` with the reason `too_close_to_decide`,
shown as "too close to decide: review by a person". An exact tie of an irrational level with its
bound (one band of 53 dB against at most 53) is always too close.

**The level shown** is d, the level rounded up to a hundredth of a decibel: Lean checks that the
sum is at most 10^(d/10) and above 10^((d − 0.01)/10) on brackets too, or that d = L + C exactly
for one band in no room. With a bound of two decimals, d is then on the same side of the bound as
the level, except against a strict maximum where d may equal the bound. A total level below 0 dB is not
shown and not decided (`level_below_zero`), since its brackets would need negative exponents;
no building requirement sits there.

**What is not computed.** The level the note states is compared with the recomputed one only by
entering it as the bound of a check; a stated-against-recomputed rule for levels (two brackets)
is not built. Insertion losses and regenerated noise of each element are inputs, never derived.

## Friction loss (R25a with R25b, 2026-12-07)

`friction_loss_consistency` (recomputed result, maximum only): fixed inputs `velocity` v (> 0),
`diameter` D (> 0), `roughness` eps (>= 0), `viscosity` nu (kinematic, `m2/s` or `mm2/s`, > 0),
`density` rho (> 0), `stated` S (the loss per metre the note states, `Pa/m`) and `laminar_limit`
(the Reynolds number below which the governing text calls the flow laminar, > 0, never written in
the code). Re = v D / nu.

- **Laminar** (Re below the limit): f = 64 / Re, J = 32 nu rho v / D^2, a rational; A = |S - J|
  (or |S - J| / J against a relative threshold), B = the threshold.
- **Otherwise, Colebrook**: with x = 1 / sqrt(f), g(x) = x + 2 log10(a + b x), a = eps / (3.7 D),
  b = 2.51 / Re. g increases, so its root lies between witnesses x_lo < x_hi with g(x_lo) < 0 <
  g(x_hi); with x / 2 = p / q, g(x) < 0 exactly when (a + b x)^q 10^p < 1, integers that Lean
  computes. The engine places the witnesses at steps of 1/500, then 1/5000 (Lean refuses a
  denominator above 5000, so no power exceeds 10 000). J = rho v^2 / (2 D x^2) lies between the
  losses at x_hi and x_lo, shown as the interval of the result. A is the largest deviation over the
  interval when the result holds (the deviation is convex in J, or in 1 / J when relative, so the
  largest is at an end), the smallest (zero when S is inside) when it fails; B is the threshold.
  When neither decides at 1/5000 the result is `too_close_to_decide`.

`out_of_range:roughness` when eps >= 3.7 D (no root). In the worked example, water at 1.5 m/s in a
100 mm pipe (eps 0.045 mm, nu 1 mm2/s, rho 998 kg/m3) gives Re = 150 000 and J between 214.667 and
214.786 Pa/m: 215 Pa/m stated is within 2 %, 230 is not, 219.07 (1.9999 %) is too close.

## Heat losses (R29a, 2026-12-07)

`heat_loss_consistency` (recomputed result, maximum only): fixed inputs `temperature_inside`,
`temperature_outside` (base temperatures, from the note or the imported text), `stated` (the
room's loss, W), and optionally `air_flow` with `air_heat_capacity` (together, or
`unexpected_input:air_heat_capacity`); lists `wall.N.transmittance` (U, `W/(m2.K)`) with
`wall.N.area`, and `bridge.N.transmittance` (psi, `W/(m.K)`) with `bridge.N.length`, at least one
wall. Recomputed loss = (Σ U A + Σ psi L + Q c) × |t_inside − t_outside|; A = |stated − recomputed|,
B = the threshold, or the threshold × recomputed. A zero recomputed loss is `zero_heat_loss`. All
rational: Lean checks the dimensions of every term (U with an area, psi with a length), the air
term and the certificate. The volumetric heat capacity of air is written as the note gives it
(`J/(m3.K)`, `kJ/(m3.K)` or `Wh/(m3.K)`); no conventional value is in the code.

**Version 2 (R106, 2026-12-09)**: a wall or a bridge may give the temperature on its far side,
`wall.N.temperature_beyond` or `bridge.N.temperature_beyond` (an unheated room, the ground, a
neighbour), read in the note through a person; the others and the air term face
`temperature_outside`. Recomputed loss = |Σ G_i (t_inside − t_i) + Q c (t_inside − t_outside)|,
G_i the conductance of the wall or bridge (U A or psi L) and t_i its far side: a neighbour warmer
than the room reduces the loss. Version 1 took one Δt for every wall, which reported as a gap a
note that took a wall onto an unheated space at its own temperature. Without any far-side
temperature, the result of version 1. Lean receives such a wall as a `linearAt` term and adds the
terms whose far side is not warmer than the room, then subtracts the others, each a difference of
natural numbers. A heat-up allowance is not recomputed: the stated loss compared is the one
before it. When the signed sum and the inside-outside difference do not have the same sign (the
neighbours give the room more heat than it loses), the room has no loss to recompute: the engine
refuses the check (`net_heat_gain`) and Lean finds it ill-formed, rather than compare the stated
value with the absolute value of a gain. A far-side temperature below absolute zero is refused.

## Calculation models after the 1.7 audit (R107, R108, R112, 2026-12-09)

Not validated by any practitioner (R5a): each result carries the label "not validated,
indicative result". Every example below is fabricated, every curve invented.

- **Specific fan power (R107).** `ratio_max` (or `ratio_min`) over an electric power and an air
  flow: the engine's closed table of quotients names power / volume flow a specific fan power,
  W/(m³/s), read also in kW/(m³/s), W/(m³/h) (3600 W/(m³/s)) and W/(l/s) (1000 W/(m³/s)), and
  `W.s/m3`. A requirement of the quantity kind `specific_fan_power` binds it. The note reader
  takes "0,45 W/(m³/h)" as a specific power, never as a power. Example: 1.5 kW over 2000 m³/h is
  2700 W/(m³/s), under 3000 and over 2.5 kW/(m³/s).
- **Coil power by enthalpy (`coil_enthalpy_consistency`, R108).** A = |stated − ρ q |h_in −
  h_out||, B = the threshold (a power, or a ratio of the recomputed power), maximum. The
  enthalpies are read in kJ/kg or J/kg (a dimension of its own, `specific_enthalpy`) from the note
  or its psychrometric table, validated by a person: the tool computes no enthalpy from a
  temperature and a humidity. Example: 3600 m³/h × 1.2 kg/m³ × (50 − 30) kJ/kg = 24 kW. An
  enthalpy is entered as a number of zero or more: outdoor air below about 0 °C, whose enthalpy is
  negative on the usual reference, cannot be entered, so a heating coil on fresh air in winter is
  not checked by this rule (a limit, not a refusal stated by the engine). A specific heat written
  next to it ("kJ/kg°C", "kJ/kg K") is not read as an enthalpy.
- **NR curve band by band (`nr_band_limit`, R112).** Inputs `band.N.level` and `band.N.limit`,
  each in unweighted dB (a level in dB(A) is refused: `dimension_mismatch`), the limit being the
  value of the curve the deployment imported (R17) for that band, validated by a person with its
  source. A = the largest excess of a level over its limit (zero when every band is within), B =
  the threshold in dB; `le` only (a strict comparison would fail a room within every band with a
  margin of zero). A band without its limit makes the check not verifiable. Lean recomputes the
  largest excess from the pairs.

## Units added for R23

| Dimension | Units as written | SI |
|---|---|---|
| number of occupants | `pers` | `pers` |
| volume | `m3`, `l` | `m3` |
| ratio | `%`, `1`, `-` | `1` |
| flow per occupant | `m3/h/pers`, `m3/(h.pers)`, `l/s/pers`, `m3/s/pers` | `m3/s/pers` |
| flow per area | `m3/h/m2`, `m3/(h.m2)`, `l/s/m2`, `m3/s/m2` | `m3/s/m2` |
| air change rate | `vol/h`, `1/h`, `1/s` | `1/s` |
| power per area | `W/m2` | `W/m2` |
| density | `kg/m3` | `kg/m3` |
| specific heat | `J/(kg.K)`, `J/kg/K`, `kJ/(kg.K)`, `kJ/kg/K` | `J/(kg.K)` |
| temperature | `K`, `°C`, `degC` | `K` |
| pressure loss per length | `Pa/m` | `Pa/m` |

A quotient is accepted only from a closed table: flow / occupants, flow / area, flow / volume,
power / area, pressure / length, or two quantities of one dimension (a ratio; not temperatures or
sound levels).

## Review

An adversarial review of the Lean checker (`expert`, 2026-12-04) found two false formal proofs,
both fixed with a test each: a tolerance in °C read as a temperature (200 °C proved at most
20 °C), and a heat recovery supply temperature outside outdoor and extract (−20 % shown as 20 %).
It also led to refusing a relative margin on zero, Lean checking the displayed A and B, and an
allow-list of term kinds with a scan of the generated module. Known limit: values are displayed
in SI with three decimals, so a small flow in l/h can show as 0.000 m3/s; the exact fraction is
stored beside it.

## Tests

- `engine/tests/kinds.rs`: one conversion per unit, a worked example satisfied and one violated
  per rule with the expected A and B worked out by hand, every refusal, and properties against an
  independent computation (seeded).
- `engine/tests/heat_loss.rs` and `tests/unit/lean-heat-loss.test.ts` (R29a): a room consistent
  and one not, with and without air, proved and refuted, a forged term and a half air term
  rejected.
- `engine/tests/friction.rs` and `tests/unit/lean-friction.test.ts` (R25a): the witnesses checked
  independently with integers, the worked examples proved and refuted, witnesses that do not
  bracket the root, a denominator past 5000 and a laminar claim on a turbulent flow rejected, the
  too-close case, and differential tests against floating point and against Lean.
- `engine/tests/acoustics.rs` and `tests/unit/lean-acoustics.test.ts` (R26): every bracket checked
  independently by integer powers, the worked examples above proved and refuted, an altered
  bracket, certificate or level shown rejected, the exact tie left to a person, and differential
  tests against floating point (engine) and against Lean (seeded).
- `tests/unit/lean-hvac.test.ts`: the same examples proved and refuted by Lean, a certificate
  altered by one unit rejected, swapped sides and forged ranks rejected, and a differential test
  of the engine against Lean on seeded random inputs with the boundary (A = B) decided both ways.
