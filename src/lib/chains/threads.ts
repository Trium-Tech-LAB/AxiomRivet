// Remark threads across the returns of a chain, and replies attached to remarks. Deterministic, no
// model: every proposal carries its evidence and a score, and the user decides. Nothing here says
// whether a remark is addressed.

/** A remark of one return, as stored in `comment`. */
export type Remark = {
  id: string;
  page: number | null;
  /** PDF rectangle [x1, y1, x2, y2] in points, when the remark has one. */
  rect: number[] | null;
  text: string;
};

export type LinkEvidence = {
  /** Dice coefficient of the remarks' content words, 0 to 1. */
  similarity: number;
  sharedWords: string[];
  samePage: boolean;
  /** Distance between the centres of the two rectangles, in points; null without both. */
  distance: number | null;
};

export type LinkProposal = { fromId: string; toId: string; score: number; evidence: LinkEvidence };

/** Below this word similarity no link is proposed, however close the positions: a remark raised
 * again repeats some of its words; position alone matched decoys on the same page. */
export const MIN_SIMILARITY = 0.3;
/** Weights of the score shown to the user; text dominates, page and position break ties. */
const WEIGHTS = { similarity: 0.6, samePage: 0.25, proximity: 0.15 };
/** Beyond this distance (points, about 10 cm) position adds nothing to the score. */
const PROXIMITY_RANGE = 300;

// Short French and English function words that carry no subject.
const STOP_WORDS = new Set(
  "les des une est pas dans sur pour avec aux par qui que son ses leur sont the and for with not are this that from".split(
    " ",
  ),
);

/** A leading numbering mark such as "1.", "12)", "R3 -", "n° 4:". */
const NUMBERING = /^\s*(?:n\s*[°o]\.?\s*|r\s*)?(\d{1,4}[a-z]?)\s*[.):–—-](?!\d)\s*/iu;

/** The numbering mark a remark starts with, lower case, or null. */
export function numberingOf(text: string): string | null {
  return NUMBERING.exec(text)?.[1]?.toLowerCase() ?? null;
}

/** Content words: diacritics folded, lower case, numbering mark removed, 3 letters or more. */
export function contentWords(text: string): Set<string> {
  const words = text
    .replace(NUMBERING, "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return new Set(words);
}

function centre(rect: number[] | null): [number, number] | null {
  if (!rect || rect.length < 4) return null;
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = rect;
  return [(x1 + x2) / 2, (y1 + y2) / 2];
}

/** The evidence that two remarks are one remark raised again. */
export function linkEvidence(a: Remark, b: Remark): LinkEvidence {
  const wa = contentWords(a.text);
  const wb = contentWords(b.text);
  const shared = [...wa].filter((w) => wb.has(w)).sort();
  const similarity = wa.size + wb.size === 0 ? 0 : (2 * shared.length) / (wa.size + wb.size);
  const ca = centre(a.rect);
  const cb = centre(b.rect);
  return {
    similarity: Math.round(similarity * 100) / 100,
    sharedWords: shared,
    samePage: a.page !== null && a.page === b.page,
    distance: ca && cb ? Math.round(Math.hypot(ca[0] - cb[0], ca[1] - cb[1])) : null,
  };
}

export function linkScore(evidence: LinkEvidence): number {
  const proximity =
    evidence.distance === null ? 0 : Math.max(0, 1 - evidence.distance / PROXIMITY_RANGE);
  const score =
    WEIGHTS.similarity * evidence.similarity +
    WEIGHTS.samePage * Number(evidence.samePage) +
    WEIGHTS.proximity * proximity;
  return Math.round(score * 100) / 100;
}

/**
 * Proposed links from the remarks of return N to those of return N+1: pairs whose words are
 * similar enough, best score first, each remark in at most one proposal.
 */
export function proposeLinks(previous: Remark[], next: Remark[]): LinkProposal[] {
  const pairs: LinkProposal[] = [];
  for (const a of previous)
    for (const b of next) {
      const evidence = linkEvidence(a, b);
      if (evidence.similarity >= MIN_SIMILARITY)
        pairs.push({ fromId: a.id, toId: b.id, score: linkScore(evidence), evidence });
    }
  pairs.sort(
    (x, y) => y.score - x.score || x.fromId.localeCompare(y.fromId) || x.toId.localeCompare(y.toId),
  );
  const usedFrom = new Set<string>();
  const usedTo = new Set<string>();
  return pairs.filter((p) => {
    if (usedFrom.has(p.fromId) || usedTo.has(p.toId)) return false;
    usedFrom.add(p.fromId);
    usedTo.add(p.toId);
    return true;
  });
}

/** A reply of the contractor's sheet, as stored in `reply`. */
export type Reply = { id: string; reference: string | null; remarkText: string | null };

export type ReplyAttachment =
  | { replyId: string; commentId: string; method: "reference"; evidence: { reference: string } }
  | {
      replyId: string;
      commentId: string;
      method: "similarity";
      score: number;
      evidence: LinkEvidence;
    };

/**
 * Replies of a sheet against the remarks of the return they answer: by reference when exactly one
 * remark starts with that numbering mark; otherwise, when the sheet copies the remark, proposed by
 * word similarity like a thread link. A reference that names no remark, or several, attaches
 * nothing.
 */
export function attachReplies(replies: Reply[], remarks: Remark[]): ReplyAttachment[] {
  const out: ReplyAttachment[] = [];
  const taken = new Set<string>();
  for (const reply of replies) {
    const reference = reply.reference?.trim() ? numberingOf(`${reply.reference.trim()}.`) : null;
    if (!reference) continue;
    const hits = remarks.filter((r) => numberingOf(r.text) === reference);
    if (hits.length === 1 && hits[0]) {
      out.push({
        replyId: reply.id,
        commentId: hits[0].id,
        method: "reference",
        evidence: { reference },
      });
      taken.add(reply.id);
    }
  }
  const rest = replies.filter((r) => !taken.has(r.id) && r.remarkText?.trim());
  const proposals = proposeLinks(
    rest.map((r) => ({ id: r.id, page: null, rect: null, text: r.remarkText ?? "" })),
    remarks.filter((m) => !out.some((a) => a.commentId === m.id)),
  );
  for (const p of proposals)
    out.push({
      replyId: p.fromId,
      commentId: p.toId,
      method: "similarity",
      score: p.score,
      evidence: p.evidence,
    });
  return out;
}
