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

An apparent power is never compared with an active power, nor added to one: the engine and Lean
keep them as two dimensions. The calculation-note reader takes the electrical units in capitals
only (`A`, `V`, `VA`), so the French word "a" is never read as amperes.

## The rules

| Rule | Kind (R20) | Inputs | A | B | Comparators |
|---|---|---|---|---|---|
| `power_balance` (R50) | balance | `source.N` (powers), `consumer.N.power`, `consumer.N.utilisation`, `consumer.N.simultaneity` (ratios), `power_factor` (ratio, only when needed) | Σ sources | Σ (P × K<sub>u</sub> × K<sub>s</sub>), divided by cos φ when needed, + threshold or × (1 + threshold) | any |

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
- **Lean.** Method `powerBalance`: consumers are `weighted` terms (power × utilisation ×
  simultaneity), the power factor is accepted only between 0 and 1 and only when consumers are
  active and sources apparent; a forged power factor is rejected.

## Tests

- `engine/tests/electrical.rs`: worked examples satisfied and violated, reserve in kVA and in
  percent, one dimension per side, every refusal.
- `tests/unit/lean.test.ts`: the same examples proved and refuted, a forged power factor rejected.
- `tests/db/electrical-rules.test.ts`: a check run on an electrical package (formal proof,
  indicative, not validated), not verifiable without the power factor, the rule refused on a
  requirement of another quantity, an unknown input refused.
