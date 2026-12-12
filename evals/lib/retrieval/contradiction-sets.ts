// The contradiction sets of the retrieval bench (evals/RETRIEVAL.md, sections 11 and 12). Each is
// a fabricated project of its own with its own freeze; a set read to design a change is a
// development set for that change, never its evidence. `v1` (section 11) measures the cap under
// the questions per passage; `v2` (section 12) the search option `piece_cap`.
import { join } from "node:path";
import * as V1 from "../../retrieval/contradictions/set.ts";
import * as V2 from "../../retrieval/contradictions-v2/set.ts";
import { EvalInputError } from "../norm.ts";
import { REPO_ROOT } from "../run.ts";

export type {
  ContradictionItem,
  CorpusPiece,
  Stratum,
} from "../../retrieval/contradictions/set.ts";

export type ContradictionSet = {
  name: "v1" | "v2";
  /** Folder of the set, relative to the repository. */
  folder: string;
  dir: string;
  /** The section of evals/RETRIEVAL.md that holds its rule, hashed into its freeze. */
  section: "11" | "12";
  author: string;
  items: readonly V1.ContradictionItem[];
  corpus: readonly V1.CorpusPiece[];
  strata: Record<V1.Stratum, number>;
};

const set = (
  name: ContradictionSet["name"],
  folder: string,
  section: ContradictionSet["section"],
  m: typeof V1 | typeof V2,
): ContradictionSet => ({
  name,
  folder,
  dir: join(REPO_ROOT, folder),
  section,
  author: m.AUTHOR,
  items: m.ITEMS,
  corpus: m.CORPUS,
  strata: m.STRATA,
});

export const CONTRADICTION_SETS: Record<ContradictionSet["name"], ContradictionSet> = {
  v1: set("v1", "evals/retrieval/contradictions", "11", V1),
  v2: set("v2", "evals/retrieval/contradictions-v2", "12", V2),
};

/** The set a command names with `--set`, `v1` when it names none. */
export function contradictionSet(name: string | undefined): ContradictionSet {
  const found = CONTRADICTION_SETS[(name ?? "v1") as ContradictionSet["name"]];
  if (!found) throw new EvalInputError(`--set: unknown set ${name} (v1, v2)`);
  return found;
}
