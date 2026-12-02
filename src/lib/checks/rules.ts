// Rule identifiers and the inputs each reads, shared by the server and the screens
// (engine/src/lib.rs is authoritative).

export const RULES = ["duct_air_velocity_max", "pipe_water_velocity_max", "threshold"] as const;
export type RuleId = (typeof RULES)[number];

export const RULE_INPUTS: Record<RuleId, readonly string[]> = {
  duct_air_velocity_max: ["flow", "area"],
  pipe_water_velocity_max: ["flow", "diameter"],
  threshold: ["value"],
};
