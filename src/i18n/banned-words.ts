import type { Locale } from "./index";

/**
 * Invariant 1: words that state a compliance verdict, per locale. The tool writes none of them in
 * its interface, export labels, prompts or proposed replies. Kept out of the catalogs on purpose;
 * non-ASCII letters are escaped so that only fr.ts holds accented characters.
 */
export const bannedVerdictWords: Record<Locale, string[]> = {
  en: [
    "compliant",
    "non-compliant",
    "noncompliant",
    "compliance",
    "non-compliance",
    "noncompliance",
    // Verb forms: an English reply states a verdict as "complies with" or "conforms to".
    "comply",
    "complies",
    "complied",
    "complying",
    "conform",
    "conformed",
    "conforming",
    "conforms",
    "conformity",
    "conformant",
    "conformance",
    "non-conformance",
    "nonconformance",
    "nonconforming",
    "non-conforming",
  ],
  fr: [
    "conforme",
    "conformes",
    "non conforme",
    "non-conforme",
    "conformit\u00e9",
    "non-conformit\u00e9",
    // The same words typed without their accent.
    "conformite",
    "non conformite",
    "non-conformite",
  ],
};

/**
 * Cyrillic and Greek letters drawn like a Latin one, mapped to it: a verdict word written with one
 * of them reads as the word itself. Only for matching; no text is changed.
 */
const LOOK_ALIKES: Record<string, string> = {
  // Cyrillic capitals, then small letters.
  "\u0410": "a",
  "\u0412": "b",
  "\u0415": "e",
  "\u041a": "k",
  "\u041c": "m",
  "\u041d": "h",
  "\u041e": "o",
  "\u0420": "p",
  "\u0421": "c",
  "\u0422": "t",
  "\u0423": "y",
  "\u0425": "x",
  "\u0406": "i",
  "\u0408": "j",
  "\u0405": "s",
  "\u0430": "a",
  "\u0435": "e",
  "\u043e": "o",
  "\u0440": "p",
  "\u0441": "c",
  "\u0443": "y",
  "\u0445": "x",
  "\u0456": "i",
  "\u0458": "j",
  "\u0455": "s",
  "\u0501": "d",
  "\u04bb": "h",
  "\u04cf": "l",
  "\u051b": "q",
  "\u051d": "w",
  // Greek capitals, then small letters.
  "\u0391": "a",
  "\u0392": "b",
  "\u0395": "e",
  "\u0396": "z",
  "\u0397": "h",
  "\u0399": "i",
  "\u039a": "k",
  "\u039c": "m",
  "\u039d": "n",
  "\u039f": "o",
  "\u03a1": "p",
  "\u03a4": "t",
  "\u03a5": "y",
  "\u03a7": "x",
  "\u03bf": "o",
  "\u03b9": "i",
  "\u03ba": "k",
  "\u03bd": "v",
  "\u03c1": "p",
  "\u03c5": "u",
};
const LOOK_ALIKE = new RegExp(`[${Object.keys(LOOK_ALIKES).join("")}]`, "gu");

/**
 * Compatibility forms folded (fullwidth letters), invisible characters, combining marks left over
 * once composed (a grapheme joiner, a variation selector, an accent that composes with nothing)
 * and look-alike letters of other scripts removed or mapped, case folded. Accented letters that
 * compose (é) stay, so that an accented listed word still matches as written.
 */
const fold = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[\p{Cf}\p{Mn}\p{Me}]/gu, "")
    .replace(LOOK_ALIKE, (letter) => LOOK_ALIKES[letter] ?? letter)
    .toLocaleLowerCase();

/** A listed word as a pattern: any hyphen variant, any run of spaces, optional plural s or x. */
function pattern(word: string): RegExp {
  const body = fold(word)
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/-/g, "[-\\u2010-\\u2015\\u2212]")
    .replace(/ /g, "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}[sx]?(?![\\p{L}\\p{N}])`, "u");
}

/**
 * Banned verdict words found in a text, any locale, case-insensitive, whole words only, robust to
 * compatibility forms, soft hyphens, zero-width characters and plurals.
 */
export function findBannedWords(
  text: string,
  lists: Record<Locale, string[]>[] = [bannedVerdictWords],
): string[] {
  const haystack = fold(text);
  return lists
    .flatMap((list) => Object.values(list).flat())
    .filter((word) => pattern(word).test(haystack));
}
