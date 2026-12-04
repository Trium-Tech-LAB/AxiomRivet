// Rule identifiers and the inputs each reads, shared by the server and the screens
// (engine/src/lib.rs is authoritative).

import type { Database } from "../database.types";

export const RULES = ["duct_air_velocity_max", "pipe_water_velocity_max", "threshold"] as const;
export type RuleId = (typeof RULES)[number];

export const RULE_INPUTS: Record<RuleId, readonly string[]> = {
  duct_air_velocity_max: ["flow", "area"],
  pipe_water_velocity_max: ["flow", "diameter"],
  threshold: ["value"],
};

type ResultRow = Database["public"]["Views"]["current_check_result"]["Row"];
type Shown = { num: string; den: string; decimal: string; unit: string };

/**
 * A stored result as the screens show it. The tolerance is the one of the requirement version the
 * run froze, as written in the threshold's unit; a version validated before tolerances existed
 * (step 31) has none, which is zero, as rule version 1 computed. The effective bound is the
 * engine's, present from rule version 2 on. Every other field is shown as stored.
 */
export function resultView(result: ResultRow) {
  const requirement = (result.snapshot as { requirement?: Record<string, unknown> } | null)
    ?.requirement;
  const engine = result.engine_output as { effective_bound?: Shown | null } | null;
  return {
    state: result.state,
    reason: result.reason,
    assurance: result.assurance,
    valueNum: result.value_num,
    valueDen: result.value_den,
    valueDecimal: result.value_decimal,
    unit: result.unit,
    ruleVersion: result.rule_version,
    tolerance:
      typeof requirement?.threshold === "string"
        ? {
            value: typeof requirement.tolerance === "string" ? requirement.tolerance : "0",
            unit: String(requirement.unit ?? ""),
          }
        : null,
    effectiveBound: engine?.effective_bound ?? null,
    certificate: result.certificate as { comparator: string; lhs: string; rhs: string } | null,
    proof: result.proof as {
      status: string;
      reason: string | null;
      toolchain: string | null;
    } | null,
    snapshotDigest: result.snapshot_digest,
    createdAt: result.created_at,
  };
}
