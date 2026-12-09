// Rule identifiers and the inputs each reads, shared by the server and the screens
// (engine/src/lib.rs is authoritative).

import type { MessageKey } from "@/i18n";
import type { Database } from "../database.types";

/**
 * Every rule the engine runs (engine/src/lib.rs and engine/src/kinds.rs): the first three rules,
 * then the generic kinds of R20, the HVAC and smoke control rules of R24, R25, R27 and R29
 * (docs/RULES-HVAC.md), and the electrical power rules of R50 onwards (docs/RULES-CFO.md).
 */
/** Components of a required class the engine compares (MAX_CLASS_COMPONENTS, engine/src/kinds.rs). */
export const MAX_CLASS_COMPONENTS = 6;

export const ENGINE_RULES = [
  "duct_air_velocity_max",
  "pipe_water_velocity_max",
  "threshold",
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
  "power_balance",
  "device_rating_vs_design_current",
  "permissible_current_vs_device",
  "voltage_drop",
  "breaking_capacity_vs_short_circuit",
  "breaking_capacity_vs_impedance",
  "sound_level_sum",
  "sound_room_level",
  "sound_attenuation_chain",
  "friction_loss_consistency",
  "heat_loss_consistency",
  "power_budget",
  "battery_autonomy",
  "loop_capacity",
  "sprinkler_design_flow",
  "head_discharge",
  "sprinkler_pressure_vs_path",
  "hazen_williams_consistency",
  "water_supply_vs_demand",
  "tank_volume",
  "transported_power_vs_emitters",
  "pump_pressure_vs_network",
  "expansion_vessel",
  "domestic_simultaneity",
  "gravity_flow",
  "insulation_heat_loss_consistency",
  // R108 to R114, the calculation models after the 1.7 audit (R107 is `ratio_max`).
  "coil_enthalpy_consistency",
  "cumulated_voltage_drop",
  "valve_pressure_drop_consistency",
  "sprinkler_heads_flow",
  "nr_band_limit",
  "conductor_thermal_withstand",
  "conductor_section_vs_table",
] as const;
export type EngineRuleId = (typeof ENGINE_RULES)[number];

/**
 * Smoke control (R27): the engine rule each one runs. They are rules of their own in the
 * validation catalog, fire safety subjects, so that their results show only possible gaps until
 * a fire safety validator validates them (R5a); the database maps them the same way
 * (public.engine_rule).
 */
export const SMOKE_RULES = {
  smoke_threshold: "threshold",
  smoke_ratio_min: "ratio_min",
  smoke_ratio_max: "ratio_max",
  smoke_opening_velocity: "duct_air_velocity_max",
  smoke_class_match: "classification_match",
} as const satisfies Record<string, EngineRuleId>;
export type SmokeRuleId = keyof typeof SMOKE_RULES;

/**
 * Emergency lighting (R54, maintainer's decision of 2026-12-07): a stated emergency illuminance is
 * checked with `threshold` under a fire safety subject of its own, so that its results show only
 * possible gaps until a fire safety validator validates it. The database maps it the same way
 * (public.engine_rule) and requires it on an emergency lighting requirement.
 */
export const EMERGENCY_LIGHTING_RULES = {
  emergency_illuminance: "threshold",
} as const satisfies Record<string, EngineRuleId>;
export type EmergencyLightingRuleId = keyof typeof EMERGENCY_LIGHTING_RULES;

/**
 * A sprinkler or low-current work package is fire safety as a whole (review of 1.5, 2026-12-08):
 * its checks run the generic rules under fire safety subjects of their own, so that a design
 * density, a design area or a duration checked there shows only possible gaps until validated.
 * The database rewrites a generic rule into its alias there and refuses any other rule that is
 * not a fire safety one (public.fire_safety_alias, migration 20270116100700).
 */
export const FIRE_SAFETY_ALIASES = {
  fire_safety_threshold: "threshold",
  fire_safety_ratio_min: "ratio_min",
  fire_safety_ratio_max: "ratio_max",
  fire_safety_sum_balance: "sum_balance",
  fire_safety_class_match: "classification_match",
  fire_safety_pipe_velocity: "pipe_water_velocity_max",
  fire_safety_duct_air_velocity_max: "duct_air_velocity_max",
  fire_safety_supply_extract_overpressure: "supply_extract_overpressure",
  fire_safety_supply_extract_underpressure: "supply_extract_underpressure",
  fire_safety_fan_pressure_vs_network: "fan_pressure_vs_network",
  fire_safety_installed_power_vs_load: "installed_power_vs_load",
  fire_safety_stated_duct_velocity: "stated_duct_velocity",
  fire_safety_coil_power_consistency: "coil_power_consistency",
  fire_safety_water_flow_consistency: "water_flow_consistency",
  fire_safety_heat_recovery_efficiency: "heat_recovery_efficiency",
  fire_safety_power_balance: "power_balance",
  fire_safety_device_rating_vs_design_current: "device_rating_vs_design_current",
  fire_safety_permissible_current_vs_device: "permissible_current_vs_device",
  fire_safety_voltage_drop: "voltage_drop",
  fire_safety_breaking_capacity_vs_short_circuit: "breaking_capacity_vs_short_circuit",
  fire_safety_breaking_capacity_vs_impedance: "breaking_capacity_vs_impedance",
  fire_safety_sound_level_sum: "sound_level_sum",
  fire_safety_sound_room_level: "sound_room_level",
  fire_safety_sound_attenuation_chain: "sound_attenuation_chain",
  fire_safety_friction_loss_consistency: "friction_loss_consistency",
  fire_safety_heat_loss_consistency: "heat_loss_consistency",
  fire_safety_transported_power_vs_emitters: "transported_power_vs_emitters",
  fire_safety_pump_pressure_vs_network: "pump_pressure_vs_network",
  fire_safety_expansion_vessel: "expansion_vessel",
  fire_safety_domestic_simultaneity: "domestic_simultaneity",
  fire_safety_gravity_flow: "gravity_flow",
  fire_safety_insulation_heat_loss_consistency: "insulation_heat_loss_consistency",
  fire_safety_coil_enthalpy_consistency: "coil_enthalpy_consistency",
  fire_safety_cumulated_voltage_drop: "cumulated_voltage_drop",
  fire_safety_valve_pressure_drop_consistency: "valve_pressure_drop_consistency",
  fire_safety_nr_band_limit: "nr_band_limit",
  fire_safety_conductor_thermal_withstand: "conductor_thermal_withstand",
  fire_safety_conductor_section_vs_table: "conductor_section_vs_table",
} as const satisfies Record<string, EngineRuleId>;
export type FireSafetyAliasId = keyof typeof FIRE_SAFETY_ALIASES;

/** The rules a check can be set up with, as the screen groups them (by trade). */
export const RULE_GROUPS = {
  general: ["threshold", "duct_air_velocity_max", "pipe_water_velocity_max"],
  hvac: [
    "ratio_min",
    "ratio_max",
    "sum_balance",
    "supply_extract_overpressure",
    "supply_extract_underpressure",
    "fan_pressure_vs_network",
    "stated_duct_velocity",
    "coil_power_consistency",
    "heat_recovery_efficiency",
    "installed_power_vs_load",
    "water_flow_consistency",
    "classification_match",
    "sound_level_sum",
    "sound_room_level",
    "sound_attenuation_chain",
    "friction_loss_consistency",
    "heat_loss_consistency",
    "coil_enthalpy_consistency",
    "nr_band_limit",
  ],
  smoke_control: [
    "smoke_threshold",
    "smoke_ratio_min",
    "smoke_ratio_max",
    "smoke_opening_velocity",
    "smoke_class_match",
  ],
  electrical_power: [
    "power_balance",
    "device_rating_vs_design_current",
    "permissible_current_vs_device",
    "voltage_drop",
    "breaking_capacity_vs_short_circuit",
    "breaking_capacity_vs_impedance",
    "emergency_illuminance",
    "cumulated_voltage_drop",
    "conductor_thermal_withstand",
    "conductor_section_vs_table",
  ],
  low_current: ["power_budget", "battery_autonomy", "loop_capacity"],
  sprinkler: [
    "sprinkler_design_flow",
    "head_discharge",
    "sprinkler_pressure_vs_path",
    "hazen_williams_consistency",
    "water_supply_vs_demand",
    "tank_volume",
    "sprinkler_heads_flow",
  ],
  // R72 to R77 (docs/RULES-PIPING.md): piping is not fire safety. The water velocity, the water
  // friction of R25a and the generic rules serve it from their own groups.
  piping: [
    "transported_power_vs_emitters",
    "pump_pressure_vs_network",
    "expansion_vessel",
    "domestic_simultaneity",
    "gravity_flow",
    "insulation_heat_loss_consistency",
    "valve_pressure_drop_consistency",
  ],
  fire_safety: [
    "fire_safety_threshold",
    "fire_safety_ratio_min",
    "fire_safety_ratio_max",
    "fire_safety_sum_balance",
    "fire_safety_class_match",
    "fire_safety_pipe_velocity",
    "fire_safety_duct_air_velocity_max",
    "fire_safety_supply_extract_overpressure",
    "fire_safety_supply_extract_underpressure",
    "fire_safety_fan_pressure_vs_network",
    "fire_safety_installed_power_vs_load",
    "fire_safety_stated_duct_velocity",
    "fire_safety_coil_power_consistency",
    "fire_safety_water_flow_consistency",
    "fire_safety_heat_recovery_efficiency",
    "fire_safety_power_balance",
    "fire_safety_device_rating_vs_design_current",
    "fire_safety_permissible_current_vs_device",
    "fire_safety_voltage_drop",
    "fire_safety_breaking_capacity_vs_short_circuit",
    "fire_safety_breaking_capacity_vs_impedance",
    "fire_safety_sound_level_sum",
    "fire_safety_sound_room_level",
    "fire_safety_sound_attenuation_chain",
    "fire_safety_friction_loss_consistency",
    "fire_safety_heat_loss_consistency",
    "fire_safety_transported_power_vs_emitters",
    "fire_safety_pump_pressure_vs_network",
    "fire_safety_expansion_vessel",
    "fire_safety_domestic_simultaneity",
    "fire_safety_gravity_flow",
    "fire_safety_insulation_heat_loss_consistency",
    "fire_safety_coil_enthalpy_consistency",
    "fire_safety_cumulated_voltage_drop",
    "fire_safety_valve_pressure_drop_consistency",
    "fire_safety_nr_band_limit",
    "fire_safety_conductor_thermal_withstand",
    "fire_safety_conductor_section_vs_table",
  ],
} as const satisfies Record<
  string,
  readonly (EngineRuleId | SmokeRuleId | EmergencyLightingRuleId | FireSafetyAliasId)[]
>;

export const RULES = [
  ...RULE_GROUPS.general,
  ...RULE_GROUPS.hvac,
  ...RULE_GROUPS.smoke_control,
  ...RULE_GROUPS.electrical_power,
  ...RULE_GROUPS.low_current,
  ...RULE_GROUPS.sprinkler,
  ...RULE_GROUPS.piping,
  ...RULE_GROUPS.fire_safety,
] as const;
export type RuleId = (typeof RULES)[number];

export const isSmokeRule = (rule: RuleId): rule is SmokeRuleId => rule in SMOKE_RULES;
export const isEmergencyLightingRule = (rule: RuleId): rule is EmergencyLightingRuleId =>
  rule in EMERGENCY_LIGHTING_RULES;
export const isFireSafetyAlias = (rule: RuleId): rule is FireSafetyAliasId =>
  rule in FIRE_SAFETY_ALIASES;
/**
 * Low-current rules (R58 to R60) are fire safety subjects, the most cautious choice: the same rule
 * checks a fire alarm panel's battery or loop, a safety power supply and a PoE switch.
 */
const LOW_CURRENT_FIRE_SAFETY: ReadonlySet<RuleId> = new Set(RULE_GROUPS.low_current);
/** Sprinkler rules (R65 to R67) are fire safety subjects too: a sprinkler rule is a fire safety rule. */
const SPRINKLER_FIRE_SAFETY: ReadonlySet<RuleId> = new Set(RULE_GROUPS.sprinkler);
/** A fire safety rule: its results show only possible gaps until validated (smoke control, R54). */
export const isFireSafetyRule = (rule: RuleId) =>
  isSmokeRule(rule) ||
  isEmergencyLightingRule(rule) ||
  isFireSafetyAlias(rule) ||
  LOW_CURRENT_FIRE_SAFETY.has(rule) ||
  SPRINKLER_FIRE_SAFETY.has(rule);
export const engineRuleOf = (rule: RuleId): EngineRuleId =>
  isSmokeRule(rule)
    ? SMOKE_RULES[rule]
    : isEmergencyLightingRule(rule)
      ? EMERGENCY_LIGHTING_RULES[rule]
      : isFireSafetyAlias(rule)
        ? FIRE_SAFETY_ALIASES[rule]
        : rule;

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
  power_balance: ["power_factor"],
  device_rating_vs_design_current: ["device_rating", "design_current"],
  permissible_current_vs_device: ["tabulated_current", "device_rating", "device_factor"],
  voltage_drop: [
    "phase_factor",
    "current",
    "length",
    "cross_section",
    "resistivity",
    "reactance",
    "power_factor",
    "phase_to_neutral_voltage",
    "line_voltage",
  ],
  breaking_capacity_vs_short_circuit: ["breaking_capacity", "short_circuit_current"],
  breaking_capacity_vs_impedance: [
    "breaking_capacity",
    "voltage",
    "loop_resistance",
    "loop_reactance",
  ],
  sound_room_level: ["directivity", "distance", "room_constant"],
  sound_attenuation_chain: ["source_level"],
  heat_loss_consistency: [
    "temperature_inside",
    "temperature_outside",
    "air_flow",
    "air_heat_capacity",
    "stated",
  ],
  friction_loss_consistency: [
    "velocity",
    "diameter",
    "roughness",
    "viscosity",
    "density",
    "stated",
    "laminar_limit",
  ],
  power_budget: ["budget"],
  battery_autonomy: ["capacity"],
  loop_capacity: ["capacity"],
  sprinkler_design_flow: ["design_flow"],
  head_discharge: ["k_factor", "pressure"],
  sprinkler_pressure_vs_path: ["available_pressure", "density"],
  hazen_williams_consistency: ["flow", "diameter", "coefficient", "stated"],
  water_supply_vs_demand: ["supply_pressure", "demand_pressure"],
  tank_volume: ["tank_volume", "flow", "duration"],
  transported_power_vs_emitters: ["flow", "density", "heat_capacity", "temperature_difference"],
  pump_pressure_vs_network: ["pump_available", "density"],
  expansion_vessel: [
    "vessel_volume",
    "water_volume",
    "expansion",
    "initial_pressure",
    "final_pressure",
    "atmospheric_pressure",
  ],
  domestic_simultaneity: ["design_flow", "coefficient", "count"],
  gravity_flow: ["flow", "strickler", "wetted_area", "hydraulic_radius", "slope"],
  insulation_heat_loss_consistency: [
    "conductivity",
    "temperature_difference",
    "outer_diameter",
    "inner_diameter",
    "stated",
    // R106: optional, the sixth fixed input when given.
    "surface_coefficient",
  ],
  coil_enthalpy_consistency: ["flow", "density", "enthalpy_in", "enthalpy_out", "stated"],
  valve_pressure_drop_consistency: ["flow", "kv", "stated"],
  sprinkler_heads_flow: ["design_flow"],
  conductor_thermal_withstand: [
    "adiabatic_factor",
    "cross_section",
    "fault_current",
    "breaking_time",
    "let_through_energy",
  ],
  conductor_section_vs_table: ["cross_section", "minimum_section"],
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
  classification_match: [["stated_class", []]],
  power_balance: [
    ["source", []],
    ["consumer", ["power", "utilisation", "simultaneity"]],
  ],
  permissible_current_vs_device: [["correction", []]],
  breaking_capacity_vs_impedance: [["factor", []]],
  sound_level_sum: [["band", ["level", "weighting"]]],
  sound_room_level: [["band", ["level", "weighting"]]],
  sound_attenuation_chain: [["attenuation", []]],
  // R106: each with the temperature on its far side, optional.
  heat_loss_consistency: [
    ["wall", ["transmittance", "area", "temperature_beyond"]],
    ["bridge", ["transmittance", "length", "temperature_beyond"]],
  ],
  power_budget: [["device", ["consumption", "count"]]],
  battery_autonomy: [["load", ["current", "duration"]]],
  loop_capacity: [["device", []]],
  sprinkler_design_flow: [
    ["design_area", ["density", "area"]],
    ["allowance", []],
  ],
  sprinkler_pressure_vs_path: [
    ["section", ["loss_per_m", "length"]],
    ["fitting", ["zeta", "velocity"]],
    ["component", []],
  ],
  pump_pressure_vs_network: [
    ["section", ["loss_per_m", "length"]],
    ["fitting", ["zeta", "velocity"]],
    ["component", []],
  ],
  transported_power_vs_emitters: [["emitter", []]],
  // R106: groups of identical outlets, a base flow and a number each.
  domestic_simultaneity: [
    ["outlet", []],
    ["group", ["flow", "outlets"]],
  ],
  // R109: the drop of each section from the origin.
  cumulated_voltage_drop: [["section", []]],
  // R111: groups of heads in operation, and the allowances of R65.
  sprinkler_heads_flow: [
    ["head_group", ["flow", "heads"]],
    ["allowance", []],
  ],
  // R112: each band's level and the curve's limit for it.
  nr_band_limit: [["band", ["level", "limit"]]],
};

/**
 * The single inputs a check of each rule requires, in the order the database snapshot lists them
 * (public.rule_inputs), and the ones it reads when present (public.rule_optional_inputs).
 */
const REQUIRED_INPUTS: Record<EngineRuleId, readonly string[]> = {
  duct_air_velocity_max: ["flow", "area"],
  pipe_water_velocity_max: ["flow", "diameter"],
  threshold: ["value"],
  ratio_min: ["numerator", "denominator"],
  ratio_max: ["numerator", "denominator"],
  sum_balance: ["total"],
  supply_extract_overpressure: [],
  supply_extract_underpressure: [],
  fan_pressure_vs_network: ["fan_available"],
  installed_power_vs_load: [],
  stated_duct_velocity: FIXED_INPUTS.stated_duct_velocity ?? [],
  coil_power_consistency: FIXED_INPUTS.coil_power_consistency ?? [],
  water_flow_consistency: FIXED_INPUTS.water_flow_consistency ?? [],
  heat_recovery_efficiency: FIXED_INPUTS.heat_recovery_efficiency ?? [],
  classification_match: [],
  power_balance: [],
  device_rating_vs_design_current: ["device_rating", "design_current"],
  permissible_current_vs_device: ["tabulated_current", "device_rating"],
  voltage_drop: [
    "phase_factor",
    "current",
    "length",
    "cross_section",
    "resistivity",
    "reactance",
    "power_factor",
  ],
  breaking_capacity_vs_short_circuit: ["breaking_capacity", "short_circuit_current"],
  breaking_capacity_vs_impedance: [
    "breaking_capacity",
    "voltage",
    "loop_resistance",
    "loop_reactance",
  ],
  sound_level_sum: [],
  sound_room_level: ["directivity", "distance", "room_constant"],
  sound_attenuation_chain: ["source_level"],
  friction_loss_consistency: FIXED_INPUTS.friction_loss_consistency ?? [],
  heat_loss_consistency: ["temperature_inside", "temperature_outside", "stated"],
  power_budget: ["budget"],
  battery_autonomy: ["capacity"],
  loop_capacity: ["capacity"],
  sprinkler_design_flow: ["design_flow"],
  head_discharge: ["k_factor", "pressure"],
  sprinkler_pressure_vs_path: ["available_pressure"],
  hazen_williams_consistency: FIXED_INPUTS.hazen_williams_consistency ?? [],
  water_supply_vs_demand: ["supply_pressure", "demand_pressure"],
  tank_volume: ["tank_volume", "flow", "duration"],
  transported_power_vs_emitters: FIXED_INPUTS.transported_power_vs_emitters ?? [],
  pump_pressure_vs_network: ["pump_available"],
  expansion_vessel: FIXED_INPUTS.expansion_vessel ?? [],
  domestic_simultaneity: FIXED_INPUTS.domestic_simultaneity ?? [],
  gravity_flow: FIXED_INPUTS.gravity_flow ?? [],
  insulation_heat_loss_consistency: [
    "conductivity",
    "temperature_difference",
    "outer_diameter",
    "inner_diameter",
    "stated",
  ],
  coil_enthalpy_consistency: FIXED_INPUTS.coil_enthalpy_consistency ?? [],
  cumulated_voltage_drop: [],
  valve_pressure_drop_consistency: FIXED_INPUTS.valve_pressure_drop_consistency ?? [],
  sprinkler_heads_flow: ["design_flow"],
  nr_band_limit: [],
  conductor_thermal_withstand: ["adiabatic_factor", "cross_section"],
  conductor_section_vs_table: ["cross_section", "minimum_section"],
};
const OPTIONAL_INPUTS: Partial<Record<EngineRuleId, readonly string[]>> = {
  fan_pressure_vs_network: ["density"],
  sprinkler_pressure_vs_path: ["density"],
  power_balance: ["power_factor"],
  permissible_current_vs_device: ["device_factor"],
  // Exactly one of the two: the engine refuses none and both (version 2).
  voltage_drop: ["phase_to_neutral_voltage", "line_voltage"],
  heat_loss_consistency: ["air_flow", "air_heat_capacity"],
  pump_pressure_vs_network: ["density"],
  // R106: the outer surface coefficient of an insulated pipe.
  insulation_heat_loss_consistency: ["surface_coefficient"],
  // R113: the let-through energy, or the fault current and the breaking time.
  conductor_thermal_withstand: ["let_through_energy", "fault_current", "breaking_time"],
};

/** Optional single inputs of which exactly one is given: shown as such, not as optional. */
const ONE_OF_INPUTS: Partial<Record<EngineRuleId, readonly string[]>> = {
  voltage_drop: ["phase_to_neutral_voltage", "line_voltage"],
};

/** What a check of a rule reads: single inputs, then lists. */
export function ruleInputs(rule: RuleId) {
  const engine = engineRuleOf(rule);
  return {
    required: REQUIRED_INPUTS[engine],
    optional: OPTIONAL_INPUTS[engine] ?? [],
    oneOf: ONE_OF_INPUTS[engine] ?? [],
    lists: (LIST_INPUTS[engine] ?? []).map(([prefix, fields]) => ({ prefix, fields })),
  };
}

/** Every input name, for the catalogs: single inputs and list prefixes and fields. */
export const INPUT_NAMES = [
  "flow",
  "area",
  "diameter",
  "value",
  "numerator",
  "denominator",
  "total",
  "part",
  "supply",
  "extract",
  "installed",
  "load",
  "fan_available",
  "density",
  "section",
  "loss_per_m",
  "length",
  "fitting",
  "zeta",
  "velocity",
  "component",
  "stated",
  "heat_capacity",
  "temperature_in",
  "temperature_out",
  "power",
  "temperature_supply",
  "temperature_return",
  "temperature_outdoor",
  "temperature_extract",
  "stated_class",
  "source",
  "consumer",
  "utilisation",
  "simultaneity",
  "power_factor",
  "device_rating",
  "design_current",
  "tabulated_current",
  "correction",
  "device_factor",
  "phase_factor",
  "current",
  "cross_section",
  "resistivity",
  "reactance",
  "voltage",
  "phase_to_neutral_voltage",
  "line_voltage",
  "breaking_capacity",
  "short_circuit_current",
  "loop_resistance",
  "loop_reactance",
  "factor",
  "band",
  "level",
  "weighting",
  "directivity",
  "distance",
  "room_constant",
  "source_level",
  "attenuation",
  "roughness",
  "viscosity",
  "laminar_limit",
  "temperature_inside",
  "temperature_outside",
  "air_flow",
  "air_heat_capacity",
  "wall",
  "bridge",
  "transmittance",
  "budget",
  "device",
  "consumption",
  "count",
  "capacity",
  "duration",
  "design_flow",
  "design_area",
  "allowance",
  "k_factor",
  "pressure",
  "available_pressure",
  "coefficient",
  "supply_pressure",
  "demand_pressure",
  "tank_volume",
  "pump_available",
  "temperature_difference",
  "emitter",
  "vessel_volume",
  "water_volume",
  "expansion",
  "initial_pressure",
  "final_pressure",
  "atmospheric_pressure",
  "outlet",
  "strickler",
  "wetted_area",
  "hydraulic_radius",
  "slope",
  "conductivity",
  "outer_diameter",
  "inner_diameter",
  "surface_coefficient",
  "temperature_beyond",
  "group",
  "outlets",
  "enthalpy_in",
  "enthalpy_out",
  "kv",
  "head_group",
  "heads",
  "limit",
  "adiabatic_factor",
  "fault_current",
  "breaking_time",
  "let_through_energy",
  "minimum_section",
] as const;
export type InputName = (typeof INPUT_NAMES)[number];

/** An input name as shown: "Duct section 2 · Length", "Supply flow 3", "Flow". */
export function inputLabel(
  tr: (key: MessageKey, vars?: Record<string, string | number>) => string,
  name: string,
) {
  const { base, item, field } = parseInputName(name);
  const label = tr(`checks.inputs.${base as InputName}`);
  const numbered = item === null ? label : tr("checks.item", { name: label, n: item });
  return field ? `${numbered} \u00b7 ${tr(`checks.inputs.${field as InputName}`)}` : numbered;
}

/** An input name as stored (`supply.2`, `section.1.length`), read back as its parts. */
export function parseInputName(name: string): {
  base: string;
  item: number | null;
  field: string | null;
} {
  const [base = name, item, field] = name.split(".");
  return { base, item: item ? Number(item) : null, field: field ?? null };
}

/** States as displayed: the stored ones, plus the two of a fire safety rule not validated. */
export type DisplayedState =
  | Database["public"]["Enums"]["check_state"]
  | "not_shown_fire_safety"
  | "possible_gap";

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
  const engine = result.engine_output as {
    effective_bound?: Shown | null;
    computed?: Shown | null;
    ranks?: [number, number][] | null;
  } | null;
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
    /** A consistency rule: the value recomputed from the note's own inputs. */
    computed: engine?.computed ?? null,
    /** A class: the stated and the required rank of each component. */
    ranks: engine?.ranks ?? null,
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

/**
 * The inputs the engine reads as a pure number (`Dimension::Ratio`), which a value written
 * without a unit in a calculation note may fill, entered with the unit `1`. The same pattern as
 * `public.pure_number_input_pattern()` (migration 20270116100200); a unit test compares both with
 * the engine's sources.
 */
export const PURE_NUMBER_INPUT =
  /^(coefficient|power_factor|phase_factor|device_factor|laminar_limit|directivity|expansion|strickler|fitting\.[1-9][0-9]*\.zeta|consumer\.[1-9][0-9]*\.(utilisation|simultaneity)|correction\.[1-9][0-9]*|factor\.[1-9][0-9]*)$/;
