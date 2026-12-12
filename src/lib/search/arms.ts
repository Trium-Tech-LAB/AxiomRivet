import type { Database } from "../database.types";

/**
 * The arms of 1.11's search (docs/ROADMAP.md, "Reverse questions and the code-mode API"): the
 * trade glossary applied to the query (R115), the questions written per passage at indexing
 * (R116) and the reformulation of a question into variants (R117), and the per-piece cap of the
 * assistant's search (evals/RETRIEVAL.md, section 12). Each is switched on per deployment by a
 * server administrator; the glossary and the reformulation are on by default (maintainer's
 * decision after R118), the others off.
 */
export type SearchArm = Database["public"]["Enums"]["search_arm"];
export const SEARCH_ARMS = [
  "glossary",
  "reverse_questions",
  "reformulation",
  "piece_cap",
] as const satisfies readonly SearchArm[];

/** The arms built so far, in the order the settings screen lists them. */
export const BUILT_ARMS: readonly SearchArm[] = [
  "glossary",
  "reverse_questions",
  "reformulation",
  "piece_cap",
];

/** The arms a database search applies itself; the reformulation runs on the server (R117). */
export const databaseArms = (arms: readonly SearchArm[]): SearchArm[] =>
  arms.filter((arm) => arm !== "reformulation");
