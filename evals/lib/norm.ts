/** NFKC, lowercase, only letters and digits: absorbs line breaks, hyphenation and apostrophes. */
export function norm(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/** Minimum length of a reference or cited passage once normalised. */
export const MIN_PASSAGE = 20;

/** An input the bench cannot measure with: the run stops with exit code 2 and names it. */
export class EvalInputError extends Error {}
