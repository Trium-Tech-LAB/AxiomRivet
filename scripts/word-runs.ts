// Fingerprints of runs of consecutive words, shared by `pnpm standards:fingerprint` and the
// confidentiality guard (scripts/check-publishable.ts). A run is hashed, never kept as words, so
// the fingerprint file can sit beside the repository without holding any text of a standard.
// Dependency-free: check-publishable runs under plain node.
import { createHash } from "node:crypto";

export const RUN_WORDS = 12;

/** Normalised as for the deny-list (compatibility forms folded, accents stripped, lower case). */
export function words(text: string): string[] {
  return (
    text
      // A word cut by a hyphen at the end of a line is one word.
      .replace(/(\p{L})-[ \t]*\r?\n[ \t]*(\p{L})/gu, "$1$2")
      // NFKD: ligatures and full-width forms count as their letters.
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

/** The fingerprint of one run: 16 hex digits of the SHA-256 of its words joined by a space. */
export function runHash(run: readonly string[]): string {
  return createHash("sha256").update(run.join(" ")).digest("hex").slice(0, 16);
}

/** The fingerprints of every run of RUN_WORDS consecutive words of `text`. */
export function runHashes(text: string): Set<string> {
  const all = words(text);
  const hashes = new Set<string>();
  for (let i = 0; i + RUN_WORDS <= all.length; i++)
    hashes.add(runHash(all.slice(i, i + RUN_WORDS)));
  return hashes;
}

/** How many runs of `text` are among `fingerprints`. */
export function sharedRuns(text: string, fingerprints: ReadonlySet<string>): number {
  let count = 0;
  for (const hash of runHashes(text)) if (fingerprints.has(hash)) count++;
  return count;
}
