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

/** The trades with a dictionary: HVAC and smoke control (0.9). Others come with R49 onwards. */
export const DICTIONARIES: Partial<Record<Trade, Dictionary>> = {
  hvac: HVAC,
  smoke_control: SMOKE_CONTROL,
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
