// R21: the equipment tag pattern a person sets per project (public.tag_pattern), and the regular
// expression the server builds from it. A person never types a regular expression: prefixes are
// literal capitals and digits, separators come from a fixed list, every quantifier is bounded, and
// nothing is nested, so a match costs a bounded number of steps per position (no catastrophic
// backtracking).
import { z } from "zod";

/** Separators a tag may carry between its prefix and its number; "" is none. */
export const SEPARATORS = ["-", " ", "_", ".", "/", ""] as const;

export type TagPattern = {
  prefixes: string[];
  separators: string[];
  digitsMin: number;
  digitsMax: number;
  suffixLetters: number;
};

const unique = (xs: readonly string[]) => new Set(xs).size === xs.length;

export const tagPatternSchema = z
  .object({
    prefixes: z
      .array(
        z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z][A-Z0-9]{0,9}$/),
      )
      .min(1)
      .max(20)
      .refine(unique),
    separators: z.array(z.enum(SEPARATORS)).min(1).max(6).refine(unique),
    digitsMin: z.number().int().min(1).max(6),
    digitsMax: z.number().int().min(1).max(6),
    suffixLetters: z.number().int().min(0).max(2),
  })
  .refine((p) => p.digitsMin <= p.digitsMax);

/** A pattern row as the database stores it. */
export const fromRow = (row: {
  prefixes: string[];
  separators: string[];
  digits_min: number;
  digits_max: number;
  suffix_letters: number;
}): TagPattern => ({
  prefixes: row.prefixes,
  separators: row.separators,
  digitsMin: row.digits_min,
  digitsMax: row.digits_max,
  suffixLetters: row.suffix_letters,
});

// Not inside a longer code: no letter or digit right before or after, nor a letter or digit
// joined by "-", "_" or "." ("XCTA-01", "CTA-012", "PLN-CTA-01", "CTA-01-B" are not "CTA-01").
const BEFORE = String.raw`(?<![\p{L}\p{N}]|[\p{L}\p{N}][\-_.])`;
const AFTER = String.raw`(?![\p{L}\p{N}]|[\-_.][\p{L}\p{N}])`;

/** The expression of a pattern: prefix, separator, number and suffix captured apart. */
export function tagRegex(pattern: TagPattern): RegExp {
  // Longest prefix first, so "CTA" wins over "CT".
  const prefixes = [...pattern.prefixes].sort((a, b) => b.length - a.length).join("|");
  const written = pattern.separators.filter((s) => s !== "").map((s) => (s === "-" ? "\\-" : s));
  const separator = written.length
    ? `[${written.join("")}]${pattern.separators.includes("") ? "?" : ""}`
    : "";
  const digits = `[0-9]{${pattern.digitsMin},${pattern.digitsMax}}`;
  const suffix = pattern.suffixLetters > 0 ? `[A-Z]{0,${pattern.suffixLetters}}` : "";
  return new RegExp(
    `${BEFORE}(${prefixes})(${separator})(${digits})(${suffix})${AFTER}`,
    // Case-insensitive: an OCR or a schedule may write "cta-01"; the tag is shown in capitals.
    "giu",
  );
}

export type TagMatch = { tag: string; found: string; index: number; length: number };

/**
 * Every tag of `text`, written the way the screens show it: the prefix, the pattern's first
 * separator, the number and the suffix, in capitals.
 */
export function findTags(text: string, pattern: TagPattern, regex = tagRegex(pattern)) {
  const canonical = pattern.separators[0] ?? "";
  // Dash look-alikes (Word's non-breaking hyphen, en dash, minus) read as "-", one for one.
  const plain = text.replace(/[\u2010-\u2015\u2212]/g, "-");
  return (
    [...plain.matchAll(regex)]
      .map(
        (m): TagMatch => ({
          tag: `${(m[1] ?? "").toUpperCase()}${canonical}${m[3] ?? ""}${(m[4] ?? "").toUpperCase()}`,
          found: m[0],
          index: m.index ?? 0,
          length: m[0].length,
        }),
      )
      // Case folding lets the Kelvin sign or a long s stand for a letter: never a tag.
      .filter((m) => /^[A-Za-z0-9 _./-]+$/.test(m.found))
  );
}
