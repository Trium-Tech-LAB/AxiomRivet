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
    "conforming",
    "conforms",
    "conformity",
    "conformant",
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

/** Banned verdict words found in a text, any locale, case-insensitive, whole words only. */
export function findBannedWords(text: string): string[] {
  const haystack = text.normalize("NFC").toLocaleLowerCase();
  return Object.values(bannedVerdictWords)
    .flat()
    .filter((word) => {
      const escaped = word.normalize("NFC").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "u").test(haystack);
    });
}
