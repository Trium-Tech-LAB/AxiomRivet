// R118 (evals/RETRIEVAL.md, section 2.1): every bench passes the search arms itself, so that a
// switch left on in the deployment never moves its figures. `none` is the empty list.
import { SEARCH_ARMS, type SearchArm } from "../../src/lib/search/arms.ts";
import { EvalInputError } from "./norm.ts";

/** `none`, or arms separated by commas: glossary, reverse_questions, reformulation. */
export function parseArms(value: string | undefined): SearchArm[] {
  if (value === undefined || value === "none") return [];
  const arms = value.split(",").map((a) => a.trim());
  for (const arm of arms)
    if (!SEARCH_ARMS.includes(arm as SearchArm))
      throw new EvalInputError(`--arms: unknown arm ${arm} (none, ${SEARCH_ARMS.join(", ")})`);
  return [...new Set(arms as SearchArm[])];
}

export const armsLabel = (arms: readonly SearchArm[]) => (arms.length ? arms.join("+") : "none");
