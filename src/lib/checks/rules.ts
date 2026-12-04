// Rule identifiers and the inputs each reads, shared by the server and the screens
// (engine/src/lib.rs is authoritative).

import type { Database } from "../database.types";

export const RULES = ["duct_air_velocity_max", "pipe_water_velocity_max", "threshold"] as const;
export type RuleId = (typeof RULES)[number];

/**
 * Every rule the engine runs: the three a check can be set up with today, then the generic kinds
 * of R20 and the HVAC and smoke control rules of R24, R25, R27 and R29, which the engine and Lean
 * check but no screen sets up yet (their checks need list inputs and class scales in the
 * database, a later step).
 */
export const ENGINE_RULES = [
  ...RULES,
  "ratio_min",
  "ratio_max",
  "sum_balance",
  "supply_extract_overpressure",
  "supply_extract_underpressure",
  "fan_pressure_vs_network",
  "installed_power_vs_load",
  "stated_duct_velocity",
  "coil_power_consistency",
  "water_flow_consistency",
  "heat_recovery_efficiency",
  "classification_match",
] as const;
export type EngineRuleId = (typeof ENGINE_RULES)[number];

/** Fixed inputs of the rules of R20 to R29, in the order Lean receives them. */
export const FIXED_INPUTS: Partial<Record<EngineRuleId, readonly string[]>> = {
  ratio_min: ["numerator", "denominator"],
  ratio_max: ["numerator", "denominator"],
  sum_balance: ["total"],
  fan_pressure_vs_network: ["fan_available", "density"],
  stated_duct_velocity: ["flow", "area", "stated"],
  coil_power_consistency: [
    "flow",
    "density",
    "heat_capacity",
    "temperature_in",
    "temperature_out",
    "stated",
  ],
  water_flow_consistency: [
    "power",
    "density",
    "heat_capacity",
    "temperature_supply",
    "temperature_return",
    "stated",
  ],
  heat_recovery_efficiency: ["temperature_outdoor", "temperature_extract", "temperature_supply"],
};

/**
 * List inputs: prefix and fields of one item. An item with no field is named `prefix.N`, one
 * with fields `prefix.N.field`; items are numbered from 1 without gaps.
 */
export const LIST_INPUTS: Partial<Record<EngineRuleId, readonly [string, readonly string[]][]>> = {
  sum_balance: [["part", []]],
  supply_extract_overpressure: [
    ["supply", []],
    ["extract", []],
  ],
  supply_extract_underpressure: [
    ["supply", []],
    ["extract", []],
  ],
  installed_power_vs_load: [
    ["installed", []],
    ["load", []],
  ],
  fan_pressure_vs_network: [
    ["section", ["loss_per_m", "length"]],
    ["fitting", ["zeta", "velocity"]],
    ["component", []],
  ],
};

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
