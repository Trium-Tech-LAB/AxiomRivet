// R87: which piece of the baseline a piece of the tender documents is set against. The rules
// only propose; a person confirms, and an unconfirmed pair gives no finding. Pure.

export type PairSide = {
  pieceKind: string | null;
  fileName: string;
  workPackageIds: string[];
};
export type PairCandidate = PairSide & { documentId: string };

/** Words of a file name that tell one issue of a piece from another, not the piece itself. */
const ISSUE = new Set(["indice", "ind", "index", "rev", "revision", "version", "signe", "signed"]);

/** The words of a title: no accents, no extension, no index, no short word. */
export function titleWords(fileName: string): Set<string> {
  const words = fileName
    .replace(/\.[A-Za-z0-9]{1,5}$/, "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !ISSUE.has(w));
  return new Set(words);
}

const overlap = (a: Set<string>, b: Set<string>) => {
  const shared = [...a].filter((w) => b.has(w)).length;
  const total = new Set([...a, ...b]).size;
  return total === 0 ? 0 : shared / total;
};

/**
 * The one piece of the baseline the rules would set a tender piece against, or null: the same
 * kind of piece, then a shared work package, then the closest title. Nothing is proposed when two
 * candidates stay level, nor for a piece whose title shares no word with any candidate's.
 */
export function proposePair(piece: PairSide, candidates: PairCandidate[]): string | null {
  if (!piece.pieceKind) return null;
  let kept = candidates.filter((c) => c.pieceKind === piece.pieceKind);
  const shared = kept.filter((c) => c.workPackageIds.some((w) => piece.workPackageIds.includes(w)));
  if (shared.length > 0) kept = shared;
  // One piece of that kind in a shared work package needs no title to be proposed.
  if (shared.length === 1) return shared[0]?.documentId ?? null;
  const words = titleWords(piece.fileName);
  const ranked = kept
    .map((c) => ({ id: c.documentId, score: overlap(words, titleWords(c.fileName)) }))
    .sort((a, b) => b.score - a.score);
  const [first, second] = ranked;
  return first && first.score > 0 && first.score > (second?.score ?? 0) ? first.id : null;
}
