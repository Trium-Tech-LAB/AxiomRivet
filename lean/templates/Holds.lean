import Check.Rules
import CheckData

/-! Controlled template: the requirement holds. Only `CheckData` is generated. -/
open Check

theorem certificate_matches : CheckData.problem.certified = true := by decide
theorem requirement_holds : CheckData.problem.holds = true := by decide

#print axioms certificate_matches
#print axioms requirement_holds
