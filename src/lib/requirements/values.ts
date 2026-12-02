// Locale-neutral values of the requirements register (step 20). Labels live in src/i18n.

export const QUANTITY_KINDS = [
  "length",
  "area",
  "volume_flow",
  "velocity",
  "pressure",
  "power",
] as const;
export type QuantityKind = (typeof QUANTITY_KINDS)[number];

export const COMPARATORS = ["le", "lt", "ge", "gt"] as const;
export type Comparator = (typeof COMPARATORS)[number];

export const REQUIREMENT_STATUSES = ["proposed", "validated", "rejected"] as const;
export type RequirementStatus = (typeof REQUIREMENT_STATUSES)[number];

/** Units as written in a specification, folded (lower case, superscripts as digits). */
export const foldUnit = (unit: string) =>
  unit.normalize("NFKC").toLowerCase().replace(/\s+/g, "").replace(/²/g, "2").replace(/³/g, "3");

/**
 * The dimension of each unit the engine converts (engine/src/units.rs is authoritative). Used
 * here only to refuse a proposal whose unit does not match its quantity kind.
 */
export const UNIT_KINDS: Record<string, QuantityKind> = {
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
};

/** A threshold as written: digits, one optional decimal comma or point. */
export const THRESHOLD_PATTERN = /^[0-9]{1,12}([.,][0-9]{1,12})?$/;
