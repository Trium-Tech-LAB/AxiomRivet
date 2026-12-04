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
  deriving DecidableEq, Repr

inductive U where
  | m | cm | mm | m2 | cm2 | mm2 | m3_s | m3_h | l_s | l_h | m_s | pa | kpa | bar | w | kw | dBA
  deriving DecidableEq, Repr

def U.dim : U → Dim
  | .m | .cm | .mm => .length
  | .m2 | .cm2 | .mm2 => .area
  | .m3_s | .m3_h | .l_s | .l_h => .volumeFlow
  | .m_s => .velocity
  | .pa | .kpa | .bar => .pressure
  | .w | .kw => .power
  | .dBA => .soundLevel

/-- Exact factor of a unit to SI, as (numerator, denominator). -/
def U.factor : U → Nat × Nat
  | .m => (1, 1) | .cm => (1, 100) | .mm => (1, 1000)
  | .m2 => (1, 1) | .cm2 => (1, 10000) | .mm2 => (1, 1000000)
  | .m3_s => (1, 1) | .m3_h => (1, 3600) | .l_s => (1, 1000) | .l_h => (1, 3600000)
  | .m_s => (1, 1)
  | .pa => (1, 1) | .kpa => (1000, 1) | .bar => (100000, 1)
  | .w => (1, 1) | .kw => (1000, 1)
  | .dBA => (1, 1)

/-- A quantity as written: `num / 10 ^ scale` in `unit`. -/
structure Qty where
  num : Nat
  scale : Nat
  unit : U

/-- The value in SI, as an unreduced fraction (numerator, denominator). -/
def Qty.si (q : Qty) : Nat × Nat :=
  (q.num * q.unit.factor.1, 10 ^ q.scale * q.unit.factor.2)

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
the upper bound (smallest velocity). -/
inductive Method where
  | duct | pipeUpper | pipeLower | threshold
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

/-- The bound the value is compared with, in SI, as an unreduced fraction: threshold + tolerance
for a maximum, threshold - tolerance for a minimum, where natural subtraction stops at zero. It
is recomputed here from the threshold and the tolerance, never taken from the engine. -/
def Problem.effective (p : Problem) : Nat × Nat :=
  let b := p.bound.si
  let t := p.tol.si
  if p.cmp.isMax then (b.1 * t.2 + t.1 * b.2, b.2 * t.2)
  else (b.1 * t.2 - t.1 * b.2, b.2 * t.2)

/-- Dimensions and preconditions of each rule, as the engine checks them. The duct rule takes a
maximum or a minimum velocity; the pipe rule only a maximum, since its bracketing of pi decides
`holds` on the upper velocity. -/
def Problem.wellFormed (p : Problem) : Bool :=
  p.tol.unit.dim == p.bound.unit.dim &&
  match p.method with
  | .duct =>
    p.a.unit.dim == .volumeFlow && p.b.unit.dim == .area && p.bound.unit.dim == .velocity &&
      p.b.num > 0
  | .pipeUpper | .pipeLower =>
    p.a.unit.dim == .volumeFlow && p.b.unit.dim == .length && p.bound.unit.dim == .velocity &&
      p.b.num > 0 && p.cmp.isMax
  | .threshold => p.a.unit.dim == p.bound.unit.dim

/-- The cross-multiplied integers of value against the effective bound, both reduced. -/
def Problem.cross (p : Problem) : Nat × Nat :=
  let v := reduce p.value
  let b := reduce p.effective
  (v.1 * b.2, b.1 * v.2)

/-- The engine's certificate is the one Lean recomputes from the inputs as written. -/
def Problem.certified (p : Problem) : Bool :=
  p.wellFormed && p.cross == (p.lhs, p.rhs)

/-- The requirement holds on this object: value `cmp` effective bound, decided on the
certificate. For the pipe rule only the upper velocity (`pipeUpper`) can show that it holds. -/
def Problem.holds (p : Problem) : Bool :=
  p.method != .pipeLower && p.cmp.holds p.lhs p.rhs

/-- The requirement fails on this object. For the pipe rule only the lower velocity (`pipeLower`)
can show that it fails. -/
def Problem.fails (p : Problem) : Bool :=
  p.method != .pipeUpper && !p.cmp.holds p.lhs p.rhs

end Check
