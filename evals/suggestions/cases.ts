// The oracle of the suggested links bench (R22a, evals/SUGGESTIONS.md): the links planted in the
// fabricated corpus (tests/fixtures/suggestions.ts), each with the evidence that must be shown, and
// the decoys that must produce nothing. Written before any suggestion code existed.
import type { SgKey } from "../../tests/fixtures/suggestions.ts";

export type Source = "reference" | "value" | "tag";
export type LinkKind = "sizes" | "represents" | "specifies_equipment_of" | "refers_to";

/** One piece of evidence: its source and the key a rejection records (`<source>:<detail>`). */
export type PlantedEvidence = { source: Source; key: string; written?: string };

export type PlantedLink = {
  id: string;
  from: SgKey;
  to: SgKey;
  kind: LinkKind;
  evidence: readonly PlantedEvidence[];
};

const ref = (label: string): PlantedEvidence => ({
  source: "reference",
  key: `reference:${label}`,
});
/** `written`: the value and unit as the datasheet or schedule writes them. */
const value = (v: string, unit: string, written: string): PlantedEvidence => ({
  source: "value",
  key: `value:${v} ${unit}`,
  written,
});
const tag = (t: string): PlantedEvidence => ({ source: "tag", key: `tag:${t}` });

export const PLANTED: readonly PlantedLink[] = [
  {
    id: "L1",
    from: "note-cvc",
    to: "pln-101",
    kind: "sizes",
    evidence: [ref("PLN-CVC-101"), tag("CTA-01"), tag("VEX-02")],
  },
  {
    id: "L2",
    from: "note-cvc",
    to: "ft-301",
    kind: "specifies_equipment_of",
    evidence: [
      ref("FT-CVC-301"),
      value("4500", "m3/h", "4 500 m³/h"),
      value("350", "pa", "350 Pa"),
    ],
  },
  {
    id: "L3",
    from: "note-cvc",
    to: "lst-501",
    kind: "refers_to",
    evidence: [value("4500", "m3/h", "4 500 m³/h")],
  },
  {
    id: "L4",
    from: "note-des",
    to: "ft-401",
    kind: "specifies_equipment_of",
    evidence: [value("12000", "m3/h", "12 000 m³/h")],
  },
  { id: "L5", from: "note-des", to: "pln-201", kind: "sizes", evidence: [tag("DSF-01")] },
  { id: "L6", from: "pln-201", to: "note-des", kind: "refers_to", evidence: [ref("NDC-DES-002")] },
  {
    id: "L7",
    from: "lst-501",
    to: "pln-101",
    kind: "refers_to",
    evidence: [tag("CTA-01"), tag("VEX-02"), tag("VEX-07")],
  },
  {
    id: "L8",
    from: "mod-601",
    to: "ft-301",
    kind: "refers_to",
    evidence: [ref("Fiche technique de la centrale de traitement d'air CTA-01")],
  },
];

/**
 * What must produce no suggestion and no evidence, each with why. A suggestion or an evidence key
 * outside the oracle trips gate G2, so every decoy below is covered by it.
 */
export const DECOYS: readonly { where: SgKey; what: string; why: string }[] = [
  { where: "note-cvc", what: "NDC-CVC-001", why: "the note's own code: no self-link" },
  {
    where: "ft-302",
    what: "XNDC-CVC-001, NDC-CVC-001-B, PLN-CVC-1010",
    why: "longer codes that contain an entry's code",
  },
  { where: "ft-302", what: "1 250 m³/h", why: "the note's 1 248 m³/h rounded: missed by design" },
  { where: "ft-302", what: "0,347 m³/s", why: "the note's 1 248 m³/h converted: missed by design" },
  { where: "ft-302", what: "1 248 Pa", why: "the note's number with another unit" },
  { where: "ft-302", what: "11 248 m³/h", why: "the note's number inside a longer one" },
  {
    where: "ft-302",
    what: "de 900 à 1 248 m³/h",
    why: "a bound of a range is not read (R22's rule)",
  },
  {
    where: "ft-302",
    what: "1.248 m³/h",
    why: "a point before three digits is ambiguous in French (R22's rule)",
  },
  { where: "ft-301", what: "18 kW", why: "the note item stating it was rejected by a person" },
  {
    where: "lst-501",
    what: "900 m³/h",
    why: "the note item stating it is only proposed (the tag VEX-07 of the list is evidence)",
  },
  {
    where: "mod-601",
    what: "4 500 m³/h",
    why: "values are searched on datasheets and schedules only, not on a method statement",
  },
  {
    where: "mod-601",
    what: "plan niveau 2",
    why: "the title of PLN-CVC-102 is too short to be searched",
  },
  { where: "pln-101", what: "VEX-07 (from the note)", why: "only a proposed note item names it" },
  { where: "pln-102", what: "no tag", why: "R21 reads no tag on this drawing" },
  { where: "lst-501", what: "VEX-05", why: "on no drawing" },
];

export type Scenario = {
  name: "tags_on" | "tags_unread" | "tags_switched_off" | "decided";
  /** What the screen says of the equipment tag source. */
  tagSource: "on" | "noTags" | "switchedOff";
  /** R21 reads the drawings as fabricated, or reads no tag on any of them. */
  readings: "as_drawn" | "none_found";
  /** The person's switch of the tag source. */
  tags: boolean;
  /** Links in force and rejections recorded by a person before the suggestions are read. */
  links: readonly { from: SgKey; to: SgKey }[];
  rejected: readonly string[];
  expected: readonly PlantedLink[];
};

const withoutTags = PLANTED.map((l) => ({
  ...l,
  evidence: l.evidence.filter((e) => e.source !== "tag"),
})).filter((l) => l.evidence.length > 0);

export const SCENARIOS: readonly Scenario[] = [
  {
    name: "tags_on",
    tagSource: "on",
    readings: "as_drawn",
    tags: true,
    links: [],
    rejected: [],
    expected: PLANTED,
  },
  {
    name: "tags_unread",
    tagSource: "noTags",
    readings: "none_found",
    tags: true,
    links: [],
    rejected: [],
    expected: withoutTags,
  },
  {
    name: "tags_switched_off",
    tagSource: "switchedOff",
    readings: "as_drawn",
    tags: false,
    links: [],
    rejected: [],
    expected: withoutTags,
  },
  {
    // L2 rejected with its evidence, L4 already linked by a person: neither comes back.
    name: "decided",
    tagSource: "on",
    readings: "as_drawn",
    tags: true,
    links: [{ from: "note-des", to: "ft-401" }],
    rejected: ["L2"],
    expected: PLANTED.filter((l) => l.id !== "L2" && l.id !== "L4"),
  },
];
