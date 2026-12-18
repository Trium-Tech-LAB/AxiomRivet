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
  "m³/(h.m²)",
  "m3/(h.m2)",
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
  "l/(s.m²)",
  "l/(s.m2)",
  "L/(s.m²)",
  "L/(s.m2)",
  "l/(s.pers)",
  "L/(s.pers)",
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
  // The same transmittance written without brackets, before "W/m²" which would cut it short and
  // read it as a power per area: folded to the engine's "w/(m2.k)" below. A difference in degrees
  // Celsius is a number of kelvin.
  ...(["m²", "m2"] as const).flatMap((m2) => [
    `W/(${m2}.°C)`,
    `W/(${m2}·°C)`,
    `W/(${m2}°C)`,
    `W/${m2}.K`,
    `W/${m2}·K`,
    `W/${m2} K`,
    `W/${m2}\u00a0K`,
    `W/${m2}\u202fK`,
    `W/${m2}K`,
    `W/${m2}.°C`,
    `W/${m2}·°C`,
    `W/${m2}/°C`,
    `W/${m2} °C`,
    `W/${m2}\u00a0°C`,
    `W/${m2}\u202f°C`,
    `W/${m2}°C`,
  ]),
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
  // The decapascal of fan and smoke control notes and the hectopascal, as written: a capital D
  // or H is no such prefix.
  "daPa",
  "hPa",
  "Pa",
  // A metre of water column (R71), before the metre it starts with. Only the lower-case m: a
  // capital M before a letter is a mega prefix, never read (the engine refuses it too).
  // A head per metre of pipe is listed as written, with no kind: the engine does not convert it,
  // so no rule reads it, and it is never read as a head (review of 1.6, S2).
  // A millimetre of water column, before the millimetre it starts with; per metre of pipe it is
  // listed with no kind, as the metre of water column per metre is.
  ...(["CE", "WC"] as const).flatMap((ce) => [
    `mm${ce}/m`,
    `mm ${ce}/m`,
    `mm\u00a0${ce}/m`,
    `mm\u202f${ce}/m`,
    `mm${ce}`,
    `mm ${ce}`,
    `mm\u00a0${ce}`,
    `mm\u202f${ce}`,
  ]),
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
  // R107: a specific fan power, read whole before the power it starts with (the audit of 1.7
  // found one read as a power). R108: a specific enthalpy.
  "W/(m³/s)",
  "W/(m3/s)",
  "kW/(m³/s)",
  "kW/(m3/s)",
  "W/(m³/h)",
  "W/(m3/h)",
  "W/(l/s)",
  "W.s/m³",
  "W.s/m3",
  "kJ/kg",
  "J/kg",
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
  // R113: a let-through energy, before the ampere it starts with.
  "kA²s",
  "kA2s",
  "A²s",
  "A2s",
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
  // A thermal transmittance, one way or another: the engine reads "w/(m2.k)".
  "w/m2.k": "w/(m2.k)",
  "w/m2\u00b7k": "w/(m2.k)",
  "w/m2k": "w/(m2.k)",
  "w/m2.\u00b0c": "w/(m2.k)",
  "w/m2\u00b7\u00b0c": "w/(m2.k)",
  "w/m2/\u00b0c": "w/(m2.k)",
  "w/m2\u00b0c": "w/(m2.k)",
  "w/(m2.\u00b0c)": "w/(m2.k)",
  "w/(m2\u00b7\u00b0c)": "w/(m2.k)",
  "w/(m2\u00b0c)": "w/(m2.k)",
  // A flow per area or per person in brackets.
  "l/(s.m2)": "l/s/m2",
  "m3/(h.m2)": "m3/h/m2",
  "l/(s.pers)": "l/s/pers",
  // A millimetre of water column, in French or in English.
  mmwc: "mmce",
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
  // R107, R108, R113: read from a note only.
  "w/(m3/s)": "specific_fan_power",
  "kw/(m3/s)": "specific_fan_power",
  "w/(m3/h)": "specific_fan_power",
  "w/(l/s)": "specific_fan_power",
  "w.s/m3": "specific_fan_power",
  "j/kg": "specific_enthalpy",
  "kj/kg": "specific_enthalpy",
  a2s: "let_through_energy",
  ka2s: "let_through_energy",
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
  // The pressures of fan, smoke control and balancing notes: the engine converts them.
  dapa: "pressure",
  hpa: "pressure",
  mmce: "pressure",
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
 * "central" and "de long" stay lengths; a lower-case "ce" before a lower-case word is the French
 * demonstrative ("30 mm ce qui donne"), no water column.
 */
const HEAD_AFTER_METRE =
  "[ \\u00a0\\u202f]*(?:(?!ce[ \\u00a0\\u202f]+\\p{Ll})[cC]\\.?[eE](?![\\p{L}\\p{N}])|[wW][cC](?![\\p{L}\\p{N}])|[hH]2[oO](?![\\p{L}\\p{N}])|[dD](?:[eE][ \\u00a0\\u202f]+(?:[lL][aA][ \\u00a0\\u202f]+)?[cC][oO][lL][oO][nN][nN][eE]|['\\u2019][ \\u00a0\\u202f]*[eE][aA][uU]))";
const UNIT_ALTERNATION = WRITTEN_UNITS.map((u) =>
  u === "m" || u === "mm" ? `${u}(?!${HEAD_AFTER_METRE})` : escapeRegExp(u),
).join("|");
/**
 * A unit ends where no letter, digit or superscript follows ("m" must not read "mois"), and where
 * no slash, point or middle dot followed by a letter, a degree sign or an opening bracket goes on
 * ("0,012 m/m", "100 W/K", "5 Pa.s", "0,45 W/(m³/h)": another unit; review of 1.6, S2, and the
 * audit of 1.7, which found a specific fan power read as a power), and where no degree sign
 * or kelvin follows, joined or after one space of any width ("4,18 kJ/kg°C", "1,005 kJ/kg K",
 * "4,18 kJ/kg °C": a specific heat,
 * not an enthalpy; code review of the calculation models).
 */
const UNIT_END =
  "(?![\\p{L}\\p{N}²³°]|[/.·][\\p{L}°(]|[ \\u00a0\\u202f]?(?:°|K(?![\\p{L}\\p{N}])))";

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
 * a comma also groups ("12,500") and a point is decimal; a comma right after a lone zero ("0,045")
 * can only be a decimal mark and is read as one, never as a group (it gave 45). Not preceded by a
 * letter, a digit or a separator, so the "400" of "F400" or the "01" of "CTA01" is no number, nor
 * by a digit and a space when it starts with three digits: the "000" of "10 000-12 000" is the
 * tail of a number the reader refused, not a number.
 */
const NUMBER_FR = "(?:\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3})+|\\d+)(?:[.,]\\d+)?";
const NUMBER_EN =
  "(?:0,\\d+(?![.,\\d])|[1-9]\\d{0,2}(?:[ \\u00a0\\u202f,]\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)";
/**
 * A minus sign as a note writes it: the hyphen, the minus sign, and the dashes a word processor
 * puts in its place (hyphen U+2010, non-breaking hyphen, figure dash, en dash U+2013). The audit of
 * 1.7 found "\u20137 °C" read as 7 °C.
 */
const SIGN_CHARS = "\\-\\u2212\\u2010-\\u2013";
const SIGN = `[${SIGN_CHARS}]?`;
const NOT_AFTER = `(?<![\\p{L}\\p{N}.,_/${SIGN_CHARS}])(?<!\\d[ \\u00a0\\u202f](?=\\d{3}(?!\\d)))`;
const LEADING_SIGN = new RegExp(`^[${SIGN_CHARS}]`, "u");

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
 * "Coefficient de Hazen-Williams C = 120", "cos φ : 0,85". This is what follows the separator:
 * the number alone, to the end. The label is read by `labelledPureNumberOf`, without a pattern
 * that would try every way of cutting a long line (minutes on a cell of a few thousand
 * characters).
 */
const buildLabelledPureNumber = (language: NoteLanguage) =>
  new RegExp(`^\\s*(${SIGN}${numberSource(language)})\\s*\\.?$`, "u");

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
   * A number that starts with zero ("0,045") has one reading: a digit group never starts with zero.
   */
  ambiguous: boolean;
};

/** Digits the engine reads at most, before and after the decimal mark (THRESHOLD_PATTERN). */
const MAX_DIGITS = 12;

/** A number as written to its value, or null when it has more digits than the engine reads. */
export function readNumber(written: string, language: NoteLanguage = "fr"): NumberReading | null {
  const negative = LEADING_SIGN.test(written);
  let body = written.replace(LEADING_SIGN, "").replace(/[   ]/g, "");
  // In English a comma groups digits, except right after a lone zero ("0,045"): a decimal mark.
  if (language === "en" && !/^0,\d+$/.test(body)) body = body.replace(/,(?=\d{3}(?!\d))/g, "");
  const ambiguous = /^[1-9]\d{0,2}[.,]\d{3}$/.test(written.replace(LEADING_SIGN, ""));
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
 * The other meaning of an ambiguous reading ("1,200", "1.200"): the digit group when the value was
 * read with a decimal mark ("1.200" gives "1200"), the decimal mark when it was read as a group
 * ("1200" gives "1.200"). Null when the value has no such second meaning.
 */
export function otherReading(value: string): string | null {
  const sign = value.startsWith("-") ? "-" : "";
  const body = value.slice(sign.length);
  if (/^[1-9]\d{0,2}\.\d{3}$/.test(body))
    return `${sign}${body.replace(".", "").replace(/^0+(?=\d)/, "")}`;
  if (/^\d{4,6}$/.test(body)) return `${sign}${body.slice(0, -3)}.${body.slice(-3)}`;
  return null;
}

/**
 * A number right before a unit, wherever it stands: what `unreadWritings` starts from. It starts
 * a run of digits and separators, so that a long run is scanned once.
 */
const buildLooseValue = (language: NoteLanguage) =>
  new RegExp(
    `(?<![\\d.,])(${numberSource(language)})[ \\u00a0\\u202f]?(${UNIT_ALTERNATION})(?![\\p{L}\\p{N}²³])`,
    "gu",
  );
const LOOSE_VALUE = { fr: buildLooseValue("fr"), en: buildLooseValue("en") };
/** A number before a bare metre or millimetre that a water-column word follows. */
const buildLooseHead = (language: NoteLanguage) =>
  new RegExp(
    `(?<![\\d.,])(${numberSource(language)})[ \\u00a0\\u202f]?mm?${HEAD_AFTER_METRE}`,
    "gu",
  );
const LOOSE_HEAD = { fr: buildLooseHead("fr"), en: buildLooseHead("en") };
/**
 * What stands right before a number the reader leaves: the number of a range, a product or a
 * power of ten with what joins them, or a dash alone ("CTA-12 kW", "12 kW\u201315 kW").
 */
const JOINED_BEFORE = new RegExp(
  `(?:(?<![\\d.,])(?:\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3})+|\\d+)(?:[.,]\\d+)*(?:[${SIGN_CHARS}x\u00d7*]|[eE][+${SIGN_CHARS}]?)|[${SIGN_CHARS}])$`,
  "u",
);
/** How far back `JOINED_BEFORE` looks: a number as long as the reader takes, and what joins it. */
const JOINED_WINDOW = 48;

/**
 * Numbers with a unit that `inlineValues` leaves unread, each with its passage: a range written
 * with a dash ("10-20 Pa", "10 000\u201312 000 m\u00b3/h"), a product ("2x16 A"), a power of ten
 * ("1e3 Pa"), a number stuck to a dash after something else ("CTA-12 kW"), a compound unit that
 * goes on in brackets ("0,45 W/(m\u00b3/h)") and a head in metres or millimetres of water column
 * spelt in words ("12 m d'eau"). They are counted as not read (invariant 5), never read in part.
 * `read` holds the spans `inlineValues` did read.
 */
export function unreadWritings(
  text: string,
  read: { offset: number; passage: string }[],
  language: NoteLanguage = "fr",
): { offset: number; passage: string }[] {
  const found: { offset: number; passage: string }[] = [];
  const wasRead = (start: number, end: number) =>
    read.some((r) => start < r.offset + r.passage.length && r.offset < end);
  const add = (offset: number, end: number) => {
    if (found.some((f) => offset < f.offset + f.passage.length && f.offset < end)) return;
    found.push({ offset, passage: text.slice(offset, end) });
  };
  for (const m of text.matchAll(LOOSE_VALUE[language])) {
    const end = m.index + m[0].length;
    if (wasRead(m.index, end)) continue;
    const window = Math.max(0, m.index - JOINED_WINDOW);
    const joined = JOINED_BEFORE.exec(text.slice(window, m.index));
    const compound = /^[/.\u00b7]\([^)]{0,20}\)?/u.exec(text.slice(end, end + 24));
    if (!joined && !compound) continue;
    add(joined ? window + joined.index : m.index, end + (compound?.[0].length ?? 0));
  }
  for (const m of text.matchAll(LOOSE_HEAD[language])) {
    const end = m.index + m[0].length;
    if (!wasRead(m.index, end)) add(m.index, end);
  }
  return found.sort((a, b) => a.offset - b.offset);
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
  // The first separator of the line: a label that holds another one is not a label (below), so
  // no later separator can be the one.
  const colon = text.indexOf(":");
  const equals = text.indexOf("=");
  const separator = colon < 0 ? equals : equals < 0 ? colon : Math.min(colon, equals);
  if (separator < 0) return null;
  const label = text.slice(0, separator).trimEnd();
  // One line, with two letters in a row.
  if (/[\n\r\u2028\u2029]/u.test(label) || !/\p{L}{2}/u.test(label)) return null;
  const m = PATTERNS[language].labelledPureNumber.exec(text.slice(separator + 1));
  if (!m) return null;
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
  const number = m[1] ?? "";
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
