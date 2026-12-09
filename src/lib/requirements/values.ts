// Locale-neutral values of the requirements register (step 20). Labels live in src/i18n.

/**
 * The quantity kinds the model may propose (its structured output, src/lib/llm.ts). Unchanged by
 * 0.9, so that the proposals and the evaluation bench stay as they were.
 */
export const PROPOSED_QUANTITY_KINDS = [
  "length",
  "area",
  "volume_flow",
  "velocity",
  "pressure",
  "power",
  "sound_level",
  // R49, electrical power: a cross-section is an `area`, a power factor or a uniformity a
  // `ratio` (validated by a person, never proposed: ratios are not in this list).
  "current",
  "voltage",
  "apparent_power",
  "illuminance",
] as const;

/**
 * Every quantity kind a person may validate: the proposed ones, plus the thresholds of the rules
 * of R20 to R29 (docs/RULES-HVAC.md): quotients of the engine's closed table and plain ratios.
 */
export const QUANTITY_KINDS = [
  ...PROPOSED_QUANTITY_KINDS,
  "ratio",
  "flow_per_occupant",
  "flow_per_area",
  "air_change_rate",
  "power_per_area",
  "pressure_per_length",
  // R57, low-current systems: validated by a person, not proposed (requirement-4 unchanged).
  "device_count",
  "duration",
  "electric_charge",
  // R64, sprinkler systems: the K factor of a head and a volume (a tank, its reserve); validated by
  // a person, not proposed.
  "k_factor",
  "volume",
  // R71, piping: the loss per metre of an insulated pipe, in W/m; validated by a person, not
  // proposed.
  "power_per_length",
  // R107, R108, R113 (calculation models after the 1.7 audit): validated by a person, not proposed.
  "specific_fan_power",
  "specific_enthalpy",
  "adiabatic_factor",
  "let_through_energy",
] as const;
export type QuantityKind = (typeof QUANTITY_KINDS)[number];

export const COMPARATORS = ["le", "lt", "ge", "gt"] as const;
export type Comparator = (typeof COMPARATORS)[number];

/** Units as written in a specification, folded (lower case, superscripts as digits). */
export const foldUnit = (unit: string) =>
  unit.normalize("NFKC").toLowerCase().replace(/\s+/g, "").replace(/²/g, "2").replace(/³/g, "3");

/**
 * The dimension of each unit the engine converts (engine/src/units.rs is authoritative). Used
 * here only to refuse a proposal whose unit does not match its quantity kind.
 */
export const UNIT_KINDS: Record<string, (typeof PROPOSED_QUANTITY_KINDS)[number]> = {
  m: "length",
  cm: "length",
  mm: "length",
  m2: "area",
  cm2: "area",
  mm2: "area",
  "m3/h": "volume_flow",
  "m3/s": "volume_flow",
  "l/s": "volume_flow",
  "l/h": "volume_flow",
  "m/s": "velocity",
  pa: "pressure",
  kpa: "pressure",
  bar: "pressure",
  w: "power",
  kw: "power",
  "db(a)": "sound_level",
};

/**
 * The electrical units of R49, as the engine converts them (engine/src/units.rs). Apart from
 * `UNIT_KINDS` because the readers that match units in any case (link suggestions, the
 * assistant's contradictions) must not take "a", also a French word ("le local 12 a une
 * surface"); the datasheet comparison reads them only as written (R55, ELECTRICAL_UNITS_WRITTEN).
 */
export const ELECTRICAL_UNIT_KINDS: Record<string, (typeof PROPOSED_QUANTITY_KINDS)[number]> = {
  a: "current",
  ka: "current",
  ma: "current",
  v: "voltage",
  kv: "voltage",
  va: "apparent_power",
  kva: "apparent_power",
  lx: "illuminance",
  lux: "illuminance",
};

/** Every unit the engine converts with its quantity kind: the requirements and the note reader. */
export const ENGINE_UNIT_KINDS: Record<string, (typeof PROPOSED_QUANTITY_KINDS)[number]> = {
  ...UNIT_KINDS,
  ...ELECTRICAL_UNIT_KINDS,
};

/**
 * The electrical units as a document must write them to be read without a person (R55, the
 * datasheet comparison): folding would read "a" (a French word) as the ampere and "MA" (mega) as
 * the milliampere.
 */
export const ELECTRICAL_UNITS_WRITTEN: ReadonlySet<string> = new Set([
  "A",
  "kA",
  "mA",
  "V",
  "kV",
  "VA",
  "kVA",
  "lx",
  "lux",
]);

/**
 * The low-current units the datasheet comparison reads (R62): the battery capacity in ampere-hours
 * and the durations of a standby or an alarm. Apart from `ENGINE_UNIT_KINDS`, which the
 * requirement proposals and the note reader take (the note reader has its own, wider list, R57):
 * a datasheet states them only as written, never in any case. "s" (seconds) and "u" (a number of
 * devices) are not read on a datasheet, too ambiguous: such a value stays to compare.
 */
export const LOW_CURRENT_UNIT_KINDS: Record<string, QuantityKind> = {
  ah: "electric_charge",
  mah: "electric_charge",
  h: "duration",
  min: "duration",
};

/**
 * The low-current units as a document must write them to be read without a person: "MAh" (mega)
 * would fold to the milliampere-hour, "H" and "MIN" are not the units of a duration.
 */
export const LOW_CURRENT_UNITS_WRITTEN: ReadonlySet<string> = new Set(["Ah", "mAh", "h", "min"]);

/**
 * The sprinkler units the datasheet comparison reads (R69, docs/RULES-SPRINKLER.md, "Units"): a
 * flow in litres per minute, a density in millimetres per minute or litres per minute per square
 * metre, the K factor of a head (a dimension of its own: it compares with another K factor and
 * with nothing else), a pressure in millibars and a linear loss per metre. Folded, so that the
 * lower-case and the capital L are both the litre; a capital M before a letter is a mega prefix and
 * is refused (`megaPrefix`), never read as milli. Only the spellings of the K factor listed here
 * are read (`l/min/bar0.5`, `l/min/bar^0.5`); another one (`l/min/bar½`, `l/min/√bar`, the
 * American `gpm/psi^0.5`) leaves the value to a person. Apart from `ENGINE_UNIT_KINDS`, which the
 * requirement proposals and the note reader take.
 */
export const SPRINKLER_UNIT_KINDS: Record<string, QuantityKind> = {
  "l/min": "volume_flow",
  "mm/min": "flow_per_area",
  "l/min/m2": "flow_per_area",
  "l/min/bar0.5": "k_factor",
  "l/min/bar^0.5": "k_factor",
  mbar: "pressure",
  "pa/m": "pressure_per_length",
  "kpa/m": "pressure_per_length",
  "bar/m": "pressure_per_length",
  "mbar/m": "pressure_per_length",
};

/** Whether a unit is one of the sprinkler units of R69, folded. */
export const sprinklerUnit = (unit: string) => foldUnit(unit) in SPRINKLER_UNIT_KINDS;

/**
 * The piping units the datasheet comparison reads (R78, docs/RULES-PIPING.md, "Units"): a metre of
 * water column (`mCE`, also written `m CE`, exactly 9.80665 kPa), the litre of a vessel and a loss
 * per metre of insulated pipe (a dimension of its own: it compares with another loss per metre and
 * with nothing else). Folded, so that the capital L is the litre; a capital M before a letter is a
 * mega prefix (`MCE`, `M CE`) and is refused (`megaPrefix`), never read as milli. A unit that goes
 * on (`W/m.K`, `W/m2`, `W/mK`) is another unit and is never read. Apart from `ENGINE_UNIT_KINDS`,
 * which the requirement proposals and the note reader take: the note reader has its own list
 * (R71) and the proposals do not read these units.
 */
export const PIPING_UNIT_KINDS: Record<string, QuantityKind> = {
  mce: "pressure",
  l: "volume",
  "w/m": "power_per_length",
};

/** Whether a unit is one of the piping units of R78, folded ("m CE" is "mce"). */
export const pipingUnit = (unit: string) => foldUnit(unit) in PIPING_UNIT_KINDS;

/**
 * The units read only as written, in their case (R55 electrical, R62 low-current), and, of them,
 * those that are never read before a number: "A" (the French range word "3 A 4 SEMAINES"), "h" and
 * "min" (a clock time "14 h 30", the hours of "1 h 30 min").
 */
export const unitWrittenExactly = (unit: string) =>
  foldUnit(unit) in ELECTRICAL_UNIT_KINDS || foldUnit(unit) in LOW_CURRENT_UNIT_KINDS;
export const unitWrittenAsRead = (unit: string) =>
  ELECTRICAL_UNITS_WRITTEN.has(unit) || LOW_CURRENT_UNITS_WRITTEN.has(unit);
export const neverBeforeANumber = (unit: string) => unit === "A" || unit === "h" || unit === "min";

/**
 * A capital M before a letter (MW, MVA, MA): a mega prefix, which folding would turn into milli.
 * The engine refuses it (engine/src/units.rs, `mega_prefix`); a capital M before a digit or a
 * sign (M3/h, M/s) is the metre.
 */
export const megaPrefix = (unit: string) => /^\s*M\s*\p{L}/u.test(unit.normalize("NFKC"));

/** The quantity kind of a unit the engine converts, as the engine reads it, or null. */
export function engineUnitKind(unit: string): (typeof PROPOSED_QUANTITY_KINDS)[number] | null {
  return megaPrefix(unit) ? null : (ENGINE_UNIT_KINDS[foldUnit(unit)] ?? null);
}

/**
 * The quantity kind of a unit the datasheet comparison converts: the engine's (`engineUnitKind`),
 * the low-current units of R62, the sprinkler units of R69 and the piping units of R78, or null (a
 * mega prefix included).
 */
export function datasheetUnitKind(unit: string): QuantityKind | null {
  return (
    engineUnitKind(unit) ??
    (megaPrefix(unit)
      ? null
      : (LOW_CURRENT_UNIT_KINDS[foldUnit(unit)] ??
        SPRINKLER_UNIT_KINDS[foldUnit(unit)] ??
        PIPING_UNIT_KINDS[foldUnit(unit)] ??
        null))
  );
}

/**
 * A value as written (threshold, tolerance, input value), as engine/src/lib.rs reads it: at most
 * 12 integer digits, ungrouped or grouped by three with a space, a no-break space or a narrow
 * no-break space ("2 000", "12 500,5"), then one optional decimal comma or point and at most 12
 * digits. The limits count digits, not separators. Mirrored in the database checks.
 */
export const THRESHOLD_PATTERN =
  /^(?:[0-9]{1,12}|[0-9]{1,3}(?:[ \u00a0\u202f][0-9]{3}){1,3})(?:[.,][0-9]{1,12})?$/;

/** The separators of a grouped value, to remove them. */
export const GROUP_SEPARATORS = /[ \u00a0\u202f]/g;

/**
 * The threshold and its unit as written, on number boundaries, in the passage. Both sides are
 * NFKC-folded for the match only, so a threshold grouped with a no-break space matches.
 */
export function thresholdWritten(passage: string, threshold: string, unit: string): boolean {
  const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const folded = passage.normalize("NFKC").toLowerCase();
  // R78: a metre of water column may carry one space inside ("12 m CE").
  const written = foldUnit(unit) === "mce" ? "m ?ce" : escapeRegExp(foldUnit(unit));
  return new RegExp(
    // Not the tail of a grouped number ("1 500"), nor a unit that goes on ("m" of "m/s").
    `(?<![\\d.,]|\\d[\\s\\u00a0\\u202f])${escapeRegExp(threshold.normalize("NFKC"))}\\s*${written}(?![\\p{L}\\p{N}/])`,
    "u",
  ).test(folded);
}
