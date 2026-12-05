// R43 design decision 3: a contradiction is shown only where the server finds one, two cited
// passages of different pieces each stating one value of the same quantity, and the values
// differ. This reader is the assistant's own (design review M1): R22's `valuesIn` refuses a value
// after "\u00e0" ("port\u00e9 \u00e0 6 600 m\u00b3/h"), which the assistant must read, and knows no "ppm".

import { FACTORS, rational } from "../datasheet/compare";
import { foldUnit, THRESHOLD_PATTERN, UNIT_KINDS } from "../requirements/values";

/** Units read: the engine's, and "ppm", compared only with itself. Never "%". */
const UNITS = [...Object.keys(UNIT_KINDS), "ppm"];

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A number on its own: not the tail of a longer or grouped one.
const NUMBER =
  /(?<![\p{L}\p{N}.,]|\p{N} )(\d{1,3}(?: \d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)(?![.,]?\d)/gu;
// A unit right after the value, on a boundary; longest first so "m3/h" wins over "m".
const UNIT_AFTER = new RegExp(
  `\\s*(${[...UNITS]
    .sort((a, b) => b.length - a.length)
    .map((u) =>
      [...u]
        .map((c) => (c === "2" ? "[2\u00b2]" : c === "3" ? "[3\u00b3]" : escapeRe(c)))
        .join("\\s*"),
    )
    .join("|")})(?![\\p{L}\\p{N}/])`,
  "iuy",
);
// What changes the value's meaning when written right before it: a sign, a factor, a bound, a
// comparison, or a range ("12 \u00e0 15", "entre 2 et 3").
const CHANGED_BEFORE =
  /(?:[-+\u2212\u00b1~<>\u2264\u2265\u00d7*x]\s*|(?:^|[\s(])(?:(?:max(?:imum|imal|imale|imales|imaux)?|min(?:imum|imal|imale|imales|imaux)?)(?:\s+(?:de|d'|of))?|entre|between|jusqu'\s*(?:\u00e0|a)|up to|environ|about|approx\.?)\s*|\d\s*(?:\u00e0|a|to|et|and|-)\s*)$/iu;
const LOOK_BACK = 24;
// "per occupant", "par personne", "/pers", "par m\u00b2": what the value is counted per.
const PER_AFTER = /\s*(?:par|per|\/)\s*([\p{L}\p{N}\u00b2\u00b3]+)/iuy;

/** One value with its unit, as stated in a passage. */
export type StatedValue = { unit: string; per: string | null; value: [bigint, bigint] };

const plain = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/\u2019/g, "'");

/** The values with a unit that a passage states, each read as above. */
export function statedValues(text: string): StatedValue[] {
  const s = plain(text);
  const out: StatedValue[] = [];
  for (const m of s.matchAll(NUMBER)) {
    const written = m[1] ?? "";
    const start = m.index ?? 0;
    if (!THRESHOLD_PATTERN.test(written)) continue;
    if (CHANGED_BEFORE.test(s.slice(Math.max(0, start - LOOK_BACK), start))) continue;
    const unit = new RegExp(UNIT_AFTER);
    unit.lastIndex = start + written.length;
    const u = unit.exec(s);
    if (!u) continue;
    const folded = foldUnit(u[1] ?? "");
    const per = new RegExp(PER_AFTER);
    per.lastIndex = unit.lastIndex;
    const p = per.exec(s);
    const value =
      folded === "ppm"
        ? rational(written, "w")
        : FACTORS[folded]
          ? rational(written, folded)
          : null;
    if (value) out.push({ unit: folded, per: p ? foldUnit(p[1] ?? "") : null, value });
  }
  return out;
}

/** The one value a passage states, or null when it states none or several. */
export function oneValue(text: string): StatedValue | null {
  const values = statedValues(text);
  return values.length === 1 ? (values[0] ?? null) : null;
}

const dimension = (unit: string) => (unit === "ppm" ? "ppm" : UNIT_KINDS[unit]);

/** Equipment tags written in a passage ("CTA-01", "VED 02"). */
export const tagsIn = (text: string) =>
  new Set(
    [...plain(text).matchAll(/(?<![\p{L}\p{N}])([A-Z]{2,6})[- ]?(\d{1,4})(?![\p{L}\p{N}])/gu)].map(
      (m) => `${m[1]}-${Number(m[2])}`,
    ),
  );

/**
 * Whether two passages, from two different documents, state different values of the same
 * quantity: one value each, of the same dimension, counted per the same thing, different once in
 * the same unit, and not about two different pieces of equipment.
 */
export function statesDifferentValues(a: string, b: string): boolean {
  const x = oneValue(a);
  const y = oneValue(b);
  if (!x || !y || dimension(x.unit) !== dimension(y.unit) || x.per !== y.per) return false;
  const tagsA = tagsIn(a);
  const tagsB = tagsIn(b);
  if (tagsA.size > 0 && tagsB.size > 0 && ![...tagsA].some((t) => tagsB.has(t))) return false;
  return x.value[0] * y.value[1] !== y.value[0] * x.value[1];
}
