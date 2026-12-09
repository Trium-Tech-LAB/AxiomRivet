/-!
Hand-written statements of the rules the engine certifies (engine/src/lib.rs). No text of this
file comes from a model or a document. Quantities are natural numbers: a value as written is
`num / 10 ^ scale` in its unit, and each unit has an exact factor to the SI unit of its dimension.
The checker writes one `Problem` per check into a generated module `CheckData` (digits and the
constructor names below only); the templates in `templates/` state what Lean must prove. At each
check the checker copies this file and the template, verified against digests pinned in its code,
into a fresh directory and compiles them there: no build output of this project is ever used.
-/
namespace Check

inductive Dim where
  | length | area | volumeFlow | velocity | pressure | power | soundLevel
  | count | volume | ratio | flowPerPerson | flowPerArea | airChangeRate | powerPerArea
  | density | specificHeat | temperature | pressurePerLength | rank
  | current | voltage | apparentPower | illuminance | resistivity | reactancePerLength
  | resistance | decibel | kinematicViscosity
  | thermalTransmittance | linearTransmittance | volumetricHeatCapacity | conductance
  | number | duration | charge | kFactor | powerPerLength
  -- R107, R108, R113: a specific fan power, a specific enthalpy, the factor k of a conductor
  -- and a let-through energy.
  | specificFanPower | specificEnthalpy | adiabaticFactor | letThroughEnergy
  deriving DecidableEq, Repr

/-- The dimension of a quotient a / b: the derived quantities of the HVAC dictionary, or a
dimensionless ratio of two quantities of one dimension. As `Dimension::quotient` in the engine. -/
def Dim.quot : Dim → Dim → Option Dim
  | .volumeFlow, .count => some .flowPerPerson
  | .volumeFlow, .area => some .flowPerArea
  | .volumeFlow, .volume => some .airChangeRate
  | .power, .area => some .powerPerArea
  | .pressure, .length => some .pressurePerLength
  | .power, .volumeFlow => some .specificFanPower
  | a, b => if a == b && a != .temperature && a != .soundLevel && a != .decibel && a != .rank
      then some .ratio
    else none

/-- Units. `degC` is a temperature in degrees Celsius, `degCNeg` one below zero written without
its sign; both are converted to kelvin by `Qty.si`. `rank` is a position on a class scale. -/
inductive U where
  | m | cm | mm | m2 | cm2 | mm2 | m3_s | m3_h | l_s | l_h | m_s | pa | kpa | bar | w | kw | dBA
  | dB | dBNeg | m2_s | mm2_s
  | w_m2K | w_mK | j_m3K | kj_m3K | wh_m3K
  | pers | m3 | l | pct | one
  | m3_s_pers | m3_h_pers | l_s_pers | m3_s_m2 | m3_h_m2 | l_s_m2 | per_s | per_h
  | w_m2 | kg_m3 | j_kgK | kj_kgK | kelvin | degC | degCNeg | pa_m | rank
  | amp | kamp | mamp | volt | kvolt | va | kva | lux
  | ohm_mm2_m | ohm_m | ohm_m_len | mohm_m_len | ohm_km_len | ohm | mohm
  | unit | hour | minute | sec | msec | ah | mah
  | lmin | mm_min | l_min_m2 | k_lmin_bar
  | mbar | kpa_m | bar_m | mbar_m
  | mce | mm_m | cm_m | w_m
  | dapa | hpa | mmce
  | w_m3s | kw_m3s | w_m3h | w_ls | j_kg | kj_kg | k_mm2 | k_m2 | a2s | ka2s
  deriving DecidableEq, Repr

def U.dim : U → Dim
  | .m | .cm | .mm => .length
  | .m2 | .cm2 | .mm2 => .area
  | .m3_s | .m3_h | .l_s | .l_h => .volumeFlow
  | .m_s => .velocity
  | .pa | .kpa | .bar | .mbar | .mce | .dapa | .hpa | .mmce => .pressure
  | .w | .kw => .power
  | .dBA => .soundLevel
  | .dB | .dBNeg => .decibel
  | .pers => .count
  | .m3 | .l => .volume
  | .pct | .one | .mm_m | .cm_m => .ratio
  | .m3_s_pers | .m3_h_pers | .l_s_pers => .flowPerPerson
  | .m3_s_m2 | .m3_h_m2 | .l_s_m2 => .flowPerArea
  | .per_s | .per_h => .airChangeRate
  | .w_m2 => .powerPerArea
  | .kg_m3 => .density
  | .j_kgK | .kj_kgK => .specificHeat
  | .kelvin | .degC | .degCNeg => .temperature
  | .pa_m | .kpa_m | .bar_m | .mbar_m => .pressurePerLength
  | .rank => .rank
  | .amp | .kamp | .mamp => .current
  | .volt | .kvolt => .voltage
  | .va | .kva => .apparentPower
  | .lux => .illuminance
  | .ohm_mm2_m | .ohm_m => .resistivity
  | .ohm_m_len | .mohm_m_len | .ohm_km_len => .reactancePerLength
  | .ohm | .mohm => .resistance
  | .m2_s | .mm2_s => .kinematicViscosity
  | .w_m2K => .thermalTransmittance
  | .w_mK => .linearTransmittance
  | .j_m3K | .kj_m3K | .wh_m3K => .volumetricHeatCapacity
  | .unit => .number
  | .hour | .minute | .sec | .msec => .duration
  | .ah | .mah => .charge
  | .lmin => .volumeFlow
  | .mm_min | .l_min_m2 => .flowPerArea
  | .k_lmin_bar => .kFactor
  | .w_m => .powerPerLength
  | .w_m3s | .kw_m3s | .w_m3h | .w_ls => .specificFanPower
  | .j_kg | .kj_kg => .specificEnthalpy
  | .k_mm2 | .k_m2 => .adiabaticFactor
  | .a2s | .ka2s => .letThroughEnergy

/-- Exact factor of a unit to SI, as (numerator, denominator). -/
def U.factor : U → Nat × Nat
  | .m => (1, 1) | .cm => (1, 100) | .mm => (1, 1000)
  | .m2 => (1, 1) | .cm2 => (1, 10000) | .mm2 => (1, 1000000)
  | .m3_s => (1, 1) | .m3_h => (1, 3600) | .l_s => (1, 1000) | .l_h => (1, 3600000)
  | .m_s => (1, 1)
  | .pa => (1, 1) | .kpa => (1000, 1) | .bar => (100000, 1) | .mbar => (100, 1)
  | .w => (1, 1) | .kw => (1000, 1)
  | .dBA | .dB | .dBNeg => (1, 1)
  | .pers => (1, 1) | .m3 => (1, 1) | .l => (1, 1000) | .pct => (1, 100) | .one => (1, 1)
  | .m3_s_pers => (1, 1) | .m3_h_pers => (1, 3600) | .l_s_pers => (1, 1000)
  | .m3_s_m2 => (1, 1) | .m3_h_m2 => (1, 3600) | .l_s_m2 => (1, 1000)
  | .per_s => (1, 1) | .per_h => (1, 3600)
  | .w_m2 => (1, 1) | .kg_m3 => (1, 1) | .j_kgK => (1, 1) | .kj_kgK => (1000, 1)
  | .kelvin => (1, 1) | .degC => (1, 1) | .degCNeg => (1, 1)
  | .pa_m => (1, 1) | .rank => (1, 1)
  | .kpa_m => (1000, 1) | .bar_m => (100000, 1) | .mbar_m => (100, 1)
  | .amp => (1, 1) | .kamp => (1000, 1) | .mamp => (1, 1000)
  | .volt => (1, 1) | .kvolt => (1000, 1) | .va => (1, 1) | .kva => (1000, 1) | .lux => (1, 1)
  | .ohm_mm2_m => (1, 1000000) | .ohm_m => (1, 1)
  | .ohm_m_len => (1, 1) | .mohm_m_len => (1, 1000) | .ohm_km_len => (1, 1000)
  | .ohm => (1, 1) | .mohm => (1, 1000)
  | .m2_s => (1, 1) | .mm2_s => (1, 1000000)
  | .w_m2K => (1, 1) | .w_mK => (1, 1)
  | .j_m3K => (1, 1) | .kj_m3K => (1000, 1) | .wh_m3K => (3600, 1)
  -- R57: devices in units, durations in hours, charges in ampere-hours.
  | .unit => (1, 1) | .hour => (1, 1) | .minute => (1, 60) | .sec => (1, 3600)
  | .msec => (1, 3600000)
  | .ah => (1, 1) | .mah => (1, 1000)
  -- R64: litres per minute (also per square metre: a density in mm/min) and the K factor of a
  -- sprinkler head in litres per minute per square root of bar, in its own unit.
  | .lmin => (1, 60000) | .mm_min => (1, 60000) | .l_min_m2 => (1, 60000) | .k_lmin_bar => (1, 1)
  -- R71: a metre of water column is exactly 980665 / 100 pascals, a slope in millimetres or
  -- centimetres per metre is a ratio, a loss per metre of pipe is in watts per metre.
  | .mce => (980665, 100) | .mm_m => (1, 1000) | .cm_m => (1, 100) | .w_m => (1, 1)
  -- The decapascal, the hectopascal, and a millimetre of water column, exactly 980665 / 100000
  -- pascals.
  | .dapa => (10, 1) | .hpa => (100, 1) | .mmce => (980665, 100000)
  | .w_m3s => (1, 1) | .kw_m3s => (1000, 1) | .w_m3h => (3600, 1) | .w_ls => (1000, 1)
  | .j_kg => (1, 1) | .kj_kg => (1000, 1)
  | .k_mm2 => (1000000, 1) | .k_m2 => (1, 1) | .a2s => (1, 1) | .ka2s => (1000000, 1)

/-- A quantity as written: `num / 10 ^ scale` in `unit`. -/
structure Qty where
  num : Nat
  scale : Nat
  unit : U

/-- The value in SI, as an unreduced fraction (numerator, denominator). A temperature in degrees
Celsius is t + 273.15 kelvin, or 273.15 - t for `degCNeg`. -/
def Qty.si (q : Qty) : Nat × Nat :=
  match q.unit with
  | .degC => (q.num * 100 + 27315 * 10 ^ q.scale, 100 * 10 ^ q.scale)
  | .degCNeg => (27315 * 10 ^ q.scale - q.num * 100, 100 * 10 ^ q.scale)
  | u => (q.num * u.factor.1, 10 ^ q.scale * u.factor.2)

/-- A temperature below zero is never below absolute zero, so the subtraction above is exact. -/
def Qty.valid (q : Qty) : Bool :=
  match q.unit with
  | .degCNeg => Nat.ble (q.num * 100) (27315 * 10 ^ q.scale)
  -- A negative level in decibels is the correction of a band only (`Term.band`, R26): nowhere
  -- else is it valid, so that no other method reads it as positive.
  | .dBNeg => false
  | _ => true

def Qty.hasDim (q : Qty) (d : Dim) : Bool := q.unit.dim == d

/-- A level in decibels, weighted (dB(A)) or not (dB): the acoustic rules (R26) take either, the
sum in the bound's unit; no other method mixes them. -/
def Qty.isLevel (q : Qty) : Bool := q.hasDim .soundLevel || q.hasDim .decibel

/-- A difference in SI: a tolerance. A temperature difference written in degrees Celsius is the
same number of kelvin, with no offset; a difference has no sign (`degCNeg` is refused by
`Problem.wellFormed`). -/
def Qty.diff (q : Qty) : Nat × Nat :=
  match q.unit with
  | .degC | .degCNeg => (q.num, 10 ^ q.scale)
  | u => (q.num * u.factor.1, 10 ^ q.scale * u.factor.2)

/-! Fractions are unreduced pairs (numerator, denominator); every denominator used is positive. -/

def fadd (x y : Nat × Nat) : Nat × Nat := (x.1 * y.2 + y.1 * x.2, x.2 * y.2)
def fmul (x y : Nat × Nat) : Nat × Nat := (x.1 * y.1, x.2 * y.2)
def fdiv (x y : Nat × Nat) : Nat × Nat := (x.1 * y.2, x.2 * y.1)
/-- |x - y|: one of the two natural subtractions is zero, the other is the distance. -/
def fdist (x y : Nat × Nat) : Nat × Nat :=
  (x.1 * y.2 - y.1 * x.2 + (y.1 * x.2 - x.1 * y.2), x.2 * y.2)
def fsum (l : List (Nat × Nat)) : Nat × Nat := l.foldl fadd (0, 1)
def fprod (l : List (Nat × Nat)) : Nat × Nat := l.foldl fmul (1, 1)
/-- Equality of two fractions with positive denominators. -/
def feq (x y : Nat × Nat) : Bool := x.1 * y.2 == y.1 * x.2

/-- x <= y and x < y for fractions with positive denominators. -/
def fle (x y : Nat × Nat) : Bool := Nat.ble (x.1 * y.2) (y.1 * x.2)
def flt (x y : Nat × Nat) : Bool := x.1 * y.2 < y.1 * x.2

/-! R25b, certified bounds (maintainer's choice, 2026-12-07). A power of ten with a rational
exponent is not a rational, and Lean without mathlib has no real logarithm; but a rational `lo`
is at most 10 ^ (p / q) exactly when lo ^ q <= 10 ^ p, both sides natural numbers. The engine
finds such brackets; Lean checks each one by raising it to the integer power q, and decides
only when the brackets leave no doubt. -/

/-- A signed fraction: (negative, (numerator, denominator)). -/
abbrev SFrac := Bool × (Nat × Nat)

/-- A level in decibels, signed: a correction may be written below zero (`dBNeg`). -/
def Qty.sgn (q : Qty) : SFrac :=
  match q.unit with
  | .dBNeg => (true, (q.num, 10 ^ q.scale))
  | _ => (false, q.si)

/-- x + y for signed fractions with positive denominators. -/
def sadd (x y : SFrac) : SFrac :=
  let a := x.2.1 * y.2.2
  let b := y.2.1 * x.2.2
  let d := x.2.2 * y.2.2
  if x.1 == y.1 then (x.1, (a + b, d))
  else if Nat.ble b a then (x.1, (a - b, d)) else (y.1, (b - a, d))

/-- The exponent x / 10 of a level x in decibels, reduced: (negative, p, q). -/
def tenthExp (x : SFrac) : Bool × Nat × Nat :=
  let n := x.2.1
  let d := x.2.2 * 10
  let g := Nat.gcd n d
  (x.1 && n != 0, n / g, d / g)

/-- lo <= 10 ^ (±p / q), checked by raising both sides to the power q. -/
def lowerOk (lo : Nat × Nat) (e : Bool × Nat × Nat) : Bool :=
  let (neg, p, q) := e
  lo.2 > 0 && q > 0 &&
    if neg then Nat.ble (lo.1 ^ q * 10 ^ p) (lo.2 ^ q)
    else Nat.ble (lo.1 ^ q) (10 ^ p * lo.2 ^ q)

/-- hi >= 10 ^ (±p / q), checked by raising both sides to the power q. -/
def upperOk (hi : Nat × Nat) (e : Bool × Nat × Nat) : Bool :=
  let (neg, p, q) := e
  hi.2 > 0 && q > 0 &&
    if neg then Nat.ble (hi.2 ^ q) (hi.1 ^ q * 10 ^ p)
    else Nat.ble (10 ^ p * hi.2 ^ q) (hi.1 ^ q)

/-- Both ends of a bracket of 10 ^ (x / 10). -/
def bracketOk (lo hi : Nat × Nat) (x : SFrac) : Bool :=
  lowerOk lo (tenthExp x) && upperOk hi (tenthExp x)

/-- Every other element of a list, from the first (`evens`) or the second (`odds`). -/
def evens : List (Nat × Nat) → List (Nat × Nat)
  | a :: _ :: rest => a :: evens rest
  | [a] => [a]
  | [] => []

def odds : List (Nat × Nat) → List (Nat × Nat)
  | _ :: b :: rest => b :: odds rest
  | _ => []

/-- One term of a sum: a quantity as it is, a loss per metre times a length, a loss
coefficient times the dynamic pressure (density times velocity squared over two), or a power
times its utilisation and simultaneity factors (R50). -/
inductive Term where
  | q (x : Qty)
  | linear (r l : Qty)
  | fitting (zeta v : Qty)
  | weighted (p u s : Qty)
  | band (l c : Qty)
  /-- R106: a conductance (U A or psi L) and the temperature on its far side. -/
  | linearAt (r l t : Qty)

/-- The dimension of a product of two quantities (`Term.linear`), or none when they do not fit. -/
def linearDim (r l : Qty) : Option Dim :=
  if r.hasDim .pressurePerLength && l.hasDim .length then some .pressure
  -- R29a: U times an area, or psi times a length: a conductance in W/K.
  else if r.hasDim .thermalTransmittance && l.hasDim .area then some .conductance
  else if r.hasDim .linearTransmittance && l.hasDim .length then some .conductance
  -- R58: a consumption, in watts or amperes, times a number of devices.
  else if (r.hasDim .power || r.hasDim .current) && l.hasDim .number then some r.unit.dim
  -- R106: the base flow of a group of identical outlets times their number.
  else if r.hasDim .volumeFlow && l.hasDim .number then some .volumeFlow
  -- R59: a current times a duration, a charge in ampere-hours.
  else if r.hasDim .current && l.hasDim .duration then some .charge
  -- R65: a density (a flow per square metre) times a design area, a volume flow.
  else if r.hasDim .flowPerArea && l.hasDim .area then some .volumeFlow
  -- R67: a flow times the duration the rule book sets (in hours), a volume.
  else if r.hasDim .volumeFlow && l.hasDim .duration then some .volume
  else none

/-- The dimension of a term, or none when its parts do not fit. -/
def Term.dim : Term → Option Dim
  | .q x => some x.unit.dim
  | .linear r l => linearDim r l
  | .fitting z v => if z.hasDim .ratio && v.hasDim .velocity then some .pressure else none
  | .weighted p u s =>
    if (p.hasDim .power || p.hasDim .apparentPower) && u.hasDim .ratio && s.hasDim .ratio
    then some p.unit.dim else none
  | .band l c => if l.isLevel && c.isLevel then some .soundLevel else none
  -- Only a conductance has a far side (expert review of lot 6: a flow times a duration written
  -- this way would lose its 3600).
  | .linearAt r l t =>
    if t.hasDim .temperature && linearDim r l == some .conductance then some .conductance
    else none

def Term.isFitting : Term → Bool
  | .fitting _ _ => true
  | _ => false

def Term.isPlain : Term → Bool
  | .q _ => true
  | _ => false

def Term.isWeighted : Term → Bool
  | .weighted _ _ _ => true
  | _ => false

def Term.isBand : Term → Bool
  | .band _ _ => true
  | _ => false

/-- A plain level in decibels, weighted or not. -/
def Term.isLevel : Term → Bool
  | .q x => x.isLevel
  | _ => false

def Term.valid : Term → Bool
  | .q x => x.valid
  | .linear r l => r.valid && l.valid
  | .fitting z v => z.valid && v.valid
  | .weighted p u s => p.valid && u.valid && s.valid
  -- A band's correction may be negative (`dBNeg`); its level may not.
  | .band l c => l.valid && (c.valid || c.unit == .dBNeg)
  -- `Qty.valid` already takes a negative Celsius temperature down to absolute zero, no lower.
  | .linearAt r l t => r.valid && l.valid && t.valid

/-- The value of a term in SI, the density `rho` used by fittings only. -/
def Term.val (rho : Qty) : Term → Nat × Nat
  | .q x => x.si
  | .linear r l =>
    -- A flow times a duration, the duration being in hours: 3600 seconds in an hour (R67).
    if r.hasDim .volumeFlow && l.hasDim .duration then fmul (fmul r.si l.si) (3600, 1)
    else fmul r.si l.si
  | .fitting z v => fmul (fmul z.si (fmul rho.si (fmul v.si v.si))) (1, 2)
  | .weighted p u s => fmul p.si (fmul u.si s.si)
  | .band l _ => l.si
  | .linearAt r l _ => fmul r.si l.si

/-- Stated rank, required rank, for each component of a class. -/
def rankPairs : List Qty → List (Nat × Nat)
  | s :: r :: rest => (s.num, r.num) :: rankPairs rest
  | _ => []

inductive Cmp where
  | le | lt | ge | gt
  deriving DecidableEq, Repr

def Cmp.holds : Cmp → Nat → Nat → Bool
  | .le, a, b => a ≤ b
  | .lt, a, b => a < b
  | .ge, a, b => b ≤ a
  | .gt, a, b => b < a

def Cmp.isMax : Cmp → Bool
  | .le | .lt => true
  | _ => false

/-- How the value is computed from the inputs. For the pipe rule, pi is bracketed by
333/106 < pi < 355/113: `pipeUpper` uses the lower bound of pi (largest velocity), `pipeLower`
the upper bound (smallest velocity). The methods after `threshold` are the generic kinds and the
HVAC formulas of R20 to R29, each comparing a value A with a bound B computed from the inputs. -/
inductive Method where
  | duct | pipeUpper | pipeLower | threshold
  | ratio | sumBalance | covers | statedDuct | coilPower | waterFlow | heatRecovery | classMatch
  | powerBalance | deviceRating | permissibleCurrent | voltageDropDerived | voltageDropLine
  | shortCircuit
  | levelSumUpper | levelSumLower | chain
  | frictionLaminar | frictionUpper | frictionLower
  | heatLoss
  | headDischarge | hazenUpper | hazenLower
  | transportedPower | expansionVessel | simultaneity | gravityFlow
  | insulationUpper | insulationLower
  | coilEnthalpy | valveDrop | dropSum | bandExcess | thermal
  deriving DecidableEq, Repr

structure Problem where
  method : Method
  /-- Flow (duct, pipe) or the value (threshold). -/
  a : Qty
  /-- Area (duct) or diameter (pipe); unused by `threshold`. -/
  b : Qty
  /-- The threshold, as written. -/
  bound : Qty
  /-- The tolerance entered with the requirement, as written; zero when there is none. -/
  tol : Qty
  cmp : Cmp
  /-- The certificate of the engine: the cross-multiplied integers. -/
  lhs : Nat
  rhs : Nat
  /-- Fixed inputs of the methods after `threshold`, in the order of `Problem.sides`; for
  `classMatch`, the stated and required rank of each component in turn. -/
  ins : List Qty := []
  /-- The two sides of `covers` (A is the sum of `xs`, B of `ys`); the parts of `sumBalance`. -/
  xs : List Term := []
  ys : List Term := []
  /-- The value A and the bound B the engine displays, reduced; when given, they must be the ones
  Lean computes, so that a proof never stands beside a wrong displayed value. -/
  shown : Option ((Nat × Nat) × (Nat × Nat)) := none
  /-- R25b: the brackets the engine found, as fractions, each checked here by `bracketOk`. -/
  wit : List (Nat × Nat) := []

def reduce (p : Nat × Nat) : Nat × Nat :=
  (p.1 / Nat.gcd p.1 p.2, p.2 / Nat.gcd p.1 p.2)

/-- The value of the problem in SI, as an unreduced fraction. -/
def Problem.value (p : Problem) : Nat × Nat :=
  let q := p.a.si
  let s := p.b.si
  match p.method with
  | .duct => (q.1 * s.2, q.2 * s.1)
  | .pipeUpper => (4 * q.1 * 106 * (s.2 * s.2), q.2 * 333 * (s.1 * s.1))
  | .pipeLower => (4 * q.1 * 113 * (s.2 * s.2), q.2 * 355 * (s.1 * s.1))
  | .threshold => q
  | _ => (0, 1)

/-- The bound the value is compared with, in SI, as an unreduced fraction: threshold + tolerance
for a maximum, threshold - tolerance for a minimum, where natural subtraction stops at zero. It
is recomputed here from the threshold and the tolerance, never taken from the engine. -/
def Problem.effective (p : Problem) : Nat × Nat :=
  let b := p.bound.si
  let t := p.tol.diff
  if p.cmp.isMax then (b.1 * t.2 + t.1 * b.2, b.2 * t.2)
  else (b.1 * t.2 - t.1 * b.2, b.2 * t.2)

/-- The bound of a recomputed result: the threshold itself, or a share of the recomputed value
when the threshold is a ratio. -/
def relBound (bound : Qty) (c : Nat × Nat) : Nat × Nat :=
  if bound.hasDim .ratio then fmul bound.si c else bound.si

def Problem.statedDuctSides (p : Problem) : (Nat × Nat) × (Nat × Nat) :=
  match p.ins with
  | [flow, area, stated] =>
    let c := fdiv flow.si area.si
    (fdist stated.si c, relBound p.bound c)
  | _ => ((0, 1), (0, 1))

def Problem.coilPowerSides (p : Problem) : (Nat × Nat) × (Nat × Nat) :=
  match p.ins with
  | [flow, rho, cp, tIn, tOut, stated] =>
    let c := fmul (fmul rho.si cp.si) (fmul flow.si (fdist tOut.si tIn.si))
    (fdist stated.si c, relBound p.bound c)
  | _ => ((0, 1), (0, 1))

/- R29a: (sum of U A and psi L over `xs` + air flow x volumetric heat capacity when given) x
|t_inside - t_outside|, against the stated loss. The fixed inputs are the inside and outside
temperatures and the stated loss, then the air flow and its heat capacity.

R106 (version 2): a wall or a bridge written `linearAt` gives the temperature on its far side; its
term is its conductance times t_inside less that temperature, the others and the air term taking
the outdoor temperature. The loss is the absolute value of the signed sum: the terms whose far
side is not warmer than the room are added (`heatSide` false), the others subtracted, each with a
difference of natural numbers. -/

/-- The far side of a term: its own temperature, or the outdoor one. -/
def Problem.farSide (p : Problem) : Term → Nat × Nat
  | .linearAt _ _ t => t.si
  | _ => (p.ins.getD 1 p.a).si

/-- The terms whose far side is warmer than the inside (`warmer`), or not, with the air term, as
conductance times the difference, each a natural number. -/
def Problem.heatSide (p : Problem) (warmer : Bool) : Nat × Nat :=
  let ti := (p.ins.getD 0 p.a).si
  let te := (p.ins.getD 1 p.a).si
  let side (g tb : Nat × Nat) : Nat × Nat :=
    if flt ti tb == warmer then fmul g (fdist ti tb) else (0, 1)
  let walls := fsum (p.xs.map (fun t => side (Term.val p.a t) (p.farSide t)))
  match p.ins with
    | [_, _, _, q, c] => fadd walls (side (fmul q.si c.si) te)
    | _ => walls

def Problem.heatLossValue (p : Problem) : Nat × Nat :=
  fdist (p.heatSide false) (p.heatSide true)

def Problem.heatLossSides (p : Problem) : (Nat × Nat) × (Nat × Nat) :=
  let c := p.heatLossValue
  (fdist (p.ins.getD 2 p.a).si c, relBound p.bound c)

def Problem.waterFlowSides (p : Problem) : (Nat × Nat) × (Nat × Nat) :=
  match p.ins with
  | [power, rho, cp, tSup, tRet, stated] =>
    let c := fdiv power.si (fmul (fmul rho.si cp.si) (fdist tSup.si tRet.si))
    (fdist stated.si c, relBound p.bound c)
  | _ => ((0, 1), (0, 1))

def Problem.heatRecoverySides (p : Problem) : (Nat × Nat) × (Nat × Nat) :=
  match p.ins with
  | [tOutdoor, tExtract, tSupply] =>
    (fdiv (fdist tSupply.si tOutdoor.si) (fdist tExtract.si tOutdoor.si), p.bound.si)
  | _ => ((0, 1), (0, 1))

/-- The common dimension of the terms of `covers`, taken from its first term. -/
def Problem.coversDim (p : Problem) : Option Dim :=
  match p.xs.head? with
  | some t => t.dim
  | none => none

/-- R50: the demand of the consumers (`ys`), divided by the stated power factor (`ins`) when the
consumers are in active power and the sources in apparent power. -/
def Problem.demand (p : Problem) : Nat × Nat :=
  let d := fsum (p.ys.map (Term.val p.a))
  match p.ins with
  | [pf] => fdiv d pf.si
  | _ => d

/-- A bound plus the threshold, or times one plus the threshold when it is a ratio. -/
def Problem.margin (p : Problem) (b : Nat × Nat) : Nat × Nat :=
  if p.bound.hasDim .ratio then fmul b (fadd (1, 1) p.bound.si) else fadd b p.bound.si

/-- R51: the rated or set current of the protective device (second fixed input), times the
stated device factor (third, when the governing text sets one). -/
def Problem.deviceSide (p : Problem) : Nat × Nat :=
  match p.ins with
  | [_, n] => n.si
  | [_, n, k] => fmul k.si n.si
  | _ => (0, 1)

/-- The square root of three rounded up to twelve digits, the factor the engine shows a
three-phase drop taken between phases with (R52). -/
def root3Upper : Nat × Nat := (1732050807569, 1000000000000)

/-- `root3Upper` is the least n / 10^12 whose square reaches three. -/
theorem root3Upper_least :
    3 * 1000000000000 ^ 2 ≤ 1732050807569 ^ 2 ∧ 1732050807568 ^ 2 < 3 * 1000000000000 ^ 2 := by
  decide

/-- R52: the resistive part P of the voltage drop (b I L rho cos / S), the coefficient Q of the
sine (b I L x), the sine derived from the cosine, rounded up, and the scale the drop is divided
by (the reference voltage against a ratio, else one). The reference voltage is the ninth fixed
input in either case: against volts it only says between which conductors the drop is taken. -/
def Problem.dropParts (p : Problem) : (Nat × Nat) × (Nat × Nat) × (Nat × Nat) × (Nat × Nat) :=
  match p.ins with
  | [b, i, l, s, rho, x, c, sn, u] =>
    let f := fmul b.si (fmul i.si l.si)
    (fdiv (fmul f (fmul rho.si c.si)) s.si, fmul f x.si, sn.si,
      if p.bound.hasDim .ratio then u.si else (1, 1))
  | _ => ((0, 1), (0, 1), (0, 1), (1, 1))

/-- R52: the voltage drop shown, (P + Q sin) / scale, times the root of three rounded up when the
drop of a three-phase circuit is taken between phases. -/
def Problem.dropShown (p : Problem) : Nat × Nat :=
  match p.dropParts with
  | (pp, q, sn, u) =>
    let phase := fdiv (fadd pp (fmul q sn)) u
    if p.method == .voltageDropLine then fmul root3Upper phase else phase

/-- R52: the cosine, the seventh fixed input. -/
def Problem.dropCos (p : Problem) : Nat × Nat := (p.ins.getD 6 p.a).si

/-- R53: the stated factors (`xs`) times the stated voltage, the second fixed input. -/
def Problem.faultSource (p : Problem) : Nat × Nat :=
  fmul (fprod (p.xs.map (Term.val p.a))) (p.ins.getD 1 p.a).si

/-- R53: R^2 + X^2 of the fault loop, the third and fourth fixed inputs. -/
def Problem.faultZ2 (p : Problem) : Nat × Nat :=
  let r := (p.ins.getD 2 p.a).si
  let x := (p.ins.getD 3 p.a).si
  fadd (fmul r r) (fmul x x)

/-- R53: the breaking capacity less the threshold, or over one plus it; none when the threshold
alone exceeds the capacity. -/
def Problem.capacityLeft (p : Problem) : Option (Nat × Nat) :=
  let c := (p.ins.getD 0 p.a).si
  let t := p.bound.si
  if p.bound.hasDim .ratio then some (fdiv c (fadd (1, 1) t))
  else if t.1 * c.2 ≤ c.1 * t.2 then some (fdist c t) else none

/-! R26 with R25b: the A-weighted level of bands or sources, 10 log10 of the sum of
10 ^ ((L + C) / 10), times the room factor Q / (4 pi r^2) + 4 / R for a room level. The fixed inputs
are the level shown `d` then, for a room level, the directivity Q, the distance r and the room
constant R. The brackets are, in order: lo and hi of each band, of the bound M, of the level shown
d, and of d less a hundredth of a decibel. -/

/-- The room factor's upper and lower values, pi bracketed by 333/106 < pi < 355/113; one when
there is no room. -/
def roomFactor (room : List Qty) (upper : Bool) : Nat × Nat :=
  match room with
  | [q, r, rc] =>
    let pi := if upper then (333, 106) else (355, 113)
    fadd (fdiv q.si (fmul (fmul (4, 1) pi) (fmul r.si r.si))) (fdiv (4, 1) rc.si)
  | _ => (1, 1)

def Problem.room (p : Problem) : List Qty := p.ins.drop 1

def Problem.bandWit (p : Problem) : List (Nat × Nat) := p.wit.take (2 * p.xs.length)

/-- The bracket pairs after the bands: M, then d, then d less a tenth. -/
def Problem.levelWit (p : Problem) (i : Nat) : (Nat × Nat) × (Nat × Nat) :=
  let rest := p.wit.drop (2 * p.xs.length)
  (rest.getD (2 * i) (0, 1), rest.getD (2 * i + 1) (0, 1))

/-- The sum of the bands' upper (or lower) brackets, times the room factor's. -/
def Problem.levelHi (p : Problem) : Nat × Nat := fmul (fsum (odds p.bandWit)) (roomFactor p.room true)
def Problem.levelLo (p : Problem) : Nat × Nat := fmul (fsum (evens p.bandWit)) (roomFactor p.room false)

/-- Each band bracketed: 10 ^ ((L + C) / 10) between its lo and hi. -/
def bandsOk : List Term → List (Nat × Nat) → Bool
  | .band l c :: ts, lo :: hi :: ws =>
    Nat.ble l.scale 2 && Nat.ble c.scale 2 && bracketOk lo hi (sadd l.sgn c.sgn) && bandsOk ts ws
  | [], [] => true
  | _, _ => false

/-- Equality of two signed fractions, zero having either sign. -/
def sfeq (x y : SFrac) : Bool :=
  (x.1 == y.1 || (x.2.1 == 0 && y.2.1 == 0)) && feq x.2 y.2

/-- The level shown, d, with two decimals: the true level is at most d and above d less a
hundredth of a decibel, so that d is the true level rounded up. A single band in no room is its
own level, L + C, which no bracket can show when it is not a multiple of ten: it is checked
exactly. -/
def Problem.levelShownOk (p : Problem) : Bool :=
  match p.ins.head? with
  | some d =>
    let (loD, hiD) := p.levelWit 1
    let (loE, hiE) := p.levelWit 2
    let exact := match p.xs, p.room with
      | [.band l c], [] => sfeq (sadd l.sgn c.sgn) d.sgn
      | _, _ => false
    d.isLevel && Nat.ble d.scale 2 &&
      (exact ||
        (bracketOk loD hiD d.sgn && bracketOk loE hiE (sadd d.sgn (true, (1, 100))) &&
          fle p.levelHi loD && flt hiE p.levelLo))
  | none => false

/-! R25a with R25b: the loss per metre of a straight section recomputed through Colebrook's
equation. The fixed inputs are the velocity v, the diameter D, the roughness eps, the kinematic
viscosity nu, the density rho, the stated loss S and the laminar limit of the Reynolds number;
the witnesses are x_lo < x_hi, between which 1 / sqrt f lies. With x = 1 / sqrt f, Colebrook's
equation is g(x) = x + 2 log10(a + b x) = 0, a = eps / (3.7 D), b = 2.51 / Re; g increases, so
g(x_lo) < 0 < g(x_hi) puts the root between them, and the loss rho v^2 / (2 D x^2) between the
losses at x_hi and at x_lo. g(x) < 0 exactly when (a + b x)^q 10^p < 1 for x / 2 = p / q. -/

/-- The i-th fixed input in SI. -/
def Problem.inSi (p : Problem) (i : Nat) : Nat × Nat := (p.ins.getD i p.a).si

def Problem.reynolds (p : Problem) : Nat × Nat := fdiv (fmul (p.inSi 0) (p.inSi 1)) (p.inSi 3)
def Problem.colA (p : Problem) : Nat × Nat := fdiv (fmul (10, 37) (p.inSi 2)) (p.inSi 1)
def Problem.colB (p : Problem) : Nat × Nat :=
  fdiv (fmul (251, 100) (p.inSi 3)) (fmul (p.inSi 0) (p.inSi 1))

/-- a + b x raised to q, and 10 ^ p, for x / 2 = p / q. -/
def Problem.colebrookSides (p : Problem) (x : Nat × Nat) : Nat × Nat :=
  let y := fadd p.colA (fmul p.colB x)
  let e := reduce (x.1, 2 * x.2)
  (y.1 ^ e.2 * 10 ^ e.1, y.2 ^ e.2)

/-- g(x) < 0, and g(x) > 0. -/
def Problem.colebrookBelow (p : Problem) (x : Nat × Nat) : Bool :=
  let s := p.colebrookSides x
  s.1 < s.2
def Problem.colebrookAbove (p : Problem) (x : Nat × Nat) : Bool :=
  let s := p.colebrookSides x
  s.2 < s.1

def Problem.witLo (p : Problem) : Nat × Nat := p.wit.getD 0 (0, 1)
def Problem.witHi (p : Problem) : Nat × Nat := p.wit.getD 1 (0, 1)

/-- rho v^2 / (2 D x^2), the loss per metre for x = 1 / sqrt f. -/
def Problem.lossAt (p : Problem) (x : Nat × Nat) : Nat × Nat :=
  fdiv (fmul (p.inSi 4) (fmul (p.inSi 0) (p.inSi 0))) (fmul (2, 1) (fmul (p.inSi 1) (fmul x x)))

/-- In laminar flow, f = 64 / Re: the loss is 32 nu rho v / D^2. -/
def Problem.laminarLoss (p : Problem) : Nat × Nat :=
  fdiv (fmul (32, 1) (fmul (p.inSi 3) (fmul (p.inSi 4) (p.inSi 0)))) (fmul (p.inSi 1) (p.inSi 1))

/-- |S - J|, or |S - J| / J against a relative threshold. -/
def Problem.deviation (p : Problem) (j : Nat × Nat) : Nat × Nat :=
  let dv := fdist (p.inSi 5) j
  if p.bound.hasDim .ratio then fdiv dv j else dv

def fmax (x y : Nat × Nat) : Nat × Nat := if fle x y then y else x
def fmin (x y : Nat × Nat) : Nat × Nat := if fle x y then x else y

/-- The largest deviation over the interval of losses (at an end: the deviation is convex in
the loss, and in its inverse when relative), and the smallest (zero when S is inside). -/
def Problem.frictionUpperDev (p : Problem) : Nat × Nat :=
  fmax (p.deviation (p.lossAt p.witHi)) (p.deviation (p.lossAt p.witLo))
def Problem.frictionLowerDev (p : Problem) : Nat × Nat :=
  let jLo := p.lossAt p.witHi
  let jHi := p.lossAt p.witLo
  if fle jLo (p.inSi 5) && fle (p.inSi 5) jHi then (0, 1)
  else fmin (p.deviation jLo) (p.deviation jHi)

/-! R65: the discharge of a sprinkler head, Q = K sqrt(P), K in litres per minute per square
root of bar and P in bar, against the minimum flow Qmin of a head (litres per minute). All values
are positive, so Q >= Qmin exactly when K^2 P >= Qmin^2 (strictly for `gt`): the certificate is on
those squares. The fixed inputs are K, P and the discharge shown, Q rounded down to 12 decimals in
cubic metres per second: the greatest n / 10^12 whose square is at most (K sqrt(P) / 60000)^2. -/

/-- K^2 P (P in bar) against the minimum flow in litres per minute, squared. -/
def Problem.dischargeSides (p : Problem) : (Nat × Nat) × (Nat × Nat) :=
  let k := p.inSi 0
  let pBar := fdiv (p.inSi 1) U.bar.factor
  let qMin := fdiv p.bound.si U.lmin.factor
  (fmul (fmul k k) pBar, fmul qMin qMin)

/-- The greatest n / 10^12 whose square is at most q: n^2 q.2 <= q.1 10^24 < (n + 1)^2 q.2. -/
def greatestLowerRoot (n : Nat) (q : Nat × Nat) : Bool :=
  Nat.ble (n * n * q.2) (q.1 * 10 ^ 24) && q.1 * 10 ^ 24 < (n + 1) * (n + 1) * q.2

/-- R65: the third fixed input is the discharge shown, rounded down to 12 decimals, in m3/s. -/
def Problem.dischargeRoundedDown (p : Problem) : Bool :=
  let d := p.ins.getD 2 p.a
  let sq := fmul p.dischargeSides.1 (fmul U.lmin.factor U.lmin.factor)
  d.unit == .m3_s && d.scale == 12 && greatestLowerRoot d.num sq

/-! R66 with R25b: the loss per metre of a sprinkler pipe, Hazen-Williams in its metric form
J = 605000 Q^1.85 / (C^1.85 d^4.87), J in bar per metre, Q in litres per minute, d in millimetres,
C the stated coefficient. The constant is the conversion of the formula, not a table of a
standard. With 1.85 = 185 / 100 and 4.87 = 487 / 100, a rational x is at most J exactly when
x^100 C^185 d^487 <= 605000^100 Q^185, naturals once the fractions are cross-multiplied, and at
least J when the inequality is reversed. The witnesses are lo <= J <= hi in bar per metre; the
fixed inputs are Q, d, C and the stated loss. -/

def hazenConstant : Nat := 605000

def Problem.hwQ (p : Problem) : Nat × Nat := fdiv (p.inSi 0) U.lmin.factor
def Problem.hwD (p : Problem) : Nat × Nat := fdiv (p.inSi 1) U.mm.factor
def Problem.hwC (p : Problem) : Nat × Nat := p.inSi 2

/-- C^185 d^487, as a fraction. -/
def Problem.hwK (p : Problem) : Nat × Nat :=
  (p.hwC.1 ^ 185 * p.hwD.1 ^ 487, p.hwC.2 ^ 185 * p.hwD.2 ^ 487)

/-- 605000^100 Q^185, as a fraction. -/
def Problem.hwM (p : Problem) : Nat × Nat :=
  (hazenConstant ^ 100 * p.hwQ.1 ^ 185, p.hwQ.2 ^ 185)

/-- x <= J, and J <= x, for a positive fraction x in bar per metre. -/
def Problem.hwBelow (p : Problem) (x : Nat × Nat) : Bool :=
  fle (fmul (x.1 ^ 100, x.2 ^ 100) p.hwK) p.hwM
def Problem.hwAbove (p : Problem) (x : Nat × Nat) : Bool :=
  fle p.hwM (fmul (x.1 ^ 100, x.2 ^ 100) p.hwK)

/-- A loss in bar per metre, in pascals per metre. -/
def Problem.hwPa (x : Nat × Nat) : Nat × Nat := fmul x U.bar.factor

/-- |S - J|, or |S - J| / J against a relative threshold, J in pascals per metre. -/
def Problem.hwDeviation (p : Problem) (j : Nat × Nat) : Nat × Nat :=
  let dv := fdist (p.inSi 3) j
  if p.bound.hasDim .ratio then fdiv dv j else dv

/-- The largest deviation over the bracket (at an end), and the smallest (zero when S is inside). -/
def Problem.hazenUpperDev (p : Problem) : Nat × Nat :=
  fmax (p.hwDeviation (Problem.hwPa p.witLo)) (p.hwDeviation (Problem.hwPa p.witHi))
def Problem.hazenLowerDev (p : Problem) : Nat × Nat :=
  let jLo := Problem.hwPa p.witLo
  let jHi := Problem.hwPa p.witHi
  if fle jLo (p.inSi 3) && fle (p.inSi 3) jHi then (0, 1)
  else fmin (p.hwDeviation jLo) (p.hwDeviation jHi)

/-- The least n / 10^12 whose square reaches q: n^2 q.2 >= q.1 10^24 > (n - 1)^2 q.2. -/
def leastUpperRoot (n : Nat) (q : Nat × Nat) : Bool :=
  Nat.ble (q.1 * 10 ^ 24) (n * n * q.2) && (n == 0 || (n - 1) * (n - 1) * q.2 < q.1 * 10 ^ 24)

/-! R72 to R77, piping. The fixed inputs of each method are listed with it. -/

/-- x raised to a natural power, as a fraction. -/
def fpow (x : Nat × Nat) (n : Nat) : Nat × Nat := (x.1 ^ n, x.2 ^ n)

/-- R72: the power the flow carries, rho cp Q dT (fixed inputs: Q, rho, cp, dT; the difference is
read as a difference, a degree Celsius being a kelvin), against the powers of the emitters (`ys`),
plus the threshold or times one plus it. -/
def Problem.carried (p : Problem) : Nat × Nat :=
  match p.ins with
  | [q, rho, cp, dt] => fmul (fmul rho.si cp.si) (fmul q.si dt.diff)
  | _ => (0, 1)

/-- R74: the volume required, V e (Pf + Pa) / (Pf - Pi) (fixed inputs: the vessel, V, e, Pi, Pf,
then Pa, the atmospheric pressure the note states, zero when the pressures are absolute). The
difference is natural subtraction, which `wellFormed` keeps positive. -/
def Problem.vesselRequired (p : Problem) : Nat × Nat :=
  match p.ins with
  | [_, v, e, pi, pf, pa] => fdiv (fmul (fmul v.si e.si) (fadd pf.si pa.si)) (fdist pf.si pi.si)
  | _ => (0, 1)

/-- The design flow less the threshold, or over one plus it; none when the threshold alone exceeds
it (R75, as `capacityLeft` of R53). -/
def Problem.designLeft (p : Problem) : Option (Nat × Nat) :=
  let c := (p.ins.getD 0 p.a).si
  let t := p.bound.si
  if p.bound.hasDim .ratio then some (fdiv c (fadd (1, 1) t))
  else if t.1 * c.2 ≤ c.1 * t.2 then some (fdist c t) else none

/-- R75: c S, the coefficient (second fixed input) times the sum of the outlets' flows (`xs`). -/
def Problem.simCS (p : Problem) : Nat × Nat :=
  fmul (p.ins.getD 1 p.a).si (fsum (p.xs.map (Term.val p.a)))

/-- R75: n - 1, the count (third fixed input) less one. -/
def Problem.simNLessOne (p : Problem) : Nat × Nat := fdist (p.ins.getD 2 p.a).si (1, 1)

/-- R75: E^2 (n - 1) against (c S)^2, E the design flow less the reserve; 0 against 1 (it fails)
when the reserve alone exceeds the design flow. -/
def Problem.simSides (p : Problem) : (Nat × Nat) × (Nat × Nat) :=
  match p.designLeft with
  | some e => (fmul (fmul e e) p.simNLessOne, fmul p.simCS p.simCS)
  | none => ((0, 1), (1, 1))

/-- R75: the fourth fixed input is the probable flow shown, (c S)^2 / (n - 1) rounded up to 12
decimals in m3/s, the least n / 10^12 whose square reaches it. -/
def Problem.probableRoundedUp (p : Problem) : Bool :=
  let d := p.ins.getD 3 p.a
  d.unit == .m3_s && d.scale == 12 &&
    leastUpperRoot d.num (fdiv (fmul p.simCS p.simCS) p.simNLessOne)

/-- R106: the number of outlets of a term: one, or the number of a group. -/
def Term.outlets : Term → Nat × Nat
  | .linear _ l => l.si
  | _ => (1, 1)

/-- R75: the whole number of units equal to the outlets listed, two at least. -/

def Problem.simCount (p : Problem) : Bool :=
  let n := (p.ins.getD 2 p.a).si
  -- R106: a group (`linear`, a base flow times a whole number) counts its number of outlets.
  feq n (fsum (p.xs.map Term.outlets)) && 2 * n.2 ≤ n.1

/-- R106: an outlet is a plain flow, or a group whose number is a positive whole number. -/
def Term.isOutlet : Term → Bool
  | .q _ => true
  | .linear _ l => l.hasDim .number && l.num > 0 && (l.si.1 % l.si.2 == 0)
  | _ => false

/-- The flow plus the threshold, or times one plus it (R76): the demand a gravity pipe carries. -/
def Problem.gravityDemand (p : Problem) : Nat × Nat := p.margin (p.ins.getD 0 p.a).si

/-- R76: K^6 S^6 Rh^4 i^3 (fixed inputs: the flow, K, S, Rh, i, then the capacity shown), the sixth
power of the capacity K S Rh^(2/3) i^(1/2). -/
def Problem.gravity6 (p : Problem) : Nat × Nat :=
  fmul (fmul (fpow (p.ins.getD 1 p.a).si 6) (fpow (p.ins.getD 2 p.a).si 6))
    (fmul (fpow (p.ins.getD 3 p.a).si 4) (fpow (p.ins.getD 4 p.a).si 3))

/-- The greatest n / 10^12 whose sixth power is at most q:
n^6 q.2 <= q.1 10^72 < (n + 1)^6 q.2. -/
def greatestLowerRoot6 (n : Nat) (q : Nat × Nat) : Bool :=
  Nat.ble (n ^ 6 * q.2) (q.1 * 10 ^ 72) && q.1 * 10 ^ 72 < (n + 1) ^ 6 * q.2

/-- R76: the sixth fixed input is the capacity shown, rounded down to 12 decimals, in m3/s. -/
def Problem.capacityRoundedDown (p : Problem) : Bool :=
  let d := p.ins.getD 5 p.a
  d.unit == .m3_s && d.scale == 12 && greatestLowerRoot6 d.num p.gravity6

/-! R77 with R25b: the loss per metre of an insulated pipe, q = 2 pi lambda dT / ln(De / Di). The
fixed inputs are lambda, dT, De, Di and the stated loss S (W/m). e is bracketed by the rationals
below (written once, as the engine writes them), pi by 333/106 < pi < 355/113. With r = De / Di,
a witness p / q is at most ln r when e_hi^p <= r^q, and at least ln r when r^q <= e_lo^p. The
witnesses are Llo <= ln r <= Lhi, as fractions; the loss lies between 2 pi_lo lambda dT / Lhi and
2 pi_hi lambda dT / Llo. -/

def eLow : Nat × Nat := (2718281828459045, 10 ^ 15)
def eHigh : Nat × Nat := (2718281828459046, 10 ^ 15)

def Problem.insRatio (p : Problem) : Nat × Nat := fdiv (p.inSi 2) (p.inSi 3)

/-- 2 lambda dT, the temperature difference taken as a difference. -/
def Problem.insTwoLambdaDt (p : Problem) : Nat × Nat :=
  fmul (2, 1) (fmul (p.inSi 0) (p.ins.getD 1 p.a).diff)

def Problem.logLo (p : Problem) : Nat × Nat := p.wit.getD 0 (0, 1)
def Problem.logHi (p : Problem) : Nat × Nat := p.wit.getD 1 (0, 1)

/-- p / q <= ln r: e_hi^p <= r^q. -/
def Problem.logBelow (p : Problem) (w : Nat × Nat) : Bool :=
  fle (fpow eHigh w.1) (fpow p.insRatio w.2)

/-- ln r <= p / q: r^q <= e_lo^p. -/
def Problem.logAbove (p : Problem) (w : Nat × Nat) : Bool :=
  fle (fpow p.insRatio w.2) (fpow eLow w.1)

/-- R106 (version 2): with the outer surface coefficient h (sixth fixed input), the loss is
2 pi lambda dT / (ln r + 2 lambda / (h De)); without it the shift is zero. -/
def Problem.insShift (p : Problem) : Nat × Nat :=
  match p.ins with
  | [lam, _, de, _, _, h] => fdiv (fmul (2, 1) lam.si) (fmul h.si de.si)
  | _ => (0, 1)

/-- The lower and the upper loss of the bracket, in watts per metre. -/
def Problem.insLossLo (p : Problem) : Nat × Nat :=
  fdiv (fmul p.insTwoLambdaDt (333, 106)) (fadd p.logHi p.insShift)
def Problem.insLossHi (p : Problem) : Nat × Nat :=
  fdiv (fmul p.insTwoLambdaDt (355, 113)) (fadd p.logLo p.insShift)

/-- |S - q|, or |S - q| / q against a relative threshold. -/
def Problem.insDeviation (p : Problem) (j : Nat × Nat) : Nat × Nat :=
  let dv := fdist (p.inSi 4) j
  if p.bound.hasDim .ratio then fdiv dv j else dv

def Problem.insUpperDev (p : Problem) : Nat × Nat :=
  fmax (p.insDeviation p.insLossLo) (p.insDeviation p.insLossHi)
def Problem.insLowerDev (p : Problem) : Nat × Nat :=
  let jLo := p.insLossLo
  let jHi := p.insLossHi
  if fle jLo (p.inSi 4) && fle (p.inSi 4) jHi then (0, 1)
  else fmin (p.insDeviation jLo) (p.insDeviation jHi)

/-- R108: rho q |h_in - h_out| against the stated power. -/
def Problem.coilEnthalpySides (p : Problem) : (Nat × Nat) × (Nat × Nat) :=
  match p.ins with
  | [flow, rho, hIn, hOut, stated] =>
    let c := fmul (fmul rho.si flow.si) (fdist hIn.si hOut.si)
    (fdist stated.si c, relBound p.bound c)
  | _ => ((0, 1), (0, 1))

/-- R110: (Q / Kv)^2 bar, Kv a flow under one bar, against the stated drop. -/
def Problem.valveDropSides (p : Problem) : (Nat × Nat) × (Nat × Nat) :=
  match p.ins with
  | [flow, kv, stated] =>
    let r := fdiv flow.si kv.si
    let c := fmul (fmul r r) U.bar.factor
    (fdist stated.si c, relBound p.bound c)
  | _ => ((0, 1), (0, 1))

/-- R112: the excess of a level over its limit, zero when within. -/
def bandOver (level limit : Nat × Nat) : Nat × Nat :=
  if flt limit level then fdist level limit else (0, 1)

/-- R112: the largest excess over the bands, level `xs` paired with limit `ys`. -/
def Problem.largestExcess (p : Problem) : Nat × Nat :=
  ((p.xs.zip p.ys).map (fun x => bandOver (Term.val p.a x.1) (Term.val p.a x.2))).foldl fmax (0, 1)

/-- R113: the energy of the fault, I^2 t (t in hours, 3600 seconds each), or the let-through
energy the device's data states. -/
def Problem.faultEnergy (p : Problem) : Nat × Nat :=
  match p.ins with
  | [_, _, i, t] => fmul (fmul (fmul i.si i.si) t.si) (3600, 1)
  | [_, _, e] => e.si
  | _ => (0, 1)

/-- R113: (k S)^2 against the energy plus the margin. -/
def Problem.thermalSides (p : Problem) : (Nat × Nat) × (Nat × Nat) :=
  let ks := fmul (p.inSi 0) (p.inSi 1)
  (fmul ks ks, p.margin p.faultEnergy)

/-- A and B, in SI, as unreduced fractions. For the first four methods, A is the value and B the
effective bound. -/
def Problem.sides (p : Problem) : (Nat × Nat) × (Nat × Nat) :=
  match p.method with
  | .duct | .pipeUpper | .pipeLower | .threshold => (p.value, p.effective)
  | .ratio => (fdiv p.a.si p.b.si, p.bound.si)
  | .sumBalance =>
    let total := p.a.si
    let parts := fsum (p.xs.map (Term.val p.b))
    (fdist parts total,
      if p.bound.hasDim .ratio && !p.a.hasDim .ratio then fmul p.bound.si total else p.bound.si)
  | .covers =>
    let rhs := fsum (p.ys.map (Term.val p.a))
    (fsum (p.xs.map (Term.val p.a)),
      if p.bound.hasDim .ratio then fmul rhs (fadd (1, 1) p.bound.si) else fadd rhs p.bound.si)
  | .statedDuct => p.statedDuctSides
  | .coilPower => p.coilPowerSides
  | .waterFlow => p.waterFlowSides
  | .heatLoss => p.heatLossSides
  | .heatRecovery => p.heatRecoverySides
  | .classMatch =>
    let pairs := rankPairs p.ins
    (((pairs.filter (fun x => Nat.ble x.2 x.1)).length, 1), (pairs.length, 1))
  | .powerBalance =>
    let rhs := p.demand
    (fsum (p.xs.map (Term.val p.a)),
      if p.bound.hasDim .ratio then fmul rhs (fadd (1, 1) p.bound.si) else fadd rhs p.bound.si)
  | .deviceRating =>
    -- R51: the device's rated current (A) against the design current (B).
    match p.ins with
    | [n, d] => (n.si, p.margin d.si)
    | _ => ((0, 1), (0, 1))
  | .permissibleCurrent =>
    -- R51: the tabulated current times every correction factor (A) against the device side.
    match p.ins.head? with
    | some t => (fmul t.si (fprod (p.xs.map (Term.val p.a))), p.margin p.deviceSide)
    | none => ((0, 1), (0, 1))
  | .voltageDropDerived =>
    -- R52, the sine the root of 1 - cos^2: P + Q sin <= D iff P <= D and Q^2 (1 - cos^2) <=
    -- (D - P)^2 (strictly for `lt`); when P alone exceeds D, 1 against 0 fails either way.
    match p.dropParts with
    | (pp, q, _, u) =>
      let d := fmul p.bound.si u
      let c := p.dropCos
      let within := if p.cmp == .lt then pp.1 * d.2 < d.1 * pp.2 else pp.1 * d.2 ≤ d.1 * pp.2
      if within then (fmul (fmul q q) (fdist (1, 1) (fmul c c)), fmul (fdist d pp) (fdist d pp))
      else ((1, 1), (0, 1))
  | .voltageDropLine =>
    -- R52, a three-phase drop between phases: sqrt 3 (P + Q sin) <= D is sqrt A + sqrt B <= D
    -- with A = 3 P^2 and B = 3 Q^2 (1 - cos^2), which holds iff A + B <= D^2 and
    -- 4 A B <= (D^2 - A - B)^2 (strictly for `lt`); when A + B exceeds D^2, 1 against 0.
    match p.dropParts with
    | (pp, q, _, u) =>
      let d := fmul p.bound.si u
      let c := p.dropCos
      let a3 := fmul (3, 1) (fmul pp pp)
      let b3 := fmul (3, 1) (fmul (fmul q q) (fdist (1, 1) (fmul c c)))
      let sum := fadd a3 b3
      let d2 := fmul d d
      let within :=
        if p.cmp == .lt then sum.1 * d2.2 < d2.1 * sum.2 else sum.1 * d2.2 ≤ d2.1 * sum.2
      if within then (fmul (4, 1) (fmul a3 b3), fmul (fdist d2 sum) (fdist d2 sum))
      else ((1, 1), (0, 1))
  | .shortCircuit =>
    -- R53: E >= F U / sqrt(R^2 + X^2) iff E^2 (R^2 + X^2) >= (F U)^2, E >= 0; when the threshold
    -- alone exceeds the capacity, 0 against 1 fails either way.
    match p.capacityLeft with
    | some e => (fmul (fmul e e) p.faultZ2, fmul p.faultSource p.faultSource)
    | none => ((0, 1), (1, 1))
  -- R26: the sum of the 10 ^ (L / 10) against 10 ^ (M / 10), each side on the end of its brackets
  -- that may decide: the upper sum against the lower bound, or the lower sum against the upper.
  | .levelSumUpper => (p.levelHi, (p.levelWit 0).1)
  | .levelSumLower => (p.levelLo, (p.levelWit 0).2)
  -- R25a: the deviation of the stated loss, against the threshold.
  | .frictionLaminar => (p.deviation p.laminarLoss, p.bound.si)
  | .frictionUpper => (p.frictionUpperDev, p.bound.si)
  | .frictionLower => (p.frictionLowerDev, p.bound.si)
  -- R65: K^2 P against the minimum flow squared.
  | .headDischarge => p.dischargeSides
  -- R66: the deviation of the stated loss, against the threshold.
  | .hazenUpper => (p.hazenUpperDev, p.bound.si)
  | .hazenLower => (p.hazenLowerDev, p.bound.si)
  -- R72: the power carried against the emitters' powers plus the margin.
  | .transportedPower => (p.carried, p.margin (fsum (p.ys.map (Term.val p.a))))
  -- R74: the vessel against the volume required plus the margin.
  | .expansionVessel => (p.ins.getD 0 p.a |>.si, p.margin p.vesselRequired)
  -- R75: E^2 (n - 1) against (c S)^2.
  | .simultaneity => p.simSides
  -- R76: K^6 S^6 Rh^4 i^3 against the demand to the sixth power.
  | .gravityFlow => (p.gravity6, fpow p.gravityDemand 6)
  -- R77: the deviation of the stated loss, against the threshold.
  | .insulationUpper => (p.insUpperDev, p.bound.si)
  | .insulationLower => (p.insLowerDev, p.bound.si)
  -- R108, R110: the deviation of the stated result from the recomputed one.
  | .coilEnthalpy => p.coilEnthalpySides
  | .valveDrop => p.valveDropSides
  -- R109: the drops of the sections from the origin, summed, against the bound.
  | .dropSum => (fsum (p.xs.map (Term.val p.a)), p.bound.si)
  -- R112: the largest excess over the curve, against the margin.
  | .bandExcess => (p.largestExcess, p.bound.si)
  -- R113: (k S)^2 against I^2 t, or the let-through energy, plus the margin.
  | .thermal => p.thermalSides
  -- R26: the source level against the attenuations along the path plus the bound.
  | .chain => (fsum (p.xs.map (Term.val p.a)), fadd (fsum (p.ys.map (Term.val p.a))) p.bound.si)

/-- The dimensions an input list must have, in order. -/
def dimsAre (qs : List Qty) (ds : List Dim) : Bool :=
  qs.length == ds.length && (qs.zip ds).all (fun x => x.1.hasDim x.2)

/-- A threshold of the result's dimension, or a ratio of the recomputed value. -/
def boundOf (bound : Qty) (d : Dim) : Bool := bound.hasDim d || bound.hasDim .ratio

/-- Every term has the dimension `d`. -/
def termsAre (ts : List Term) (d : Dim) : Bool := ts.all (fun t => t.dim == some d)

/-- R52: the fixed inputs of a voltage drop: dimensions, a phase factor of exactly one or two, a
positive section and cosine, a cosine and a sine at most one, a positive reference voltage, and a
bound in volts or a ratio. Between phases with the root of three (`line`), the phase factor is
one: a single-phase circuit takes no root. -/
def Problem.dropInputs (p : Problem) (line : Bool) : Bool :=
  match p.ins with
  | [b, i, l, s, rho, x, c, sn, u] =>
    dimsAre [b, i, l, s, rho, x, c, sn, u]
      [.ratio, .current, .length, .area, .resistivity, .reactancePerLength, .ratio, .ratio,
        .voltage] &&
      (b.si.1 == b.si.2 || (!line && b.si.1 == 2 * b.si.2)) &&
      s.num > 0 && c.num > 0 && Nat.ble c.si.1 c.si.2 && Nat.ble sn.si.1 sn.si.2 && u.num > 0 &&
      (p.bound.hasDim .voltage || p.bound.hasDim .ratio)
  | _ => false

/-- R53: the fifth fixed input is the short-circuit current shown, F U / sqrt(R^2 + X^2) rounded
up to 12 digits, in amperes. -/
def Problem.currentRoundedUp (p : Problem) : Bool :=
  let ik := p.ins.getD 4 p.a
  let src := p.faultSource
  ik.unit == .amp && ik.scale == 12 && leastUpperRoot ik.num (fdiv (fmul src src) p.faultZ2)

/-- R52: the eighth fixed input is the least n / 10^12 whose square reaches 1 - cos^2, the sine
the engine shows. -/
def Problem.sineRoundedUp (p : Problem) : Bool :=
  let sn := p.ins.getD 7 p.a
  let c := p.dropCos
  let n := sn.num
  let target := (c.2 * c.2 - c.1 * c.1) * 10 ^ 24
  sn.unit == .one && sn.scale == 12 && Nat.ble target (n * n * (c.2 * c.2)) &&
    (n == 0 || (n - 1) * (n - 1) * (c.2 * c.2) < target)

/-- What every friction method requires: dimensions, positive inputs (the roughness may be zero),
a maximum, a threshold in Pa/m or a ratio. -/
def Problem.frictionInputs (p : Problem) : Bool :=
  p.tol.num == 0 && p.cmp.isMax && p.xs.isEmpty && p.ys.isEmpty &&
    dimsAre p.ins [.velocity, .length, .length, .kinematicViscosity, .density,
      .pressurePerLength, .ratio] &&
    (p.ins.getD 0 p.a).num > 0 && (p.ins.getD 1 p.a).num > 0 && (p.ins.getD 3 p.a).num > 0 &&
    (p.ins.getD 4 p.a).num > 0 && (p.ins.getD 6 p.a).num > 0 &&
    (p.bound.hasDim .ratio || p.bound.hasDim .pressurePerLength)

/-- Witnesses with denominators of at most 5000, so that no power exceeds 10000. -/
def Problem.frictionWitnesses (p : Problem) : Bool :=
  p.wit.length == 2 && p.witLo.1 > 0 && p.witLo.2 > 0 && p.witHi.2 > 0 &&
    Nat.ble p.witLo.2 5000 && Nat.ble p.witHi.2 5000 && flt p.witLo p.witHi &&
    p.colebrookBelow p.witLo && p.colebrookAbove p.witHi

/-- Dimensions, a maximum, positive Q, d and C written with at most 12 decimals and 24 digits (the
engine reads no more), a threshold in Pa/m or a ratio. -/
def Problem.hazenInputs (p : Problem) : Bool :=
  p.tol.num == 0 && p.cmp.isMax && p.xs.isEmpty && p.ys.isEmpty &&
    dimsAre p.ins [.volumeFlow, .length, .ratio, .pressurePerLength] &&
    (p.ins.take 3).all (fun q => q.num > 0 && Nat.ble q.scale 12 && q.num < 10 ^ 24) &&
    (p.bound.hasDim .ratio || p.bound.hasDim .pressurePerLength)

/-- Two witnesses of at most 40 digits each way, lo below hi, bracketing J. -/
def Problem.hazenWitnesses (p : Problem) : Bool :=
  let small (x : Nat × Nat) := x.1 < 10 ^ 40 && x.2 < 10 ^ 40
  p.wit.length == 2 && p.witLo.1 > 0 && p.witLo.2 > 0 && p.witHi.2 > 0 &&
    small p.witLo && small p.witHi && flt p.witLo p.witHi &&
    p.hwBelow p.witLo && p.hwAbove p.witHi

/-- R77: dimensions, a maximum, positive lambda, dT, De and Di written with at most 12 decimals and
24 digits (the engine reads no more), the temperature difference never negative (`degCNeg`), the
outer diameter above the inner one, a threshold in W/m or a ratio. -/
def Problem.insulationInputs (p : Problem) : Bool :=
  p.tol.num == 0 && p.cmp.isMax && p.xs.isEmpty && p.ys.isEmpty &&
    (dimsAre p.ins [.linearTransmittance, .temperature, .length, .length, .powerPerLength] ||
      (dimsAre p.ins [.linearTransmittance, .temperature, .length, .length, .powerPerLength,
        .thermalTransmittance] && (p.ins.getD 5 p.a).num > 0 &&
        Nat.ble (p.ins.getD 5 p.a).scale 12 && (p.ins.getD 5 p.a).num < 10 ^ 24)) &&
    (p.ins.take 4).all (fun q => q.num > 0 && Nat.ble q.scale 12 && q.num < 10 ^ 24) &&
    (p.ins.getD 1 p.a).unit != .degCNeg && flt (p.inSi 3) (p.inSi 2) &&
    (p.bound.hasDim .ratio || p.bound.hasDim .powerPerLength)

/-- R77: two witnesses, fractions whose denominators are at most 10000 and numerators at most
50000 (so that no power is out of reach), the lower above zero and below the upper, each
certified against the ratio of diameters. -/
def Problem.insulationWitnesses (p : Problem) : Bool :=
  let small (x : Nat × Nat) := 0 < x.2 && Nat.ble x.2 10000 && Nat.ble x.1 50000
  p.wit.length == 2 && 0 < p.logLo.1 && small p.logLo && small p.logHi && flt p.logLo p.logHi &&
    p.logBelow p.logLo && p.logAbove p.logHi

/-- Dimensions and preconditions of each rule, as the engine checks them. The duct and pipe rules
take a maximum or a minimum velocity; the pipe rule decides each on the matching end of its pi
bracket (`holds`, `fails`). The methods after `threshold` take no tolerance: their margin is the
threshold. -/
def Problem.wellFormed (p : Problem) : Bool :=
  p.tol.unit.dim == p.bound.unit.dim && p.tol.unit != .degCNeg &&
  p.a.valid && p.b.valid && p.bound.valid && p.ins.all Qty.valid &&
  p.xs.all Term.valid && p.ys.all Term.valid &&
  match p.method with
  | .duct =>
    p.a.unit.dim == .volumeFlow && p.b.unit.dim == .area && p.bound.unit.dim == .velocity &&
      p.b.num > 0
  | .pipeUpper | .pipeLower =>
    p.a.unit.dim == .volumeFlow && p.b.unit.dim == .length && p.bound.unit.dim == .velocity &&
      p.b.num > 0
  | .threshold => p.a.unit.dim == p.bound.unit.dim
  | .ratio =>
    p.tol.num == 0 && p.b.num > 0 && Dim.quot p.a.unit.dim p.b.unit.dim == some p.bound.unit.dim
  | .sumBalance =>
    let d := p.a.unit.dim
    p.tol.num == 0 && !p.xs.isEmpty && p.xs.all Term.isPlain && termsAre p.xs d &&
      d != .temperature &&
      d != .soundLevel && d != .rank && boundOf p.bound d &&
      (!(p.bound.hasDim .ratio && d != .ratio) || p.a.num > 0)
  | .covers =>
    let d := p.coversDim
    p.tol.num == 0 && !p.ys.isEmpty && d.isSome && p.xs.all (fun t => t.dim == d) &&
      p.ys.all (fun t => t.dim == d) &&
      (d == some .volumeFlow || d == some .power || d == some .pressure ||
        -- R58 to R60: a budget in amperes, a battery's charge, a loop's devices.
        d == some .current || d == some .charge || d == some .number ||
        -- R67: a tank's volume against a flow times a duration.
        d == some .volume ||
        -- R114: a conductor's section against the minimum of the deployer's table.
        d == some .area) &&
      (p.bound.hasDim .ratio || some p.bound.unit.dim == d) &&
      (!(p.xs ++ p.ys).any Term.isFitting || (p.a.hasDim .density && p.a.num > 0)) &&
      (!p.bound.hasDim .ratio || (fsum (p.ys.map (Term.val p.a))).1 > 0)
  | .heatLoss =>
    -- Walls and bridges are U A or psi L; the air term, when given, a flow and a positive heat
    -- capacity; a relative threshold on a positive loss.
    p.tol.num == 0 && p.cmp.isMax && p.ys.isEmpty && !p.xs.isEmpty &&
      p.xs.all (fun t => t.dim == some .conductance) &&
      (dimsAre p.ins [.temperature, .temperature, .power] ||
        (dimsAre p.ins [.temperature, .temperature, .power, .volumeFlow, .volumetricHeatCapacity] &&
          (p.ins.getD 4 p.a).num > 0)) &&
      boundOf p.bound .power && (!p.bound.hasDim .ratio || p.heatLossValue.1 > 0) &&
      -- A net gain is no loss: the signed sum has the sign of t_inside - t_outside (the engine's
      -- `net_heat_gain`).
      (let ti := (p.ins.getD 0 p.a).si
       let te := (p.ins.getD 1 p.a).si
       if flt te ti then fle (p.heatSide true) (p.heatSide false)
       else if flt ti te then fle (p.heatSide false) (p.heatSide true)
       else false)
  | .statedDuct =>
    p.tol.num == 0 && dimsAre p.ins [.volumeFlow, .area, .velocity] &&
      (p.ins.getD 1 p.a).num > 0 && boundOf p.bound .velocity
  | .coilPower =>
    p.tol.num == 0 &&
      dimsAre p.ins [.volumeFlow, .density, .specificHeat, .temperature, .temperature, .power] &&
      (p.ins.getD 1 p.a).num > 0 && (p.ins.getD 2 p.a).num > 0 && boundOf p.bound .power
  | .waterFlow =>
    p.tol.num == 0 &&
      dimsAre p.ins [.power, .density, .specificHeat, .temperature, .temperature, .volumeFlow] &&
      (p.ins.getD 1 p.a).num > 0 && (p.ins.getD 2 p.a).num > 0 &&
      (fdist (p.ins.getD 3 p.a).si (p.ins.getD 4 p.a).si).1 > 0 && boundOf p.bound .volumeFlow
  | .heatRecovery =>
    let tOut := (p.ins.getD 0 p.a).si
    let tExt := (p.ins.getD 1 p.a).si
    let tSup := (p.ins.getD 2 p.a).si
    p.tol.num == 0 && dimsAre p.ins [.temperature, .temperature, .temperature] &&
      (fdist tExt tOut).1 > 0 && p.bound.hasDim .ratio &&
      -- The supply lies between outdoor and extract.
      feq (fadd (fdist tSup tOut) (fdist tExt tSup)) (fdist tExt tOut)
  | .classMatch =>
    p.cmp == .ge && p.ins.length % 2 == 0 && p.ins.length > 0 &&
      p.ins.all (fun q => q.hasDim .rank && q.scale == 0)
  | .powerBalance =>
    -- Sources and consumers in one power dimension; consumers in active power against sources
    -- in apparent power only with a stated power factor, positive and at most one.
    let d := p.coversDim
    let c := match p.ys.head? with
      | some t => t.dim
      | none => none
    p.tol.num == 0 && !p.xs.isEmpty && !p.ys.isEmpty && p.xs.all Term.isPlain &&
      p.ys.all Term.isWeighted && d.isSome && p.xs.all (fun t => t.dim == d) &&
      p.ys.all (fun t => t.dim == c) &&
      (d == some .power || d == some .apparentPower) &&
      (match p.ins with
        | [] => c == d
        | [pf] => c == some .power && d == some .apparentPower && pf.hasDim .ratio &&
            pf.num > 0 && Nat.ble pf.si.1 pf.si.2
        | _ => false) &&
      (p.bound.hasDim .ratio || some p.bound.unit.dim == d) &&
      (!p.bound.hasDim .ratio || p.demand.1 > 0)
  | .deviceRating =>
    -- A minimum: the device covers the current.
    p.tol.num == 0 && !p.cmp.isMax && p.xs.isEmpty && p.ys.isEmpty && dimsAre p.ins [.current, .current] &&
      (p.bound.hasDim .ratio || p.bound.hasDim .current) &&
      (!p.bound.hasDim .ratio || (p.ins.getD 1 p.a).num > 0)
  | .permissibleCurrent =>
    -- Corrections are plain ratios; the device factor, when there is one, a positive ratio.
    p.tol.num == 0 && !p.cmp.isMax && p.ys.isEmpty && p.xs.all Term.isPlain &&
      termsAre p.xs .ratio &&
      (match p.ins with
        | [t, n] => t.hasDim .current && n.hasDim .current
        | [t, n, k] => t.hasDim .current && n.hasDim .current && k.hasDim .ratio && k.num > 0
        | _ => false) &&
      (p.bound.hasDim .ratio || p.bound.hasDim .current) &&
      (!p.bound.hasDim .ratio || p.deviceSide.1 > 0)
  | .voltageDropDerived =>
    p.tol.num == 0 && p.cmp.isMax && p.xs.isEmpty && p.ys.isEmpty && p.dropInputs false &&
      p.sineRoundedUp
  | .voltageDropLine =>
    p.tol.num == 0 && p.cmp.isMax && p.xs.isEmpty && p.ys.isEmpty && p.dropInputs true &&
      p.sineRoundedUp
  | .shortCircuit =>
    -- A minimum; factors plain positive ratios; a positive voltage and a loop impedance.
    p.tol.num == 0 && !p.cmp.isMax && p.ys.isEmpty && p.xs.all Term.isPlain &&
      termsAre p.xs .ratio && p.xs.all (fun t => (Term.val p.a t).1 > 0) &&
      dimsAre p.ins [.current, .voltage, .resistance, .resistance, .current] &&
      (p.ins.getD 1 p.a).num > 0 && p.faultZ2.1 > 0 &&
      (p.bound.hasDim .ratio || p.bound.hasDim .current) && p.currentRoundedUp
  | .levelSumUpper | .levelSumLower =>
    -- Levels and corrections with two decimals at most, so that each power is at most 1000; a
    -- room level takes a positive directivity, distance and room constant.
    let roomOk := match p.room with
      | [] => true
      | [q, r, rc] => q.hasDim .ratio && r.hasDim .length && rc.hasDim .area &&
          q.num > 0 && r.num > 0 && rc.num > 0
      | _ => false
    p.tol.num == 0 && p.bound.isLevel && Nat.ble p.bound.scale 2 &&
      p.ys.isEmpty && !p.xs.isEmpty && p.xs.all Term.isBand && termsAre p.xs .soundLevel &&
      p.wit.length == 2 * p.xs.length + 6 && roomOk &&
      bandsOk p.xs p.bandWit &&
      bracketOk (p.levelWit 0).1 (p.levelWit 0).2 p.bound.sgn &&
      p.levelShownOk
  | .headDischarge =>
    -- A minimum, positive K and P, a flow as the threshold; the discharge shown is rounded down.
    p.tol.num == 0 && !p.cmp.isMax && p.xs.isEmpty && p.ys.isEmpty &&
      dimsAre p.ins [.kFactor, .pressure, .volumeFlow] &&
      (p.ins.getD 0 p.a).num > 0 && (p.ins.getD 1 p.a).num > 0 && p.bound.hasDim .volumeFlow &&
      p.dischargeRoundedDown
  | .hazenUpper | .hazenLower => p.hazenInputs && p.hazenWitnesses
  | .transportedPower =>
    -- A minimum; a flow, a density, a heat capacity and a temperature difference, all positive
    -- (the difference neither negative nor zero); the emitters' powers.
    p.tol.num == 0 && !p.cmp.isMax && p.xs.isEmpty && !p.ys.isEmpty && p.ys.all Term.isPlain &&
      termsAre p.ys .power &&
      dimsAre p.ins [.volumeFlow, .density, .specificHeat, .temperature] &&
      (p.ins.getD 0 p.a).num > 0 && (p.ins.getD 1 p.a).num > 0 && (p.ins.getD 2 p.a).num > 0 &&
      (p.ins.getD 3 p.a).num > 0 && (p.ins.getD 3 p.a).unit != .degCNeg &&
      boundOf p.bound .power && (!p.bound.hasDim .ratio || (fsum (p.ys.map (Term.val p.a))).1 > 0)
  | .expansionVessel =>
    -- A minimum; the vessel, the water volume, the expansion coefficient, the pressures and the
    -- atmospheric pressure (sixth input, required, zero when the pressures are absolute); the
    -- final pressure above the initial one, the initial one absolute positive.
    dimsAre p.ins [.volume, .volume, .ratio, .pressure, .pressure, .pressure] &&
      p.tol.num == 0 && !p.cmp.isMax && p.xs.isEmpty && p.ys.isEmpty &&
      (p.ins.getD 1 p.a).num > 0 && (p.ins.getD 2 p.a).num > 0 &&
      flt (p.ins.getD 3 p.a).si (p.ins.getD 4 p.a).si &&
      (fadd (p.ins.getD 3 p.a).si (p.ins.getD 5 p.a).si).1 > 0 &&
      boundOf p.bound .volume
  | .simultaneity =>
    -- A minimum; the outlets' flows positive, as many as the count, two at least; a positive
    -- coefficient; the probable flow shown rounded up.
    p.tol.num == 0 && !p.cmp.isMax && p.ys.isEmpty && !p.xs.isEmpty && p.xs.all Term.isOutlet &&
      termsAre p.xs .volumeFlow && p.xs.all (fun t => (Term.val p.a t).1 > 0) &&
      dimsAre p.ins [.volumeFlow, .ratio, .number, .volumeFlow] &&
      (p.ins.getD 1 p.a).num > 0 && p.simCount && boundOf p.bound .volumeFlow &&
      p.probableRoundedUp
  | .gravityFlow =>
    -- A minimum; the flow, K, the wetted area, the hydraulic radius and the slope positive; the
    -- capacity shown rounded down.
    p.tol.num == 0 && !p.cmp.isMax && p.xs.isEmpty && p.ys.isEmpty &&
      dimsAre p.ins [.volumeFlow, .ratio, .area, .length, .ratio, .volumeFlow] &&
      (p.ins.take 5).all (fun q => q.num > 0) &&
      -- The slope carries a unit (a bare number is read as none: `unit_required:slope`).
      (p.ins.getD 4 p.a).unit != .one && boundOf p.bound .volumeFlow &&
      p.capacityRoundedDown
  | .insulationUpper | .insulationLower => p.insulationInputs && p.insulationWitnesses
  | .coilEnthalpy =>
    p.tol.num == 0 && p.cmp.isMax && p.xs.isEmpty && p.ys.isEmpty &&
      dimsAre p.ins [.volumeFlow, .density, .specificEnthalpy, .specificEnthalpy, .power] &&
      (p.ins.getD 1 p.a).num > 0 && boundOf p.bound .power
  | .valveDrop =>
    p.tol.num == 0 && p.cmp.isMax && p.xs.isEmpty && p.ys.isEmpty &&
      dimsAre p.ins [.volumeFlow, .volumeFlow, .pressure] &&
      (p.ins.getD 1 p.a).num > 0 && boundOf p.bound .pressure
  | .dropSum =>
    -- A maximum; drops in volts or as ratios, one dimension, the bound in that dimension (a
    -- percentage of drops in volts means nothing).
    let d := p.coversDim
    p.tol.num == 0 && p.cmp.isMax && p.ys.isEmpty && p.ins.isEmpty && !p.xs.isEmpty &&
      p.xs.all Term.isPlain && p.xs.all (fun t => t.dim == d) &&
      (d == some .voltage || d == some .ratio) && some p.bound.unit.dim == d
  | .bandExcess =>
    -- `le` only; as many limits as levels, every level, limit and the margin in unweighted dB
    -- with two decimals at most.
    let plainDb : Term → Bool
      | .q x => x.unit == .dB && Nat.ble x.scale 2
      | _ => false
    p.tol.num == 0 && p.cmp == .le && p.ins.isEmpty && !p.xs.isEmpty &&
      p.xs.length == p.ys.length && p.xs.all plainDb && p.ys.all plainDb &&
      p.bound.unit == .dB && Nat.ble p.bound.scale 2
  | .thermal =>
    -- A minimum; k and S positive; the current and the breaking time positive, or the
    -- let-through energy positive; a margin in energy or as a ratio.
    p.tol.num == 0 && !p.cmp.isMax && p.xs.isEmpty && p.ys.isEmpty &&
      (dimsAre p.ins [.adiabaticFactor, .area, .current, .duration] ||
        dimsAre p.ins [.adiabaticFactor, .area, .letThroughEnergy]) &&
      p.ins.all (fun q => q.num > 0) && boundOf p.bound .letThroughEnergy
  | .frictionLaminar =>
    p.frictionInputs && p.wit.isEmpty && flt p.reynolds (p.inSi 6)
  | .frictionUpper | .frictionLower =>
    p.frictionInputs && fle (p.inSi 6) p.reynolds && p.frictionWitnesses
  | .chain =>
    -- One source level, attenuations in decibels, a bound in decibels; the level after the path
    -- is not below zero.
    let src := fsum (p.xs.map (Term.val p.a))
    let att := fsum (p.ys.map (Term.val p.a))
    p.tol.num == 0 && p.xs.length == 1 && !p.ys.isEmpty && p.xs.all Term.isPlain &&
      p.ys.all Term.isPlain && p.xs.all Term.isLevel && p.ys.all Term.isLevel &&
      p.bound.isLevel && fle att src

/-- The value and bound the engine displays: the sides, except for the voltage drop decided by
squaring, which shows the drop with its sine rounded up and the threshold. -/
def Problem.display (p : Problem) : (Nat × Nat) × (Nat × Nat) :=
  match p.method with
  | .voltageDropDerived | .voltageDropLine => (p.dropShown, p.bound.si)
  | .shortCircuit => ((p.ins.getD 0 p.a).si, p.margin (p.ins.getD 4 p.a).si)
  -- R65: the discharge rounded down, the minimum flow.
  | .headDischarge => ((p.ins.getD 2 p.a).si, p.bound.si)
  -- R75: the design flow, the probable flow rounded up plus the margin.
  | .simultaneity => ((p.ins.getD 0 p.a).si, p.margin (p.ins.getD 3 p.a).si)
  -- R76: the capacity rounded down, the demand.
  | .gravityFlow => ((p.ins.getD 5 p.a).si, p.gravityDemand)
  | .levelSumUpper | .levelSumLower => ((p.ins.getD 0 p.a).si, p.bound.si)
  | .chain => (fdist (fsum (p.xs.map (Term.val p.a))) (fsum (p.ys.map (Term.val p.a))), p.bound.si)
  | _ => p.sides

/-- The cross-multiplied integers of value against the effective bound, both reduced. -/
def Problem.cross (p : Problem) : Nat × Nat :=
  let v := reduce p.sides.1
  let b := reduce p.sides.2
  (v.1 * b.2, b.1 * v.2)

/-- The engine's certificate is the one Lean recomputes from the inputs as written. -/
def Problem.certified (p : Problem) : Bool :=
  p.wellFormed && p.cross == (p.lhs, p.rhs) &&
  match p.shown with
  | none => true
  | some (v, b) => reduce p.display.1 == v && reduce p.display.2 == b

/-- For the pipe rule, whether this end of the pi bracket may show that the requirement holds:
the upper velocity against a maximum, the lower velocity against a minimum. -/
def Problem.decidesHolds (p : Problem) : Bool :=
  match p.method with
  | .pipeUpper | .levelSumUpper | .frictionUpper | .hazenUpper | .insulationUpper => p.cmp.isMax
  | .pipeLower | .levelSumLower | .frictionLower | .hazenLower | .insulationLower => !p.cmp.isMax
  | _ => true

/-- For the pipe rule, whether this end may show that the requirement fails: the lower velocity
against a maximum, the upper velocity against a minimum. -/
def Problem.decidesFails (p : Problem) : Bool :=
  match p.method with
  | .pipeUpper | .levelSumUpper | .frictionUpper | .hazenUpper | .insulationUpper => !p.cmp.isMax
  | .pipeLower | .levelSumLower | .frictionLower | .hazenLower | .insulationLower => p.cmp.isMax
  | _ => true

/-- The requirement holds on this object: A `cmp` B, decided on the certificate. -/
def Problem.holds (p : Problem) : Bool :=
  p.decidesHolds && p.cmp.holds p.lhs p.rhs

/-- The requirement fails on this object. -/
def Problem.fails (p : Problem) : Bool :=
  p.decidesFails && !p.cmp.holds p.lhs p.rhs

end Check
