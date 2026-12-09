// R19a (maintainer, 2026-12-07): every rule end to end, as a person runs it. A fabricated
// calculation note is generated in memory, imported, read; the simulated model proposes its values
// (LLM_PROVIDER=simulated: the pipeline, not a model, is measured); a person validates them,
// opens a check from the first value and fills every other input from the other values of the
// note; the check runs through the engine and Lean. Every value is fabricated; the expected states
// were worked out by hand (docs/RULES-HVAC.md and docs/RULES-CFO.md give each rule's A and B).
import { beforeAll, describe, expect, it } from "vitest";
import { proposeNoteInventory } from "@/lib/calc-note/propose.server";
import type { RuleId } from "@/lib/checks/rules";
import { runCheck } from "@/lib/checks/run.server";
import type { Database } from "@/lib/database.types";
import { importExecutionFile } from "@/lib/execution/import.server";
import { SimulatedModel } from "@/lib/llm";
import { noteDocx as docx } from "../fixtures/note-docx";
import { ok, projectWithAirVelocity } from "./checks-setup";
import { type Db, newUser, serviceClient } from "./helpers";
import { event, must, newEntry } from "./register-setup";

type Quantity = {
  kind: Database["public"]["Enums"]["quantity_kind"];
  comparator: "le" | "lt" | "ge" | "gt";
  threshold: string;
  unit: string;
};
/** Input name to [value as written, unit as written]; "" for a pure number written bare. */
type Inputs = Record<string, [string, string]>;
type Case = {
  rule: RuleId;
  trade: "hvac" | "electrical_power" | "low_current" | "sprinkler" | "piping";
  quantity: Quantity;
  inputs: Inputs;
  /** As displayed: a fire safety rule not validated shows only possible gaps (R58 to R67). */
  expected: "satisfied" | "violated" | "possible_gap" | "not_shown_fire_safety" | "not_verifiable";
  /** A result left to a person: the reason, and no proof (R66, a deviation too close). */
  reason?: string;
};

const R = (
  kind: Quantity["kind"],
  comparator: Quantity["comparator"],
  threshold: string,
  unit: string,
) => ({
  kind,
  comparator,
  threshold,
  unit,
});

// The satisfied sets of tests/db/hvac-rules.test.ts and tests/db/electrical-rules.test.ts, and a
// violated one for the rules those files prove only one way through a note.
const CASES: Case[] = [
  {
    rule: "threshold",
    trade: "hvac",
    quantity: R("velocity", "le", "3", "m/s"),
    inputs: { value: ["3,5", "m/s"] },
    expected: "violated",
  },
  {
    rule: "duct_air_velocity_max",
    trade: "hvac",
    quantity: R("velocity", "le", "4", "m/s"),
    inputs: { flow: ["3600", "m³/h"], area: ["0,25", "m²"] },
    expected: "satisfied",
  },
  {
    rule: "pipe_water_velocity_max",
    trade: "hvac",
    quantity: R("velocity", "ge", "0,5", "m/s"),
    inputs: { flow: ["3,6", "m³/h"], diameter: ["40", "mm"] },
    expected: "satisfied",
  },
  {
    rule: "ratio_min",
    trade: "hvac",
    quantity: R("flow_per_occupant", "ge", "25", "m3/h/pers"),
    inputs: { numerator: ["750", "m³/h"], denominator: ["30", "pers"] },
    expected: "satisfied",
  },
  {
    rule: "ratio_max",
    trade: "hvac",
    quantity: R("ratio", "le", "120", "%"),
    inputs: { numerator: ["1210", "m³/h"], denominator: ["1000", "m³/h"] },
    expected: "violated",
  },
  {
    rule: "sum_balance",
    trade: "hvac",
    quantity: R("volume_flow", "le", "50", "m3/h"),
    inputs: { total: ["1000", "m³/h"], "part.1": ["400", "m³/h"], "part.2": ["560", "m³/h"] },
    expected: "satisfied",
  },
  {
    rule: "supply_extract_overpressure",
    trade: "hvac",
    quantity: R("ratio", "ge", "10", "%"),
    inputs: {
      "supply.1": ["600", "m³/h"],
      "supply.2": ["490", "m³/h"],
      "extract.1": ["1000", "m³/h"],
    },
    expected: "violated",
  },
  {
    rule: "supply_extract_underpressure",
    trade: "hvac",
    quantity: R("ratio", "ge", "10", "%"),
    inputs: { "extract.1": ["1100", "m³/h"], "supply.1": ["1000", "m³/h"] },
    expected: "satisfied",
  },
  {
    rule: "installed_power_vs_load",
    trade: "hvac",
    quantity: R("ratio", "ge", "10", "%"),
    inputs: { "installed.1": ["1100", "W"], "load.1": ["600", "W"], "load.2": ["400", "W"] },
    expected: "satisfied",
  },
  {
    rule: "fan_pressure_vs_network",
    trade: "hvac",
    quantity: R("pressure", "ge", "50", "Pa"),
    inputs: {
      fan_available: ["400", "Pa"],
      density: ["1,2", "kg/m³"],
      "section.1.loss_per_m": ["2", "Pa/m"],
      "section.1.length": ["50", "m"],
      "fitting.1.zeta": ["50", "%"],
      "fitting.1.velocity": ["4", "m/s"],
      "component.1": ["245,2", "Pa"],
    },
    expected: "satisfied",
  },
  {
    rule: "stated_duct_velocity",
    trade: "hvac",
    quantity: R("ratio", "le", "5", "%"),
    inputs: { flow: ["3600", "m³/h"], area: ["0,25", "m²"], stated: ["4,3", "m/s"] },
    expected: "violated",
  },
  {
    rule: "coil_power_consistency",
    trade: "hvac",
    quantity: R("ratio", "le", "5", "%"),
    inputs: {
      flow: ["3600", "m³/h"],
      density: ["1,2", "kg/m³"],
      heat_capacity: ["1000", "J/(kg.K)"],
      temperature_in: ["10", "°C"],
      temperature_out: ["20", "°C"],
      stated: ["12,6", "kW"],
    },
    expected: "satisfied",
  },
  {
    rule: "water_flow_consistency",
    trade: "hvac",
    quantity: R("ratio", "le", "5", "%"),
    inputs: {
      power: ["10", "kW"],
      density: ["1000", "kg/m³"],
      heat_capacity: ["4000", "J/(kg.K)"],
      temperature_supply: ["45", "°C"],
      temperature_return: ["40", "°C"],
      stated: ["1,9", "m³/h"],
    },
    expected: "violated",
  },
  {
    rule: "heat_recovery_efficiency",
    trade: "hvac",
    quantity: R("ratio", "ge", "75", "%"),
    inputs: {
      temperature_outdoor: ["−5", "°C"],
      temperature_extract: ["20", "°C"],
      temperature_supply: ["13,75", "°C"],
    },
    expected: "satisfied",
  },
  {
    rule: "power_balance",
    trade: "electrical_power",
    quantity: R("ratio", "ge", "20", "%"),
    inputs: {
      "source.1": ["400", "kVA"],
      "consumer.1.power": ["200", "kW"],
      "consumer.1.utilisation": ["80", "%"],
      "consumer.1.simultaneity": ["90", "%"],
      "consumer.2.power": ["150", "kW"],
      "consumer.2.utilisation": ["100", "%"],
      "consumer.2.simultaneity": ["60", "%"],
      power_factor: ["80", "%"],
    },
    expected: "satisfied",
  },
  {
    rule: "device_rating_vs_design_current",
    trade: "electrical_power",
    quantity: R("ratio", "ge", "25", "%"),
    inputs: { device_rating: ["63", "A"], design_current: ["52", "A"] },
    expected: "violated",
  },
  {
    rule: "permissible_current_vs_device",
    trade: "electrical_power",
    quantity: R("current", "ge", "0", "A"),
    inputs: {
      tabulated_current: ["100", "A"],
      "correction.1": ["91", "%"],
      "correction.2": ["80", "%"],
      device_rating: ["63", "A"],
    },
    expected: "satisfied",
  },
  {
    rule: "voltage_drop",
    trade: "electrical_power",
    quantity: R("ratio", "le", "1,7", "%"),
    inputs: {
      phase_factor: ["100", "%"],
      current: ["100", "A"],
      length: ["50", "m"],
      cross_section: ["25", "mm²"],
      resistivity: ["0,0225", "Ω.mm²/m"],
      reactance: ["0,08", "mΩ/m"],
      power_factor: ["80", "%"],
      phase_to_neutral_voltage: ["230", "V"],
    },
    expected: "satisfied",
  },
  {
    rule: "breaking_capacity_vs_short_circuit",
    trade: "electrical_power",
    quantity: R("current", "ge", "0", "kA"),
    inputs: { breaking_capacity: ["15", "kA"], short_circuit_current: ["12", "kA"] },
    expected: "satisfied",
  },
  {
    rule: "breaking_capacity_vs_impedance",
    trade: "electrical_power",
    quantity: R("current", "ge", "0", "kA"),
    inputs: {
      breaking_capacity: ["10", "kA"],
      voltage: ["230", "V"],
      "factor.1": ["105", "%"],
      loop_resistance: ["12", "mΩ"],
      loop_reactance: ["16", "mΩ"],
    },
    expected: "violated",
  },
  // R26 with R25b: 43.8, 56.4, 60 and 56.2 dB summed, 62.7356 dB(A), against at most 62.
  {
    rule: "sound_level_sum",
    trade: "hvac",
    quantity: R("sound_level", "le", "62", "dB(A)"),
    inputs: {
      "band.1.level": ["70", "dB"],
      "band.1.weighting": ["-26,2", "dB"],
      "band.2.level": ["65", "dB"],
      "band.2.weighting": ["\u22128,6", "dB"],
      "band.3.level": ["60", "dB"],
      "band.4.level": ["55", "dB"],
      "band.4.weighting": ["1,2", "dB"],
    },
    expected: "violated",
  },
  // 60 + 10 log10(2 / (4 pi 1.5^2) + 4 / 20) = 54.325 dB(A), against at most 55. A directivity
  // has no unit: written here as a percentage, as the other ratios of this file.
  {
    rule: "sound_room_level",
    trade: "hvac",
    quantity: R("sound_level", "le", "55", "dB(A)"),
    inputs: {
      "band.1.level": ["60", "dB"],
      directivity: ["200", "%"],
      distance: ["1,5", "m"],
      room_constant: ["20", "m²"],
    },
    expected: "satisfied",
  },
  // 75 - 12 - 20.5 = 42.5 dB, against at most 40 dB(A).
  {
    rule: "sound_attenuation_chain",
    trade: "hvac",
    quantity: R("sound_level", "le", "40", "dB(A)"),
    inputs: {
      source_level: ["75", "dB"],
      "attenuation.1": ["12", "dB"],
      "attenuation.2": ["20,5", "dB"],
    },
    expected: "violated",
  },
  // R25a with R25b: water at 1.5 m/s in a 100 mm pipe, Colebrook 214.775 Pa/m, 215 stated: within
  // 2 %. The laminar limit has no unit: written as a percentage, as the other ratios here.
  {
    rule: "friction_loss_consistency",
    trade: "hvac",
    quantity: R("ratio", "le", "2", "%"),
    inputs: {
      velocity: ["1,5", "m/s"],
      diameter: ["100", "mm"],
      roughness: ["0,045", "mm"],
      viscosity: ["1", "mm²/s"],
      density: ["998", "kg/m³"],
      stated: ["215", "Pa/m"],
      laminar_limit: ["230 000", "%"],
    },
    expected: "satisfied",
  },
  // R29a: (7.5 + 5.6 + 6 + 20.4) W/K x 26 K = 1027 W, 1050 W stated: within 5 %.
  {
    rule: "heat_loss_consistency",
    trade: "hvac",
    quantity: R("ratio", "le", "5", "%"),
    inputs: {
      temperature_inside: ["19", "°C"],
      temperature_outside: ["-7", "°C"],
      stated: ["1050", "W"],
      "wall.1.transmittance": ["0,25", "W/(m².K)"],
      "wall.1.area": ["30", "m²"],
      "wall.2.transmittance": ["1,4", "W/(m²·K)"],
      "wall.2.area": ["4", "m²"],
      "bridge.1.transmittance": ["0,6", "W/(m.K)"],
      "bridge.1.length": ["10", "m"],
      air_flow: ["60", "m³/h"],
      air_heat_capacity: ["0,34", "Wh/(m³.K)"],
    },
    expected: "satisfied",
  },
  // R58: 12 x 15.4 + 4 x 25.5 + 30 = 316.8 W, x 1.15 = 364.32 W against 370 W: holds, not shown
  // (fire safety subject, not validated).
  {
    rule: "power_budget",
    trade: "low_current",
    quantity: R("ratio", "ge", "15", "%"),
    inputs: {
      budget: ["370", "W"],
      "device.1.consumption": ["15,4", "W"],
      "device.1.count": ["12", "u"],
      "device.2.consumption": ["25,5", "W"],
      "device.2.count": ["4", "u"],
      "device.3.consumption": ["30", "W"],
    },
    expected: "not_shown_fire_safety",
  },
  // R59: 0.35 A x 72 h + 1.8 A x 0.5 h = 26.1 Ah, x 1.25 = 32.625 Ah against 26 Ah: a possible gap.
  {
    rule: "battery_autonomy",
    trade: "low_current",
    quantity: R("ratio", "ge", "25", "%"),
    inputs: {
      capacity: ["26", "Ah"],
      "load.1.current": ["350", "mA"],
      "load.1.duration": ["72", "h"],
      "load.2.current": ["1,8", "A"],
      "load.2.duration": ["30", "min"],
    },
    expected: "possible_gap",
  },
  // R60: 38 + 42 + 45 = 125 devices, plus a reserve of 3, against 128 addresses: holds.
  {
    rule: "loop_capacity",
    trade: "low_current",
    quantity: R("device_count", "ge", "3", "u"),
    inputs: {
      capacity: ["128", "u"],
      "device.1": ["38", "u"],
      "device.2": ["42", "u"],
      "device.3": ["45", "u"],
    },
    expected: "not_shown_fire_safety",
  },
  // R65: 6 mm/min x 150 m2 + 250 l/min = 1150 l/min, x 1.05 = 1207.5 l/min against 1200 l/min: a
  // possible gap (a sprinkler rule is a fire safety rule, shown only as a gap).
  {
    rule: "sprinkler_design_flow",
    trade: "sprinkler",
    quantity: R("ratio", "ge", "5", "%"),
    inputs: {
      design_flow: ["1200", "l/min"],
      "design_area.1.density": ["6", "mm/min"],
      "design_area.1.area": ["150", "m²"],
      "allowance.1": ["250", "l/min"],
    },
    expected: "possible_gap",
  },
  // R65: K 80 at 0.5 bar discharges 56.57 l/min, at least 56: holds, not shown.
  {
    rule: "head_discharge",
    trade: "sprinkler",
    quantity: R("volume_flow", "ge", "56", "l/min"),
    inputs: { k_factor: ["80", "l/min/bar^0.5"], pressure: ["0,5", "bar"] },
    expected: "not_shown_fire_safety",
  },
  // R66: 48000 + 3992 + 50000 + 30000 + 20000 = 151992 Pa, plus 5000 Pa, against 155000 Pa.
  {
    rule: "sprinkler_pressure_vs_path",
    trade: "sprinkler",
    quantity: R("pressure", "ge", "0,05", "bar"),
    inputs: {
      available_pressure: ["1,55", "bar"],
      density: ["998", "kg/m³"],
      "section.1.loss_per_m": ["1200", "Pa/m"],
      "section.1.length": ["40", "m"],
      "fitting.1.zeta": ["50", "%"],
      "fitting.1.velocity": ["4", "m/s"],
      "component.1": ["0,5", "bar"],
      "component.2": ["0,3", "bar"],
      "component.3": ["0,2", "bar"],
    },
    expected: "possible_gap",
  },
  // R66 with R25b: 300 l/min in a 52.5 mm pipe, C = 120: 1382.83 Pa/m, 1400 stated: within 2 %.
  // The coefficient is a pure number, written as a note writes it, without a unit.
  {
    rule: "hazen_williams_consistency",
    trade: "sprinkler",
    quantity: R("ratio", "le", "2", "%"),
    inputs: {
      flow: ["300", "l/min"],
      diameter: ["52,5", "mm"],
      coefficient: ["120", ""],
      stated: ["1400", "Pa/m"],
    },
    expected: "not_shown_fire_safety",
  },
  // The same pipe, the stated loss written as a water network note writes it: 14 mbar/m.
  {
    rule: "hazen_williams_consistency",
    trade: "sprinkler",
    quantity: R("ratio", "le", "2", "%"),
    inputs: {
      flow: ["300", "l/min"],
      diameter: ["52,5", "mm"],
      coefficient: ["120", ""],
      stated: ["14", "mbar/m"],
    },
    expected: "not_shown_fire_safety",
  },
  // R66: one litre per minute in a one millimetre pipe with C = 1 loses 605000 bar/m exactly: a
  // stated loss equal to it, against zero, is too close to decide however thin the bracket.
  {
    rule: "hazen_williams_consistency",
    trade: "sprinkler",
    quantity: R("pressure_per_length", "le", "0", "Pa/m"),
    inputs: {
      flow: ["1", "l/min"],
      diameter: ["1", "mm"],
      coefficient: ["1", ""],
      stated: ["60500000000", "Pa/m"],
    },
    expected: "not_verifiable",
    reason: "too_close_to_decide",
  },
  // R67: 7.2 bar against 6.4 bar plus 10 %, 7.04 bar: holds, not shown.
  {
    rule: "water_supply_vs_demand",
    trade: "sprinkler",
    quantity: R("ratio", "ge", "10", "%"),
    inputs: { supply_pressure: ["7,2", "bar"], demand_pressure: ["6,4", "bar"] },
    expected: "not_shown_fire_safety",
  },
  // R67: 1200 l/min x 90 min = 108 m3, plus 10 m3, against 120 m3: holds, not shown.
  {
    rule: "tank_volume",
    trade: "sprinkler",
    quantity: R("volume", "ge", "10", "m3"),
    inputs: { tank_volume: ["120", "m³"], flow: ["1200", "l/min"], duration: ["90", "min"] },
    expected: "not_shown_fire_safety",
  },
  // R72: 2.4 l/s x 983 kg/m3 x 4.18 kJ/(kg.K) x 17 K = 167 644.752 W carried, against the three
  // emitters (151 500 W) plus a reserve of 10 kW (161 500 W): holds. The delta is in K.
  {
    rule: "transported_power_vs_emitters",
    trade: "piping",
    quantity: R("power", "ge", "10", "kW"),
    inputs: {
      flow: ["2,4", "l/s"],
      density: ["983", "kg/m³"],
      heat_capacity: ["4,18", "kJ/(kg.K)"],
      temperature_difference: ["17", "K"],
      "emitter.1": ["52000", "W"],
      "emitter.2": ["61", "kW"],
      "emitter.3": ["38500", "W"],
    },
    expected: "satisfied",
  },
  // R73: 180 m x 220 Pa/m = 39 600 Pa, a fitting 2.5 x 998 x 1.2^2 / 2 = 1 796.4 Pa and a component
  // of 25 kPa: 66 396.4 Pa. 8 mCE = 78 453.2 Pa against 66 396.4 + 10 000 Pa: holds. The zeta of a
  // fitting is a pure number, written without a unit.
  {
    rule: "pump_pressure_vs_network",
    trade: "piping",
    quantity: R("pressure", "ge", "10", "kPa"),
    inputs: {
      pump_available: ["8", "mCE"],
      density: ["998", "kg/m³"],
      "section.1.loss_per_m": ["220", "Pa/m"],
      "section.1.length": ["180", "m"],
      "fitting.1.zeta": ["2,5", ""],
      "fitting.1.velocity": ["1,2", "m/s"],
      "component.1": ["25", "kPa"],
    },
    expected: "satisfied",
  },
  // R73: the same network against 6 mCE = 58 839.9 Pa, below 66 396.4 Pa.
  {
    rule: "pump_pressure_vs_network",
    trade: "piping",
    quantity: R("pressure", "ge", "0", "Pa"),
    inputs: {
      pump_available: ["6", "mCE"],
      density: ["998", "kg/m³"],
      "section.1.loss_per_m": ["220", "Pa/m"],
      "section.1.length": ["180", "m"],
      "fitting.1.zeta": ["2,5", ""],
      "fitting.1.velocity": ["1,2", "m/s"],
      "component.1": ["25", "kPa"],
    },
    expected: "violated",
  },
  // R74: 850 l x 0.0312 x (3.7 + 1.0133) / (3.7 - 1.3) = 52.081965 l required (gauge pressures,
  // atmospheric pressure given), against a vessel of 52.1 l: holds. The expansion coefficient is a
  // pure number, written without a unit.
  {
    rule: "expansion_vessel",
    trade: "piping",
    quantity: R("volume", "ge", "0", "l"),
    inputs: {
      vessel_volume: ["52,1", "l"],
      water_volume: ["850", "l"],
      expansion: ["0,0312", ""],
      initial_pressure: ["1,3", "bar"],
      final_pressure: ["3,7", "bar"],
      atmospheric_pressure: ["1,0133", "bar"],
    },
    expected: "satisfied",
  },
  // R74: absolute pressures (2.3 and 4.7 bar), an atmospheric pressure of 0 stated (the input is
  // required): 0.85 x 0.0312 x 4.7 / 2.4 = 51.935 l required, against a vessel of 51.9 l: fails.
  {
    rule: "expansion_vessel",
    trade: "piping",
    quantity: R("volume", "ge", "0", "l"),
    inputs: {
      vessel_volume: ["51,9", "l"],
      water_volume: ["850", "l"],
      expansion: ["0,0312", ""],
      initial_pressure: ["2,3", "bar"],
      final_pressure: ["4,7", "bar"],
      atmospheric_pressure: ["0", "bar"],
    },
    expected: "violated",
  },
  // R75: six outlets, 1.1 l/s in all, c = 0.7: 0.7 x 1.1 / sqrt(5) = 0.344354 l/s against a design
  // flow of 0.35 l/s: holds. The coefficient is a pure number, the count is a number of outlets.
  {
    rule: "domestic_simultaneity",
    trade: "piping",
    quantity: R("volume_flow", "ge", "0", "l/s"),
    inputs: {
      design_flow: ["0,35", "l/s"],
      coefficient: ["0,7", ""],
      count: ["6", "u"],
      "outlet.1": ["0,21", "l/s"],
      "outlet.2": ["0,21", "l/s"],
      "outlet.3": ["0,15", "l/s"],
      "outlet.4": ["0,1", "l/s"],
      "outlet.5": ["0,1", "l/s"],
      "outlet.6": ["0,33", "l/s"],
    },
    expected: "satisfied",
  },
  // R75: the same outlets with a reserve of 2 %: 0.35 / 1.02 = 0.343137 l/s < 0.344354 l/s: fails.
  {
    rule: "domestic_simultaneity",
    trade: "piping",
    quantity: R("ratio", "ge", "2", "%"),
    inputs: {
      design_flow: ["0,35", "l/s"],
      coefficient: ["0,7", ""],
      count: ["6", "u"],
      "outlet.1": ["0,21", "l/s"],
      "outlet.2": ["0,21", "l/s"],
      "outlet.3": ["0,15", "l/s"],
      "outlet.4": ["0,1", "l/s"],
      "outlet.5": ["0,1", "l/s"],
      "outlet.6": ["0,33", "l/s"],
    },
    expected: "violated",
  },
  // R76: 71 x 0.0314 m2 x 0.0393 m^(2/3) x 0.012^(1/2) = 28.2297 l/s capacity (slope 12 mm/m, K a
  // pure number) against 28 l/s plus a reserve of 0.2 l/s: holds.
  {
    rule: "gravity_flow",
    trade: "piping",
    quantity: R("volume_flow", "ge", "0,2", "l/s"),
    inputs: {
      flow: ["28", "l/s"],
      strickler: ["71", ""],
      wetted_area: ["0,0314", "m²"],
      hydraulic_radius: ["0,0393", "m"],
      slope: ["12", "mm/m"],
    },
    expected: "satisfied",
  },
  // R76: the same pipe carrying 28 l/s with a reserve of 13 %: 28 x 1.13 = 31.64 l/s > 28.2297 l/s.
  {
    rule: "gravity_flow",
    trade: "piping",
    quantity: R("ratio", "ge", "13", "%"),
    inputs: {
      flow: ["28", "l/s"],
      strickler: ["71", ""],
      wetted_area: ["0,0314", "m²"],
      hydraulic_radius: ["0,0393", "m"],
      slope: ["1,2", "cm/m"],
    },
    expected: "violated",
  },
  // R77: 2 pi x 0.037 x 48 / ln(114 / 60.3) = 17.5216 W/m against 17.5 W/m stated: 0.0216 W/m
  // off, within 0.1 W/m.
  {
    rule: "insulation_heat_loss_consistency",
    trade: "piping",
    quantity: R("power_per_length", "le", "0,1", "W/m"),
    inputs: {
      conductivity: ["0,037", "W/(m.K)"],
      temperature_difference: ["48", "K"],
      outer_diameter: ["114", "mm"],
      inner_diameter: ["60,3", "mm"],
      stated: ["17,5", "W/m"],
    },
    expected: "satisfied",
  },
  // R77: the same pipe stated at 22 W/m: 25.6 % off 17.5216 W/m, beyond 1 %.
  {
    rule: "insulation_heat_loss_consistency",
    trade: "piping",
    quantity: R("ratio", "le", "1", "%"),
    inputs: {
      conductivity: ["0,037", "W/(m.K)"],
      temperature_difference: ["48", "K"],
      outer_diameter: ["114", "mm"],
      inner_diameter: ["60,3", "mm"],
      stated: ["22", "W/m"],
    },
    expected: "violated",
  },
];

/** An input name as a note's label: list numbers as letters, so that no label holds a number. */
const label = (name: string) =>
  `Repère ${name
    .split(".")
    .map((p) => (/^\d+$/.test(p) ? String.fromCharCode(64 + Number(p)) : p.replaceAll("_", " ")))
    .join(" ")}`;

/** A one-page note, one value per line, as a design office writes a summary table in prose. */
async function noteDocx(title: string, inputs: Inputs) {
  const lines = [
    title,
    ...Object.entries(inputs).map(
      ([name, [value, unit]]) => `${label(name)} : ${value}${unit ? ` ${unit}` : ""}`,
    ),
  ];
  return docx(lines);
}

let db: Db;
let userId: string;
let projectId: string;
let fragmentId: string;
let passage: string;
const packages: Record<Case["trade"], string> = {
  hvac: "",
  electrical_power: "",
  low_current: "",
  sprinkler: "",
  piping: "",
};

beforeAll(async () => {
  ({ db, userId } = await newUser());
  ({ projectId } = await projectWithAirVelocity(db));
  const fragment = ok(
    await db.from("fragment").select("id, text").eq("project_id", projectId).limit(1).single(),
  );
  fragmentId = fragment.id;
  passage = fragment.text.slice(0, 30);
  for (const [trade, code] of [
    ["hvac", "CVC"],
    ["electrical_power", "CFO"],
    ["low_current", "CFA"],
    ["sprinkler", "SPK"],
    ["piping", "PIP"],
  ] as const)
    packages[trade] = ok(
      await db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: code,
        p_name: `Fabricated ${trade}`,
        p_trade: trade,
      }),
    );
}, 120_000);

/** A requirement entered and validated by a person, of no work package. */
async function requirement(quantity: Quantity) {
  const text = `Fabricated requirement ${quantity.kind} ${quantity.comparator} ${quantity.threshold}`;
  const proposed = ok(
    await db.rpc("propose_requirement", {
      p_fragment_id: fragmentId,
      p_text: text,
      p_passage: passage,
      p_origin: "human",
    }),
  );
  const version = ok(await db.from("requirement_version").select("*").eq("id", proposed).single());
  ok(
    await db.rpc("decide_requirement", {
      p_revises_id: proposed,
      p_status: "validated",
      p_text: text,
      p_passage: passage,
      p_quantity_kind: quantity.kind,
      p_comparator: quantity.comparator,
      p_threshold: quantity.threshold,
      p_unit: quantity.unit,
    }),
  );
  return version.requirement_id;
}

describe("every rule from a calculation note to a proof (R19a)", () => {
  let n = 0;
  it.each(CASES)(
    "$rule: the note's values fill every input, the result is $expected, proved by Lean",
    async (c) => {
      n += 1;
      const requirementId = await requirement(c.quantity);
      const entryId = await newEntry(db, projectId, `NDC-PIPE-${n}`, {
        work_package_id: packages[c.trade],
        kind: "calculation_note",
      });
      await must(event(db, entryId, "drafted", { index: "A" }));
      const imported = await importExecutionFile(
        db,
        projectId,
        {
          name: `note-${c.rule}.docx`,
          type: "",
          bytes: await noteDocx(`Note de calcul fictive ${c.rule}`, c.inputs),
        },
        { entryId, index: "A" },
      );
      if (!imported.ok) throw new Error(`import refused: ${imported.error}`);
      const documentId = imported.documentId;

      const run = await proposeNoteInventory(db, new SimulatedModel(), documentId);
      expect(run.refused).toEqual([]);
      const items = ok(await db.rpc("note_items", { p_document_id: documentId }));
      // Every value of the note is proposed, once, and found by its label.
      const byInput = new Map<string, (typeof items)[number]>();
      for (const name of Object.keys(c.inputs)) {
        const found = items.filter((i) => i.quantity.includes(label(name)));
        expect(found, `${c.rule}: ${name} proposed once`).toHaveLength(1);
        byInput.set(name, found[0] as (typeof items)[number]);
      }
      for (const item of byInput.values())
        ok(await db.rpc("decide_note_item", { p_revises_id: item.row_id, p_status: "validated" }));

      const [first, ...rest] = [...byInput.entries()];
      if (!first) throw new Error("no input");
      const checkId = ok(
        await db.rpc("create_note_check", {
          p_item_id: first[1].item_id,
          p_requirement_id: requirementId,
          p_rule: c.rule,
          p_object_label: `Fabricated ${c.rule}`,
          p_input_name: first[0],
        }),
      );
      for (const [name, item] of rest)
        ok(
          await db.rpc("bind_note_item_input", {
            p_item_id: item.item_id,
            p_check_id: checkId,
            p_input_name: name,
          }),
        );

      const outcome = await runCheck(db, serviceClient(), userId, checkId);
      if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.message}`);
      const result = ok(
        await db
          .from("displayed_check_result")
          .select("*")
          .eq("check_id", checkId)
          .eq("is_current", true)
          .single(),
      );
      if (c.reason) {
        // Left to a person: the engine decides nothing, so there is nothing to prove.
        expect([result.displayed_state, result.reason]).toEqual([c.expected, c.reason]);
        expect(result.assurance).not.toBe("formal_proof");
      } else if (c.expected === "not_shown_fire_safety") {
        // No assurance level beside a result that is not shown (audit lot 3): the proof is
        // stored, and read by the server alone.
        expect([result.displayed_state, result.assurance]).toEqual([c.expected, null]);
        const stored = ok(
          await serviceClient()
            .from("check_result")
            .select("assurance")
            .eq("id", result.id as string)
            .single(),
        );
        expect(stored.assurance).toBe("formal_proof");
      } else {
        expect([result.displayed_state, result.assurance]).toEqual([c.expected, "formal_proof"]);
      }
      expect([result.indicative, result.validation_status]).toEqual([true, "not_validated"]);
      // Every item of the note follows its check: checked, with the input it fills (not computed
      // while the engine leaves the result to a person).
      const after = ok(await db.rpc("note_items", { p_document_id: documentId }));
      for (const [name, item] of byInput) {
        const row = after.find((i) => i.item_id === item.item_id);
        expect([row?.state, row?.check_id, row?.input_name]).toEqual([
          c.reason ? "not_computed" : "checked",
          checkId,
          name,
        ]);
      }
    },
    180_000,
  );
});

describe("filling a check's input from a note (R19a): what is refused", () => {
  it("refuses an input entered twice, an item already used, and a check of another note", async () => {
    const requirementId = await requirement(R("velocity", "le", "4", "m/s"));
    const notes: { documentId: string; items: { item_id: string }[] }[] = [];
    for (const code of ["NDC-PIPE-X", "NDC-PIPE-Y"]) {
      const entryId = await newEntry(db, projectId, code, {
        work_package_id: packages.hvac,
        kind: "calculation_note",
      });
      await must(event(db, entryId, "drafted", { index: "A" }));
      const imported = await importExecutionFile(
        db,
        projectId,
        {
          name: `${code}.docx`,
          type: "",
          bytes: await noteDocx("Note de calcul fictive", {
            flow: ["3600", "m³/h"],
            area: ["0,25", "m²"],
            "part.1": ["0,30", "m²"],
          }),
        },
        { entryId, index: "A" },
      );
      if (!imported.ok) throw new Error(imported.error);
      await proposeNoteInventory(db, new SimulatedModel(), imported.documentId);
      const items = ok(await db.rpc("note_items", { p_document_id: imported.documentId }));
      for (const item of items)
        ok(await db.rpc("decide_note_item", { p_revises_id: item.row_id, p_status: "validated" }));
      const ordered = ["flow", "area", "part.1"].map((name) => {
        const item = items.find((i) => i.quantity.includes(label(name)));
        if (!item) throw new Error(`${name} not proposed`);
        return item;
      });
      notes.push({ documentId: imported.documentId, items: ordered });
    }
    const [x, y] = notes as [(typeof notes)[0], (typeof notes)[0]];
    const [flow, area, other] = x.items as [
      { item_id: string },
      { item_id: string },
      { item_id: string },
    ];
    const checkId = ok(
      await db.rpc("create_note_check", {
        p_item_id: flow.item_id,
        p_requirement_id: requirementId,
        p_rule: "duct_air_velocity_max",
        p_object_label: "Fabricated duct",
        p_input_name: "flow",
      }),
    );
    const bind = (itemId: string, check: string, name: string) =>
      db.rpc("bind_note_item_input", { p_item_id: itemId, p_check_id: check, p_input_name: name });
    // The flow is already the value of the first item.
    expect((await bind(area.item_id, checkId, "flow")).error?.code).toBe("AR005");
    // An input the rule does not read.
    expect((await bind(area.item_id, checkId, "diameter")).error).not.toBeNull();
    ok(await bind(area.item_id, checkId, "area"));
    // The item already fills an input.
    expect((await bind(area.item_id, checkId, "area")).error?.code).toBe("AR005");
    // Another note's item never fills this note's check.
    const foreign = y.items[1] as { item_id: string };
    expect((await bind(foreign.item_id, checkId, "area")).error?.code).toBe("AR005");
    // An item without an outcome of this note, on an input already filled.
    expect((await bind(other.item_id, checkId, "area")).error?.code).toBe("AR005");
  });
  it("enters a pure number written without a unit only into an input read as a pure number", async () => {
    const requirementId = await requirement(R("ratio", "le", "2", "%"));
    const entryId = await newEntry(db, projectId, "NDC-PIPE-PURE", {
      work_package_id: packages.sprinkler,
      kind: "calculation_note",
    });
    await must(event(db, entryId, "drafted", { index: "A" }));
    const imported = await importExecutionFile(
      db,
      projectId,
      {
        name: "NDC-PIPE-PURE.docx",
        type: "",
        bytes: await noteDocx("Note de calcul fictive", {
          flow: ["300", "l/min"],
          coefficient: ["120", ""],
          "fitting.1.zeta": ["0,5", ""],
        }),
      },
      { entryId, index: "A" },
    );
    if (!imported.ok) throw new Error(imported.error);
    await proposeNoteInventory(db, new SimulatedModel(), imported.documentId);
    const items = ok(await db.rpc("note_items", { p_document_id: imported.documentId }));
    for (const item of items)
      ok(await db.rpc("decide_note_item", { p_revises_id: item.row_id, p_status: "validated" }));
    const find = (name: string) => {
      const item = items.find((i) => i.quantity.includes(label(name)));
      if (!item) throw new Error(`${name} not proposed`);
      return item;
    };
    const [flow, coefficient, zeta] = ["flow", "coefficient", "fitting.1.zeta"].map(find) as [
      (typeof items)[number],
      (typeof items)[number],
      (typeof items)[number],
    ];
    expect([coefficient.value, coefficient.unit]).toEqual(["120", null]);
    const checkId = ok(
      await db.rpc("create_note_check", {
        p_item_id: flow.item_id,
        p_requirement_id: requirementId,
        p_rule: "hazen_williams_consistency",
        p_object_label: "Fabricated pipe",
        p_input_name: "flow",
      }),
    );
    const bind = (itemId: string, name: string) =>
      db.rpc("bind_note_item_input", {
        p_item_id: itemId,
        p_check_id: checkId,
        p_input_name: name,
      });
    // A number without a unit is no diameter, nor a stated loss.
    for (const name of ["diameter", "stated"])
      expect((await bind(coefficient.item_id, name)).error?.code, name).toBe("22023");
    // Nor a coefficient by a near name.
    expect((await bind(zeta.item_id, "fitting.0.zeta")).error?.code).toBe("22023");
    const input = ok(await bind(coefficient.item_id, "coefficient"));
    const row = ok(await db.from("check_input").select("value, unit").eq("id", input).single());
    expect([row.value, row.unit]).toEqual(["120", "1"]);
  });
});
