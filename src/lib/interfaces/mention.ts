/**
 * R38: does a fragment name another work package? Deterministic, no model: the package's name, or
 * its code right after a package keyword ("lot 07", "package HV"). A bare number is never enough:
 * page, size and article numbers would waste the bounded run and send text to the provider for
 * nothing. Source files hold no accented letter (only fr.ts does): text is folded before matching.
 */

/** Lower case, accents removed, apostrophes and dashes as spaces, spaces collapsed. */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\p{Pd}'\u2019]/gu, " ")
    .replace(/\s+/g, " ");
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "lot", "package", "work package", followed by an optional number sign. */
const KEYWORD = "(?:lots?|work packages?|packages?)\\s*(?:n\\s*o\\.?|no\\.?|n\\u00b0|#)?\\s*";

export type PackageName = { code: string; name: string };

/** A name of at least four letters, as whole words; generic names such as "lot" never match. */
const GENERIC = new Set(["lot", "lots", "package", "work package", "general", "generalites"]);

export function mentionPattern(pkg: PackageName): RegExp | null {
  const parts: string[] = [];
  const name = fold(pkg.name).trim();
  if (name.replace(/[^a-z]/g, "").length >= 4 && !GENERIC.has(name))
    parts.push(`\\b${escapeRegExp(name)}\\b`);
  const code = fold(pkg.code).trim();
  if (code) {
    // "07" also matches "lot 7"; a code is matched only after a keyword.
    const numeric = /^\d+$/.test(code) ? `0*${Number(code)}` : escapeRegExp(code);
    parts.push(`\\b${KEYWORD}${numeric}(?![\\w])`);
  }
  return parts.length ? new RegExp(parts.join("|")) : null;
}

/** The packages of the list that the text names, by their position in the list. */
export function mentionedPackages(text: string, packages: PackageName[]): number[] {
  const folded = fold(text);
  return packages.flatMap((p, i) => (mentionPattern(p)?.test(folded) ? [i] : []));
}
