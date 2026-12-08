// Numbers and units as a calculation note writes them (R19). Pure functions, no I/O.

import { ENGINE_UNIT_KINDS, foldUnit, type QuantityKind } from "../requirements/values";

/**
 * Units read after a number, as written, longest first so that "m³/h" wins over "m". Each is
 * stored folded (`foldUnit`); the quantity kind is the engine's when the engine converts the unit
 * (`ENGINE_UNIT_KINDS`), else null: the value is still listed, a rule cannot read it yet.
 */
const WRITTEN_UNITS = [
  // Sprinkler systems (R64), before the units they start with ("l/min" before "l/s" is no matter,
  // but "l/min/m²" and the K factor must win over "l/min"): the K factor of a head, a density in
  // litres per minute per square metre or millimetres per minute, a flow in litres per minute.
  ...(["l", "L"] as const).flatMap((l) => [
    `${l}/min/bar^0.5`,
    `${l}/min/bar0.5`,
    `${l}/min/bar^\u00bd`,
    `${l}/min/bar\u00bd`,
    `${l}/min/\u221abar`,
    `${l}/(min.bar0.5)`,
    `${l}/(min.bar^0.5)`,
    `${l}/min/m\u00b2`,
    `${l}/min/m2`,
    `${l}/(min.m\u00b2)`,
    `${l}/(min.m2)`,
    `${l}/(min\u00b7m\u00b2)`,
    `${l}/(min\u00b7m2)`,
    `${l}/min`,
  ]),
  "mm/min",
  // A slope per metre (R71), before the length "mm" and "cm" they start with.
  "mm/m",
  "cm/m",
  // Volume flows, also per person or per area (ratios of R20).
  "m³/h/pers",
  "m3/h/pers",
  "m³/h.pers",
  "m3/h.pers",
  "m³/(h.pers)",
  "m3/(h.pers)",
  "m³/h/m²",
  "m3/h/m2",
  "m³/h.m²",
  "m3/h.m2",
  "m³/h",
  "m3/h",
  "m³/s",
  "m3/s",
  "l/s",
  "L/s",
  "l/h",
  "L/h",
  "vol/h",
  "l/s/pers",
  "L/s/pers",
  "l/s/m²",
  "l/s/m2",
  "1/h",
  // Density, specific heat, volume, occupants (R19a: every unit the engine converts).
  "kg/m³",
  "kg/m3",
  "kJ/(kg.K)",
  "kJ/(kg·K)",
  "kJ/kg/K",
  "J/(kg.K)",
  "J/(kg·K)",
  "J/kg/K",
  "m³",
  "m3",
  "pers",
  // Thermal transmittances and the heat capacity of air (R29a), before W/m² and kJ.
  "W/(m².K)",
  "W/(m²·K)",
  "W/(m2.K)",
  "W/(m2·K)",
  "W/m²/K",
  "W/m2/K",
  "W/(m.K)",
  "W/(m·K)",
  "W/m/K",
  // The same conductivity written another way (review of 1.6, S2), before "W/m" which would cut
  // it short and read it as a loss per metre of pipe: folded to the engine's "w/(m.k)" below. A
  // difference in degrees Celsius is a number of kelvin.
  "W/(m.°C)",
  "W/(m·°C)",
  "W/(m°C)",
  "W/m.K",
  "W/m·K",
  "W/m K",
  "W/m\u00a0K",
  "W/m\u202fK",
  "W/mK",
  "W/m-K",
  "W/m.°C",
  "W/m·°C",
  "W/m °C",
  "W/m\u00a0°C",
  "W/m\u202f°C",
  "W/m°C",
  "Wh/(m³.K)",
  "Wh/(m³·K)",
  "Wh/(m3.K)",
  "Wh/(m3·K)",
  "kJ/(m³.K)",
  "kJ/(m3.K)",
  "J/(m³.K)",
  "J/(m3.K)",
  // Velocity, pressure, linear pressure drop.
  "m/s",
  "Pa/m",
  "kPa/m",
  "mbar/m",
  "bar/m",
  "kPa",
  "mbar",
  "bar",
  "Pa",
  // A metre of water column (R71), before the metre it starts with. Only the lower-case m: a
  // capital M before a letter is a mega prefix, never read (the engine refuses it too).
  // A head per metre of pipe is listed as written, with no kind: the engine does not convert it,
  // so no rule reads it, and it is never read as a head (review of 1.6, S2).
  "mCE/m",
  "m CE/m",
  "m\u00a0CE/m",
  "m\u202fCE/m",
  "mWC/m",
  "m WC/m",
  "m\u00a0WC/m",
  "m\u202fWC/m",
  "mCE",
  "m CE",
  "m\u00a0CE",
  "m\u202fCE",
  "mWC",
  "m WC",
  "m\u00a0WC",
  "m\u202fWC",
  // Power, power per area, per length, energy. "W/m" after "W/m/K" and "W/(m.K)" above, which it
  // would otherwise cut short.
  "W/m²",
  "W/m2",
  "W/m",
  "kWh",
  "kW",
  "MW",
  "W",
  // Sound.
  "dB(A)",
  "dBA",
  "dB",
  // Kinematic viscosity (R25a), before the areas it starts with.
  "mm²/s",
  "mm2/s",
  "m²/s",
  "m2/s",
  // Lengths and areas.
  "mm²",
  "mm2",
  "cm²",
  "cm2",
  "m²",
  "m2",
  "mm",
  "cm",
  "m",
  // A volume in litres (R74: the vessel and the water volume of an installation), after every unit
  // that starts with it ("l/s", "l/min", "l/h"), the engine reading both cases as the litre.
  "l",
  "L",
  // Battery capacities (R59), before the ampere they start with.
  "mAh",
  "Ah",
  // Electrical power (R49), case as written: "A" and "V" only in capitals, never the word "a".
  "kVA",
  "VA",
  "kV",
  "kA",
  "mA",
  "lux",
  "lx",
  "V",
  "A",
  // Resistivity, reactance per length, resistance (R52, R53), Ω as U+03A9 or U+2126.
  "Ω.mm²/m",
  "Ω·mm²/m",
  "Ω.mm2/m",
  "Ω·mm2/m",
  "ohm.mm2/m",
  "Ω.m",
  "Ω·m",
  "mΩ/m",
  "Ω/km",
  "Ω/m",
  "mΩ",
  "Ω",
  "Ω.mm²/m",
  "Ω·mm²/m",
  "mΩ/m",
  "Ω/km",
  "Ω/m",
  "mΩ",
  "Ω",
  // Temperatures, ratios.
  "°C",
  "K",
  "%",
  // Durations and numbers of devices (R57), lower case as written: "12 u", "72 h", "30 min".
  "min",
  "h",
  "s",
  "u",
] as const;

/** Spellings folded to the one the engine reads. */
const ALIASES: Record<string, string> = {
  dba: "db(a)",
  "m3/(h.pers)": "m3/h/pers",
  "m3/h.pers": "m3/h/pers",
  "m3/h.m2": "m3/h/m2",
  // The K factor of a head, one way or another (R64); the engine reads the first spelling.
  "l/min/bar1\u20442": "l/min/bar0.5",
  "l/min/bar^1\u20442": "l/min/bar0.5",
  "l/min/bar^0.5": "l/min/bar0.5",
  "l/min/bar^0,5": "l/min/bar0.5",
  "l/min/\u221abar": "l/min/bar0.5",
  "l/(min.bar0.5)": "l/min/bar0.5",
  "l/(min.bar^0.5)": "l/min/bar0.5",
  // A thermal conductivity, one way or another: the engine reads "w/(m.k)" (review of 1.6, S2).
  "w/m.k": "w/(m.k)",
  "w/m\u00b7k": "w/(m.k)",
  "w/mk": "w/(m.k)",
  "w/m-k": "w/(m.k)",
  "w/m.\u00b0c": "w/(m.k)",
  "w/m\u00b7\u00b0c": "w/(m.k)",
  "w/m\u00b0c": "w/(m.k)",
  "w/(m.\u00b0c)": "w/(m.k)",
  "w/(m\u00b7\u00b0c)": "w/(m.k)",
  "w/(m\u00b0c)": "w/(m.k)",
};

/**
 * The units a note's values may carry for a rule: the engine's, the unweighted decibel of the
 * acoustic rules (R26: a band's level or correction, an attenuation) and the low-current units. The decibel stays out of
 * `ENGINE_UNIT_KINDS`, which the requirements and the datasheet comparison read: an unweighted
 * level is never compared with a bound in dB(A) there.
 */
const NOTE_UNIT_KINDS: Record<string, QuantityKind> = {
  ...ENGINE_UNIT_KINDS,
  db: "sound_level",
  // R57: kept out of `ENGINE_UNIT_KINDS` for the same reason: the requirement proposals do not
  // read them. The datasheet comparison reads Ah, mAh, h and min only as written, from its own
  // list (R62, `LOW_CURRENT_UNIT_KINDS`), never s or u.
  u: "device_count",
  h: "duration",
  min: "duration",
  s: "duration",
  ah: "electric_charge",
  mah: "electric_charge",
  // R64: kept out of `ENGINE_UNIT_KINDS` as R57 did: the requirement proposals and the datasheet
  // comparison do not read them.
  "l/min": "volume_flow",
  "mm/min": "flow_per_area",
  "l/min/m2": "flow_per_area",
  "l/(min.m2)": "flow_per_area",
  "l/(min\u00b7m2)": "flow_per_area",
  "l/min/bar0.5": "k_factor",
  // R71 to R77: piping.
  l: "volume",
  mce: "pressure",
  mwc: "pressure",
  "mm/m": "ratio",
  "cm/m": "ratio",
  "w/m": "power_per_length",
};

/** A unit as written to its stored form and the engine's quantity kind, if any. */
export function canonicalUnit(written: string): { unit: string; kind: QuantityKind | null } {
  const folded = foldUnit(written);
  const unit = ALIASES[folded] ?? folded;
  return { unit, kind: NOTE_UNIT_KINDS[unit] ?? null };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/**
 * What after a bare metre makes it a head in metres of water column and no length: "12 m C.E.",
 * "12 m ce", "12 m wc", "12 m H2O", "12 m de colonne d'eau", "12 m d'eau" (the spellings "m CE",
 * "m WC" are units of their own, listed before; review of 1.6, S2). Case as written, so that
 * "central" and "de long" stay lengths.
 */
const HEAD_AFTER_METRE =
  "[ \\u00a0\\u202f]*(?:[cC]\\.?[eE](?![\\p{L}\\p{N}])|[wW][cC](?![\\p{L}\\p{N}])|[hH]2[oO](?![\\p{L}\\p{N}])|[dD](?:[eE][ \\u00a0\\u202f]+(?:[lL][aA][ \\u00a0\\u202f]+)?[cC][oO][lL][oO][nN][nN][eE]|['\\u2019][ \\u00a0\\u202f]*[eE][aA][uU]))";
const UNIT_ALTERNATION = WRITTEN_UNITS.map((u) =>
  u === "m" ? `m(?!${HEAD_AFTER_METRE})` : escapeRegExp(u),
).join("|");
/**
 * A unit ends where no letter, digit or superscript follows ("m" must not read "mois"), and where
 * no slash, point or middle dot followed by a letter or a degree sign goes on ("0,012 m/m",
 * "100 W/K", "5 Pa.s": another unit; review of 1.6, S2).
 */
const UNIT_END = "(?![\\p{L}\\p{N}²³]|[/.·][\\p{L}°])";

/** A whole cell or text that is only a unit, optionally in brackets: "m³/h", "(Pa)", "[kW]". */
const UNIT_ONLY = new RegExp(`^[([]?\\s*(${UNIT_ALTERNATION})\\s*[)\\]]?$`, "u");
/** A unit stated in a label or a column header: "Débit (m³/h)", "Pression [Pa]", "en kW". */
const UNIT_IN_LABEL = new RegExp(
  `(?:\\(\\s*(${UNIT_ALTERNATION})\\s*\\)|\\[\\s*(${UNIT_ALTERNATION})\\s*\\]|\\ben\\s+(${UNIT_ALTERNATION})${UNIT_END}\\s*$)`,
  "u",
);

/**
 * The unit a cell holds alone, or null. A lone "l" or "L" is a litre only in brackets ("(l)",
 * "[L]"), or where the caller says it is a unit (a number format): the one letter is as often the
 * symbol of a length or a row label ("L | h" is a header of symbols, review of 1.6, S2).
 */
export function unitOnly(text: string, { bareLitre = false } = {}): string | null {
  const unit = UNIT_ONLY.exec(text.trim())?.[1] ?? null;
  if ((unit === "l" || unit === "L") && !bareLitre && !/[()[\]]/.test(text)) return null;
  return unit;
}

export function unitInLabel(text: string): string | null {
  const m = UNIT_IN_LABEL.exec(text);
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

/**
 * A number as written: an optional sign, digits ungrouped or grouped by three with a space, a
 * no-break space or a narrow no-break space ("12 500"), then an optional decimal part. In English,
 * a comma also groups ("12,500") and only a point is decimal. Not preceded by a letter, a digit or
 * a separator, so the "400" of "F400" or the "01" of "CTA01" is no number.
 */
const NUMBER_FR = "(?:\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3})+|\\d+)(?:[.,]\\d+)?";
const NUMBER_EN = "(?:\\d{1,3}(?:[ \\u00a0\\u202f,]\\d{3})+|\\d+)(?:\\.\\d+)?";
const SIGN = "[-\\u2212]?";
const NOT_AFTER = "(?<![\\p{L}\\p{N}.,_/\\-\\u2212])";

export type NoteLanguage = "fr" | "en";

const numberSource = (language: NoteLanguage) => (language === "en" ? NUMBER_EN : NUMBER_FR);

/** A number then a unit: "2 000 m³/h", "12,5 kW", "-20 Pa". */
const buildValueWithUnit = (language: NoteLanguage) =>
  new RegExp(
    `${NOT_AFTER}(${SIGN}${numberSource(language)})[ \\u00a0\\u202f]?(${UNIT_ALTERNATION})${UNIT_END}`,
    "gu",
  );

/** A unit in a label then a number: "Débit (m³/h) : 450". */
const buildLabelThenValue = (language: NoteLanguage) =>
  new RegExp(
    `(?:\\(\\s*(${UNIT_ALTERNATION})\\s*\\)|\\[\\s*(${UNIT_ALTERNATION})\\s*\\])\\s*[:=]\\s*(${SIGN}${numberSource(language)})(?![\\p{L}\\p{N}²³])`,
    "gu",
  );

/** A cell that is only a number. */
const buildBareNumber = (language: NoteLanguage) =>
  new RegExp(`^(${SIGN}${numberSource(language)})$`, "u");

/**
 * A pure number at the end of a line, after a label and a colon or an equals sign, with no unit:
 * "Coefficient de Hazen-Williams C = 120", "cos φ : 0,85". Only the last number of the line, and
 * only when the label holds two letters in a row.
 */
const buildLabelledPureNumber = (language: NoteLanguage) =>
  new RegExp(`^(.*\\p{L}{2}.*?)\\s*[:=]\\s*(${SIGN}${numberSource(language)})\\s*\\.?$`, "u");

/** Compiled once per language; `matchAll` and `exec` without the g flag keep no state here. */
const PATTERNS = Object.fromEntries(
  (["fr", "en"] as const).map((language) => [
    language,
    {
      valueWithUnit: buildValueWithUnit(language),
      labelThenValue: buildLabelThenValue(language),
      bareNumber: buildBareNumber(language),
      labelledPureNumber: buildLabelledPureNumber(language),
    },
  ]),
) as Record<
  NoteLanguage,
  { valueWithUnit: RegExp; labelThenValue: RegExp; bareNumber: RegExp; labelledPureNumber: RegExp }
>;

export type NumberReading = {
  /** Ungrouped, point as decimal mark, "-" as sign: "2000", "12.5", "-20". */
  value: string;
  /**
   * True when the only separator is a comma or a point followed by exactly three digits
   * ("1,200", "1.200"): a decimal mark in French, a digit group in English. A person decides.
   */
  ambiguous: boolean;
};

/** Digits the engine reads at most, before and after the decimal mark (THRESHOLD_PATTERN). */
const MAX_DIGITS = 12;

/** A number as written to its value, or null when it has more digits than the engine reads. */
export function readNumber(written: string, language: NoteLanguage = "fr"): NumberReading | null {
  const negative = /^[-−]/.test(written);
  let body = written.replace(/^[-−]/, "").replace(/[   ]/g, "");
  if (language === "en") body = body.replace(/,(?=\d{3}(?!\d))/g, "");
  const ambiguous = /^\d{1,3}[.,]\d{3}$/.test(written.replace(/^[-−]/, ""));
  const [integer = "", fraction] = body.replace(",", ".").split(".");
  if (!/^\d+$/.test(integer) || (fraction !== undefined && !/^\d+$/.test(fraction))) return null;
  const trimmed = integer.replace(/^0+(?=\d)/, "");
  if (trimmed.length > MAX_DIGITS || (fraction?.length ?? 0) > MAX_DIGITS) return null;
  const value = `${negative ? "-" : ""}${trimmed}${fraction !== undefined ? `.${fraction}` : ""}`;
  return { value, ambiguous };
}

/**
 * A number stored in a workbook, as text: its shortest form when the engine reads it, else
 * rounded to 12 decimals (`rounded`), or null when it is not finite or too large.
 */
export function storedNumber(n: number): { text: string; rounded: boolean } | null {
  if (!Number.isFinite(n)) return null;
  const plain = String(n);
  if (!/e/i.test(plain)) {
    const [integer = "", fraction = ""] = plain.replace("-", "").split(".");
    if (integer.length > MAX_DIGITS) return null;
    if (fraction.length <= MAX_DIGITS) return { text: plain, rounded: false };
  }
  if (Math.abs(n) >= 10 ** MAX_DIGITS) return null;
  const fixed = n.toFixed(MAX_DIGITS).replace(/\.?0+$/, "");
  return { text: fixed === "-0" ? "0" : fixed, rounded: true };
}

/** Moves the decimal point of a value written as `readNumber` gives it, two places right. */
export function percentOf(value: string): string {
  const negative = value.startsWith("-");
  const [integer = "0", fraction = ""] = value.replace("-", "").split(".");
  const digits = `${integer}${fraction.padEnd(2, "0")}`;
  const point = integer.length + 2;
  const whole = digits.slice(0, point).replace(/^0+(?=\d)/, "");
  const rest = digits.slice(point).replace(/0+$/, "");
  return `${negative && /[1-9]/.test(digits) ? "-" : ""}${whole}${rest ? `.${rest}` : ""}`;
}

export type InlineMatch = {
  /** Offset of the passage in the text, and the passage: what is written, number and unit. */
  offset: number;
  passage: string;
  number: string;
  unitWritten: string;
  /** Where the unit comes from: right after the number, or the label before it. */
  unitSource: "inline" | "label";
};

/**
 * A litre that is none (review of 1.6, S2): a steel grade ("inox 316 L", "304L"), a symbol before
 * an equals sign ("Tronçon 3 L = 12 m") and the article before an apostrophe ("2 l'emporte").
 */
const misreadLitre = (unit: string, number: string, after: string) =>
  (unit === "l" || unit === "L") &&
  (number === "304" || number === "316" || /^\s*=/.test(after) || /^['\u2019]/.test(after));

/** Every number with a unit in a text, in order, overlapping matches dropped. */
export function inlineValues(text: string, language: NoteLanguage = "fr"): InlineMatch[] {
  const found: InlineMatch[] = [];
  for (const m of text.matchAll(PATTERNS[language].valueWithUnit)) {
    const [passage, number = "", unitWritten = ""] = m;
    if (misreadLitre(unitWritten, number, text.slice(m.index + passage.length))) continue;
    found.push({ offset: m.index, passage, number, unitWritten, unitSource: "inline" });
  }
  for (const m of text.matchAll(PATTERNS[language].labelThenValue)) {
    const number = m[3] ?? "";
    const unitWritten = m[1] ?? m[2] ?? "";
    const offset = m.index + m[0].length - number.length;
    found.push({ offset, passage: number, number, unitWritten, unitSource: "label" });
  }
  found.sort((a, b) => a.offset - b.offset);
  const kept: InlineMatch[] = [];
  for (const match of found) {
    const last = kept.at(-1);
    if (last && match.offset < last.offset + last.passage.length) continue;
    kept.push(match);
  }
  return kept;
}

/**
 * A pure number written without a unit after its label at the end of a line (R64 to R67
 * follow-up): the label, the number and the number's offset in the text, or null. A person
 * validates the value; it can only fill an input the engine reads as a pure number.
 */
export function labelledPureNumberOf(
  text: string,
  language: NoteLanguage = "fr",
): { label: string; number: string; offset: number } | null {
  const m = PATTERNS[language].labelledPureNumber.exec(text);
  if (!m) return null;
  const label = m[1] ?? "";
  // Not a pure number (expert review of 1.5): a label that names a unit ("en %", "(mm)",
  // "[mbar/m]") or ends with any bracketed token ("(gpm)"), a label ending with a digit ("DN 50 =
  // 2", the "1" of "Pente : 1:2"), or a second separator ("Heure : 14:30").
  const trimmed = label.trim();
  if (
    unitInLabel(trimmed) !== null ||
    /[)\]]$/u.test(trimmed) ||
    /\p{N}$/u.test(trimmed) ||
    /[:=]/u.test(trimmed)
  )
    return null;
  const number = m[2] ?? "";
  const offset = text.lastIndexOf(number);
  return { label: label.trim(), number, offset };
}

/** The number of a cell that holds only a number, or null. */
export function bareNumberOf(text: string, language: NoteLanguage = "fr"): string | null {
  return PATTERNS[language].bareNumber.exec(text.trim())?.[1] ?? null;
}

/**
 * Fire resistance and smoke fan classes, as written: "EI 120", "EI 60 (ve ho i↔o) S", "E600 120",
 * "F400 120". Read for the classification match of R20; the passage is the whole class.
 */
const CLASS =
  /(?<![\p{L}\p{N}])(?:(?:R?EI|EW|E)\s?(?:15|20|30|45|60|90|120|180|240|360)(?:\s?S)?|E\s?600\s?(?:30|60|90|120)|F\s?(?:200|300|400|600|842)\s?(?:30|60|90|120))(?![\p{L}\p{N}])/gu;

export function classesIn(text: string): { offset: number; passage: string; value: string }[] {
  return [...text.matchAll(CLASS)].map((m) => ({
    offset: m.index,
    passage: m[0],
    value: m[0].replace(/\s+/g, " "),
  }));
}

/**
 * Candidate equipment or zone tags: two to five capitals, an optional space or hyphen, one to
 * three digits and an optional letter ("CTA 01", "VE-12", "ZD 1"). Prefixes of standards,
 * classes and pipe sizes are not tags. Only candidates: a person confirms them.
 */
const TAG = /(?<![\p{L}\p{N}])([A-Z]{2,5})[ -]?(\d{1,3}[A-Z]?)(?![\p{L}\p{N}])/gu;
const NOT_TAGS = new Set([
  "NF",
  "EN",
  "ISO",
  "DTU",
  "DN",
  "PN",
  "IP",
  "CE",
  "EI",
  "REI",
  "EW",
  "CR",
  "PV",
  "ERP",
  "IGH",
  "CCTP",
  "CCAP",
  "DPGF",
  "RT",
  "RE",
  "HT",
  "TTC",
  "LOT",
  "ART",
  "IND",
  "PAGE",
]);

export function tagsIn(text: string): string[] {
  const tags: string[] = [];
  for (const m of text.matchAll(TAG)) {
    const [whole, prefix = ""] = m;
    if (NOT_TAGS.has(prefix)) continue;
    if (!tags.includes(whole)) tags.push(whole);
  }
  return tags;
}
