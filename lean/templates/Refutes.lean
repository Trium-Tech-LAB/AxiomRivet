import Check.Rules
import CheckData

/-! Controlled template: the requirement does not hold. Only `CheckData` is generated. -/
open Check

theorem certificate_matches : CheckData.problem.certified = true := by decide
theorem requirement_fails : CheckData.problem.holds = false := by decide

#print axioms certificate_matches
#print axioms requirement_fails
