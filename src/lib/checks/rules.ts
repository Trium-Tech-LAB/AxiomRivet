// Rule identifiers and the inputs each reads, shared by the server and the screens
// (engine/src/lib.rs is authoritative).

import type { Database } from "../database.types";

export const RULES = ["duct_air_velocity_max", "pipe_water_velocity_max", "threshold"] as const;
export type RuleId = (typeof RULES)[number];

/** States as displayed: the stored ones, plus the two of a fire safety rule not validated. */
export type DisplayedState =
  | Database["public"]["Enums"]["check_state"]
  | "not_shown_fire_safety"
  | "possible_gap";

export const RULE_INPUTS: Record<RuleId, readonly string[]> = {
  duct_air_velocity_max: ["flow", "area"],
  pipe_water_velocity_max: ["flow", "diameter"],
  threshold: ["value"],
};

/** A result as the database displays it (displayed_check_result): the single source of truth. */
type ResultRow = Database["public"]["Views"]["displayed_check_result"]["Row"];
type Shown = { num: string; den: string; decimal: string; unit: string };

/**
 * A stored result as the screens show it. The state is the displayed one: a fire safety rule that
 * is not validated never shows a result that finds no gap. `indicative` is true while the rule
 * version is not validated. The tolerance is the one of the requirement version the
 * run froze, as written in the threshold's unit; a version validated before tolerances existed
 * (step 31) has none, which is zero, as rule version 1 computed. The effective bound is the
 * engine's, present from rule version 2 on. Every other field is shown as stored.
 */
export function resultView(result: ResultRow) {
  const requirement = (result.snapshot as { requirement?: Record<string, unknown> } | null)
    ?.requirement;
  const engine = result.engine_output as { effective_bound?: Shown | null } | null;
  return {
    id: result.id,
    state: result.displayed_state as DisplayedState,
    indicative: result.indicative === true,
    validationStatus: result.validation_status,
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
