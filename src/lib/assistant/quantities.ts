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

/** Words that say nothing of what a passage is about. */
const FILLER = new Set(
  (
    "les des une est sont dans pour avec par sur aux leur leurs cette ces son ses qui que " +
    "dont elle elles ils plus moins tout tous toute toutes etre ete porte portee abaisse abaissee " +
    "limite limitee passe retenu retenue prevu prevue prevus prevues depasse classe " +
    "the and are with for from into this that which shall must been " +
    "nominal nominale"
  ).split(" "),
);

/** What a passage is about: its folded words of four letters or more, values and units aside. */
export function subjectOf(text: string): Set<string> {
  const folded = plain(text).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  return new Set(
    [...folded.matchAll(/[\p{L}][\p{L}\p{N}]*/gu)]
      .map((m) => m[0])
      .filter((w) => (w.length >= 4 || /\d/.test(w)) && !FILLER.has(w) && !UNITS.includes(w)),
  );
}

/**
 * Whether two passages, from two different documents, state different values of the same
 * quantity: one value each, of the same dimension, counted per the same thing, different once in
 * the same unit, about the same thing (a shared equipment tag, or the same subject: at least two
 * words in common, half of the shorter subject), and not about two different pieces of equipment.
 * A unit alone never makes two passages about the same quantity (adversarial review, M2).
 */
export function statesDifferentValues(a: string, b: string): boolean {
  const x = oneValue(a);
  const y = oneValue(b);
  if (!x || !y || dimension(x.unit) !== dimension(y.unit) || x.per !== y.per) return false;
  const tagsA = tagsIn(a);
  const tagsB = tagsIn(b);
  if (tagsA.size > 0 && tagsB.size > 0 && ![...tagsA].some((t) => tagsB.has(t))) return false;
  const sharedTag = [...tagsA].some((t) => tagsB.has(t));
  if (!sharedTag) {
    const sa = subjectOf(a);
    const sb = subjectOf(b);
    const shared = [...sa].filter((w) => sb.has(w)).length;
    if (shared < 2 || shared * 2 < Math.min(sa.size, sb.size)) return false;
  }
  return x.value[0] * y.value[1] !== y.value[0] * x.value[1];
}
