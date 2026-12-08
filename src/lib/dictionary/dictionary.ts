// R23: the dictionary of a trade package (docs/ROADMAP.md, "Principles", item 2). What a
// requirement of the trade usually states (its quantity kind, direction and usual unit, never its
// value), the deliverables usually expected (templates for the document register), and the
// calculations a note of the trade usually states (hints for the inventory of R19). Nothing here is
// normative: every value comes from the contract or the deployer's imported texts, validated by a
// person (item 3). Labels live in the catalogs, under `dictionary`.
import type { Messages } from "@/i18n/en";
import type { Database } from "../database.types";
import type { Comparator, QuantityKind } from "../requirements/values";

type Trade = Database["public"]["Enums"]["trade"];
type RegisterKind = Database["public"]["Enums"]["register_kind"];

// Ids are the catalog keys: a template without a label fails tsc.
type RequirementId = keyof Messages["dictionary"]["requirements"];
type DeliverableId = keyof Messages["dictionary"]["deliverables"];

/** A requirement on a class has no quantity: the class form of the requirements screen takes it. */
export type RequirementTemplate =
  | { id: RequirementId; kind: QuantityKind; comparator: Comparator; unit: string }
  | { id: RequirementId; kind: "class"; comparator: null; unit: null };

export type DeliverableTemplate = { id: DeliverableId; kind: RegisterKind };

type Dictionary = {
  requirements: readonly RequirementTemplate[];
  deliverables: readonly DeliverableTemplate[];
  /** Prompt text, in English like every prompt: names of calculations, never a value. */
  inventoryHints: readonly string[];
};

const at = (kind: QuantityKind, comparator: Comparator, unit: string) => ({
  kind,
  comparator,
  unit,
});
const CLASS = { kind: "class", comparator: null, unit: null } as const;

// shortcut: a water temperature difference (R23) has no template, because no requirement
// quantity kind holds a temperature difference (the engine's temperature is absolute, °C offset);
// add one when a rule needs it.
const HVAC: Dictionary = {
  requirements: [
    { id: "flow_per_occupant", ...at("flow_per_occupant", "ge", "m3/h/pers") },
    { id: "flow_per_area", ...at("flow_per_area", "ge", "m3/h/m2") },
    { id: "flow_per_room", ...at("volume_flow", "ge", "m3/h") },
    { id: "duct_velocity_max", ...at("velocity", "le", "m/s") },
    { id: "grille_velocity_max", ...at("velocity", "le", "m/s") },
    { id: "available_pressure", ...at("pressure", "ge", "Pa") },
    { id: "zone_overpressure", ...at("pressure", "ge", "Pa") },
    // A margin, as positive as the overpressure: `sum_balance` compares extract against supply plus it.
    { id: "zone_underpressure", ...at("pressure", "ge", "Pa") },
    { id: "heat_recovery_efficiency", ...at("ratio", "ge", "%") },
    { id: "room_heating_power", ...at("power", "ge", "kW") },
    { id: "room_cooling_power", ...at("power", "ge", "kW") },
    { id: "pipe_velocity_max", ...at("velocity", "le", "m/s") },
    // R26 is not built: a sound level is a dictionary quantity with the plain comparison of R3.
    { id: "sound_level_max", ...at("sound_level", "le", "dB(A)") },
  ],
  deliverables: [
    { id: "air_flow_note", kind: "calculation_note" },
    { id: "pressure_drop_note", kind: "calculation_note" },
    { id: "acoustic_note", kind: "calculation_note" },
    { id: "execution_drawings", kind: "drawing" },
    { id: "diagrams", kind: "drawing" },
    { id: "ahu_datasheet", kind: "datasheet" },
    { id: "fan_datasheet", kind: "datasheet" },
    { id: "balancing_report", kind: "other" },
    { id: "acceptance_report", kind: "other" },
  ],
  inventoryHints: [
    "air flow of a room, from its occupants, its area or its type",
    "sum of the terminal flows of a network against the flow of the unit that feeds it",
    "supply and extract flows of a zone, and its over- or under-pressure",
    "air velocity in a duct or at a grille, as flow over cross-section",
    "pressure drop of a duct section or a fitting, and of the index circuit",
    "available pressure of a fan against the pressure drop of its network",
    "power of a coil or a heat exchanger, from flow and temperatures",
    "heat recovery efficiency, from temperatures",
    "heat losses or gains of a room against its installed power",
    "water flow of an emitter or a network, from power and temperature difference",
    "water velocity in a pipe",
    "sound level in a room",
  ],
};

const SMOKE_CONTROL: Dictionary = {
  requirements: [
    { id: "smoke_extraction_flow", ...at("volume_flow", "ge", "m3/h") },
    { id: "smoke_makeup_flow", ...at("volume_flow", "ge", "m3/h") },
    { id: "pressurised_space_differential", ...at("pressure", "ge", "Pa") },
    { id: "smoke_fan_class", ...CLASS },
    { id: "smoke_damper_class", ...CLASS },
  ],
  deliverables: [
    { id: "smoke_control_note", kind: "calculation_note" },
    { id: "smoke_zone_drawings", kind: "drawing" },
    { id: "execution_drawings", kind: "drawing" },
    { id: "smoke_fan_datasheet", kind: "datasheet" },
    { id: "smoke_damper_datasheet", kind: "datasheet" },
    { id: "acceptance_report", kind: "other" },
  ],
  inventoryHints: [
    "extraction air flow of a smoke zone",
    "make-up air flow of a smoke zone, against its extraction flow",
    "air velocity at a make-up opening or through a door, as flow over area",
    "pressure differential of a pressurised space",
    "class of a smoke control fan or damper",
  ],
};

// R49: electrical power (CFO). A power balance is set against the supply in kVA, never in kW (no
// power factor is assumed); a voltage drop is a share of the nominal voltage. Power factor and
// discrimination have no template: no rule of 1.3 reads them against a bound of the contract
// (R53 lists discrimination for human review). R54: the uniformity of illuminance, a ratio the
// designer's software states, checked as stated with the generic threshold rule.
const ELECTRICAL_POWER: Dictionary = {
  requirements: [
    { id: "supply_power_max", ...at("apparent_power", "le", "kVA") },
    { id: "board_spare_capacity", ...at("ratio", "ge", "%") },
    { id: "voltage_drop_max", ...at("ratio", "le", "%") },
    { id: "cable_section_min", ...at("area", "ge", "mm2") },
    { id: "breaking_capacity_min", ...at("current", "ge", "kA") },
    { id: "illuminance_min", ...at("illuminance", "ge", "lx") },
    { id: "emergency_illuminance_min", ...at("illuminance", "ge", "lx") },
    { id: "illuminance_uniformity_min", ...at("ratio", "ge", "%") },
  ],
  deliverables: [
    { id: "power_balance_note", kind: "calculation_note" },
    { id: "cable_calculation_note", kind: "calculation_note" },
    { id: "single_line_diagrams", kind: "drawing" },
    { id: "switchboard_schedules", kind: "drawing" },
    { id: "lighting_study", kind: "calculation_note" },
    { id: "emergency_lighting_drawings", kind: "drawing" },
    { id: "execution_drawings", kind: "drawing" },
    { id: "test_report", kind: "other" },
  ],
  inventoryHints: [
    "power balance: the loads with their utilisation and simultaneity factors, against the supply or transformer power",
    "design current of a circuit, from its power, voltage and power factor",
    "rating of the protective device and permissible current of the cable, with its correction factors",
    "cross-section and length of a cable",
    "voltage drop of a circuit, in volts or as a share of the nominal voltage",
    "short-circuit current at a board or at the end of a circuit, and breaking capacity of the device",
    "discrimination stated between protective devices",
    "maintained illuminance and uniformity of a room or an area",
    "emergency lighting: units of a room or a route, their illuminance and autonomy",
  ],
};

// R57: low-current systems (CFA). A reserve of a budget, of a battery or of a loop is a ratio the
// checks of R58 to R60 read as a margin on the demand (a battery coefficient of 1.25 is 25 %); a
// standby or alarm duration and a number of devices per loop or line are thresholds; a link length
// a maximum length. Durations and the battery coefficient come from the governing text, imported.
const LOW_CURRENT: Dictionary = {
  requirements: [
    { id: "poe_budget_reserve", ...at("ratio", "ge", "%") },
    { id: "power_supply_reserve", ...at("ratio", "ge", "%") },
    { id: "battery_coefficient", ...at("ratio", "ge", "%") },
    { id: "standby_duration_min", ...at("duration", "ge", "h") },
    { id: "alarm_duration_min", ...at("duration", "ge", "min") },
    { id: "loop_address_reserve", ...at("ratio", "ge", "%") },
    { id: "devices_per_line_max", ...at("device_count", "le", "u") },
    { id: "link_length_max", ...at("length", "le", "m") },
  ],
  deliverables: [
    { id: "block_diagrams", kind: "drawing" },
    { id: "device_layouts", kind: "drawing" },
    { id: "power_budget_note", kind: "calculation_note" },
    { id: "battery_note", kind: "calculation_note" },
    { id: "fire_safety_identity_file", kind: "other" },
    { id: "correspondence_table", kind: "other" },
    { id: "cabling_test_report", kind: "other" },
    { id: "acceptance_report", kind: "other" },
  ],
  inventoryHints: [
    "power budget of a PoE switch or a power supply, against the consumptions of the devices it feeds",
    "battery capacity, against the standby and alarm currents and durations, with the coefficient of the governing text",
    "number of devices of a loop or a line, against the capacity of the panel",
    "length of a link or a cable run",
    "correspondence table: detection zones, safety zones and the operated safety devices of each",
  ],
};

// R64: sprinkler systems. A design density, a design area, the minimum flow of a head, the supply
// duration and the reserve of a tank are thresholds the rules of R65 to R67 read; the hazard class
// is a class the generic `classification_match` compares, its scale validated by a person (R18).
// Their values come from the contract or from the insurer's rule book the deployer imports (R17),
// never from here: a template fills a kind, a direction and a usual unit.
const SPRINKLER: Dictionary = {
  requirements: [
    { id: "design_density_min", ...at("flow_per_area", "ge", "mm/min") },
    { id: "design_area_min", ...at("area", "ge", "m2") },
    { id: "head_flow_min", ...at("volume_flow", "ge", "l/min") },
    { id: "supply_duration_min", ...at("duration", "ge", "min") },
    { id: "tank_reserve", ...at("ratio", "ge", "%") },
    { id: "hazard_class", ...CLASS },
  ],
  deliverables: [
    { id: "hydraulic_calculation_note", kind: "calculation_note" },
    { id: "installation_drawings", kind: "drawing" },
    { id: "valve_set_schedules", kind: "drawing" },
    { id: "water_supply_note", kind: "calculation_note" },
    { id: "tank_note", kind: "calculation_note" },
    { id: "test_report", kind: "other" },
  ],
  inventoryHints: [
    "design density and design area of the hazard, and the demand stated for that area",
    "hose or other allowances added to the demand of the design area",
    "K factor of a head and the pressure at the head, against its minimum flow",
    "pipe sections of the most remote path: internal diameter, flow, coefficient of the formula and loss per metre",
    "pressure at the most remote head, static head and losses of the valve set along the path",
    "water supply or pump curve: the pressure available at the demand flow, against the pressure demanded",
    "tank volume, against the flow and the supply duration of the governing text",
    "hazard class of the installation",
  ],
};

// R71: piping. A water flow, a velocity, a pressure, a power, a volume, a diameter, a slope and the
// thickness of an insulation are the quantities a piping requirement states; a temperature
// difference has no template (no requirement quantity kind holds one: the engine's temperature is
// absolute), the note states it as an input. Their values come from the contract or from the
// deployer's imported texts (R17), never from here.
const PIPING: Dictionary = {
  requirements: [
    { id: "water_flow_min", ...at("volume_flow", "ge", "m3/h") },
    { id: "pipe_velocity_max", ...at("velocity", "le", "m/s") },
    { id: "water_pressure_min", ...at("pressure", "ge", "bar") },
    { id: "network_power_min", ...at("power", "ge", "kW") },
    { id: "vessel_volume_min", ...at("volume", "ge", "l") },
    { id: "pipe_diameter_min", ...at("length", "ge", "mm") },
    { id: "drain_slope_min", ...at("ratio", "ge", "%") },
    { id: "insulation_thickness_min", ...at("length", "ge", "mm") },
  ],
  deliverables: [
    { id: "hydraulic_note", kind: "calculation_note" },
    { id: "network_diagrams", kind: "drawing" },
    { id: "pump_selection", kind: "datasheet" },
    { id: "vessel_selection", kind: "datasheet" },
    { id: "insulation_schedule", kind: "other" },
    { id: "pressure_test_report", kind: "other" },
  ],
  inventoryHints: [
    "water flow, density, heat capacity and temperature difference of a circuit, against the power of the emitters it feeds",
    "pump duty: pressure at the design flow, against the losses of the sections, fittings and components of the network",
    "expansion vessel: water volume, expansion coefficient, initial and final pressures, and the vessel volume",
    "domestic water: number of outlets, base flow of each, simultaneity coefficient and the design flow stated",
    "gravity drain: Strickler coefficient, wetted area, hydraulic radius, slope, and the flow to carry",
    "insulated pipe: conductivity, temperature difference, outer and inner diameters, and the stated heat loss per metre",
    "insulation thickness of the pipes, against the minimum required",
  ],
};

/**
 * The trades with a dictionary: HVAC and smoke control (0.9), electrical power (1.3), low-current
 * systems (1.4), sprinkler systems (1.5), piping (1.6).
 */
export const DICTIONARIES: Partial<Record<Trade, Dictionary>> = {
  hvac: HVAC,
  smoke_control: SMOKE_CONTROL,
  electrical_power: ELECTRICAL_POWER,
  low_current: LOW_CURRENT,
  sprinkler: SPRINKLER,
  piping: PIPING,
};

/** The union of the dictionaries of these trades, each entry once, in the trades' order. */
export function dictionaryOf(trades: readonly (Trade | null)[]): Dictionary {
  const parts = [...new Set(trades)].flatMap((t) => (t && DICTIONARIES[t]) || []);
  const unique = <T extends { id: string }>(xs: T[]) =>
    xs.filter((x, i) => xs.findIndex((y) => y.id === x.id) === i);
  return {
    requirements: unique(parts.flatMap((d) => d.requirements)),
    deliverables: unique(parts.flatMap((d) => d.deliverables)),
    inventoryHints: [...new Set(parts.flatMap((d) => d.inventoryHints))],
  };
}
