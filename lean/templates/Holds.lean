import Check.Rules
import CheckData

/-! Controlled template: the requirement holds. Only `CheckData` is generated. -/
open Check

-- Lists of up to 100 items each need a deeper recursion than the default.
set_option maxRecDepth 100000 in
theorem certificate_matches : CheckData.problem.certified = true := by decide
-- Lists of up to 100 items each need a deeper recursion than the default.
set_option maxRecDepth 100000 in
theorem requirement_holds : CheckData.problem.holds = true := by decide

#print axioms certificate_matches
#print axioms requirement_holds
