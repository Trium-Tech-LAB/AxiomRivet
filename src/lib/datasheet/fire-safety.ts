// R28: which datasheets follow the fire safety exception. A datasheet of a smoke control package,
// or of no package in a project that has one; and, by the maintainer's prudent default
// (2026-12-05), a fire or smoke damper datasheet in any package: marked so by a person, or, when
// no person decided, naming a damper term. A false positive only hides "within" rows.

export type FireSafetyReason = "package" | "person" | "term";

// Damper wordings, folded as fold() writes them (review M2): with or without "de", the French
// abbreviations of a fire damper, and in English "fire" or "smoke" up to two words before
// "damper" (fire/smoke damper, fire-resisting damper, smoke control damper, smoke extract damper).
const DAMPER_TERMS = [
  "coupe feu",
  "pare flamme",
  "clapet cf",
  "ccf",
  "clapet desenfumage",
  "clapet de desenfumage",
  "volet desenfumage",
  "volet de desenfumage",
];
const ENGLISH_DAMPER = / (?:fire|smoke)(?: [a-z0-9]+){0,2} damper /;

/**
 * Lower case, compatibility forms and accents folded (ligatures such as "ﬁ" included), punctuation
 * as a single space, and each word without a plural ending ("clapets", "volets", "dampers",
 * "coupe-feux"): a missed damper would show what fire safety hides, so the reading leans towards
 * finding one.
 */
const fold = (text: string) =>
  ` ${text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .map((word) => (word.length > 3 ? word.replace(/[sx]$/, "") : word))
    .join(" ")} `;

/** Whether a text names a fire or smoke damper, in French or English. */
export function namesDamper(text: string): boolean {
  const folded = fold(text);
  return DAMPER_TERMS.some((term) => folded.includes(fold(term))) || ENGLISH_DAMPER.test(folded);
}

/** Why a datasheet follows the fire safety exception, or null when it does not. */
export function fireSafetyReason(datasheet: {
  workPackageId: string | null;
  smokePackages: ReadonlySet<string>;
  /** A person's choice; null when nobody decided. */
  marked: boolean | null;
  /** Title, file name and extracted text. */
  text: string;
}): FireSafetyReason | null {
  const { workPackageId, smokePackages, marked, text } = datasheet;
  if (workPackageId ? smokePackages.has(workPackageId) : smokePackages.size > 0) return "package";
  if (marked !== null) return marked ? "person" : null;
  return namesDamper(text) ? "term" : null;
}
