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
 * Words that would say a remark is settled. The chain screens report what the returns and the
 * replies show (raised again, not raised again, replied, no reply found) and never these words:
 * whether a remark is addressed is the reviewer's judgement.
 */
export const bannedStatusWords: Record<Locale, string[]> = {
  en: ["closed", "resolved", "settled", "addressed"],
  fr: [
    "clos",
    "close",
    "cl\u00f4tur\u00e9",
    "cl\u00f4tur\u00e9e",
    "cloturee",
    "r\u00e9solu",
    "r\u00e9solue",
    "resolu",
    "resolue",
    "lev\u00e9e",
    "levee",
    "sold\u00e9e",
    "soldee",
    "trait\u00e9e",
    "traitee",
  ],
};

/** Compatibility forms folded (fullwidth letters), invisible characters removed, case folded. */
const fold = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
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
