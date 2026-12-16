// R43: what the server keeps of a model's answer, and the contradictions it finds. Pure.
// Invariant 2: a sentence stays only if every citation is an exact passage of a fragment that was
// sent. Invariant 1: a sentence whose own words hold a verdict or an opinion is removed. Step 46:
// no calculation, so a sentence whose own words hold a number none of its cited fragments or
// labels hold is removed. The server, never the model, calls two citations a contradiction.

import {
  ARTICLE_REFERENCE,
  locatePassage,
  MIN_PASSAGE_CHARS,
  mentions,
  norm,
  QUOTED,
  quotedSpans,
} from "../assessment/verify";
import type { AssistantProposal } from "../llm";
import { statesDifferentValues } from "./quantities";
import type { CitationLabels, StoredContradiction, StoredRemoval, StoredSentence } from "./values";
import { holdsOpinion } from "./verdict";

/** A passage sent to the model: its fragment, document, kind and labels. */
export type SentPassage = {
  id: string;
  documentId: string;
  pieceKind: string | null;
  text: string;
  /** The part of a long text the model reads (./excerpt.ts); the text itself when absent. */
  shown?: string;
  labels: CitationLabels;
};

const NUMBER = /\d+(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d+)?/g;
/** A number token as a value: no grouping spaces, a decimal point, no leading zeros. */
const numberToken = (text: string) =>
  text
    .replace(/[\s\u00a0\u202f]/g, "")
    .replace(",", ".")
    .replace(/^0+(?=\d)/, "");
const numbersIn = (text: string) =>
  new Set([...text.matchAll(NUMBER)].map((m) => numberToken(m[0])));

const sourceText = (cited: SentPassage[]) =>
  cited
    .map((p) =>
      [p.text, p.labels.number, p.labels.revision, p.labels.date].filter(Boolean).join(" "),
    )
    .join("\n");

/**
 * Numbers of the sentence's own words that none of its cited fragments or labels hold, compared
 * as whole number tokens ("50" is not held by "1 500").
 */
function unsupportedNumber(lead: string, cited: SentPassage[]): boolean {
  const held = numbersIn(sourceText(cited));
  return [...numbersIn(lead)].some((n) => !held.has(n));
}

/** A quotation or an article reference of the sentence's own words that no cited passage holds. */
function unsupportedReference(lead: string, cited: SentPassage[]): boolean {
  const passages = cited.map((p) => p.text.normalize("NFC"));
  const own = lead.normalize("NFC");
  if (!quotedSpans(own).every((span) => passages.some((p) => p.includes(span)))) return true;
  const unquoted = own.replace(QUOTED, " ");
  return [...unquoted.matchAll(ARTICLE_REFERENCE)].some(
    ([, reference = ""]) => !passages.some((p) => mentions(p, reference)),
  );
}

/** The shown text: the lead, then each passage quoted as it stands in its fragment. */
export const composeText = (lead: string, passages: string[]) =>
  [lead.trim(), ...passages.map((p) => `"${p}"`)].filter(Boolean).join(" ");

export type KeptAnswer = {
  sentences: StoredSentence[];
  removed: StoredRemoval[];
  contradictions: StoredContradiction[];
};

/**
 * The sentences that pass every check, the removed ones (reason only, never their text), and the
 * contradictions found between kept citations. `precedence` is the order recorded for the
 * project (most binding kind first), shown only when both pieces' kinds are ranked by it.
 */
/**
 * Why a proposed sentence is removed, or its checked citations (with the index of each in the
 * proposal). One invalid citation removes the whole sentence: what it says may rest on it.
 */
function sentenceFault(
  sentence: AssistantProposal["sentences"][number],
  sent: Map<string, SentPassage>,
): StoredRemoval["reason"] | { citations: StoredSentence["citations"]; from: number[] } {
  if (sentence.citations.length === 0) return "no_citation";
  const citations: StoredSentence["citations"] = [];
  const from: number[] = [];
  const cited: SentPassage[] = [];
  for (const [j, c] of sentence.citations.entries()) {
    const passage = sent.get(c.fragment_id);
    const located = passage ? locatePassage(passage.text, c.passage) : null;
    if (!passage || !located || norm(located).length < MIN_PASSAGE_CHARS) return "invalid_citation";
    if (citations.some((k) => k.fragment_id === c.fragment_id && k.passage === located)) continue;
    from.push(j);
    citations.push({ fragment_id: c.fragment_id, passage: located, labels: passage.labels });
    cited.push(passage);
  }
  if (holdsOpinion(sentence.lead)) return "verdict_word";
  if (unsupportedReference(sentence.lead, cited)) return "unsupported_reference";
  if (unsupportedNumber(sentence.lead, cited)) return "unsupported_number";
  return { citations, from };
}

/**
 * One sentence as the final answer would keep it, or null when it would be removed: the same
 * checks as `keepAnswer`, for a sentence shown while the answer is still being written.
 * Contradictions are only computed on the final answer.
 */
export function checkSentence(
  sentence: AssistantProposal["sentences"][number],
  sent: Map<string, SentPassage>,
): StoredSentence | null {
  const fault = sentenceFault(sentence, sent);
  if (typeof fault === "string") return null;
  return {
    lead: sentence.lead.trim(),
    text: composeText(
      sentence.lead,
      fault.citations.map((c) => c.passage),
    ),
    citations: fault.citations,
  };
}

export function keepAnswer(
  proposal: AssistantProposal,
  sent: Map<string, SentPassage>,
  precedence: string[] | null,
): KeptAnswer {
  const sentences: StoredSentence[] = [];
  const removed: StoredRemoval[] = [];
  // Model sentence index -> kept index, and for each kept citation its model citation index.
  const keptIndex = new Map<number, number>();
  const citationIndex = new Map<string, number>();
  const pointed = new Set<number>();
  for (const pair of proposal.differing) {
    pointed.add(pair.sentence_a);
    pointed.add(pair.sentence_b);
  }
  for (const [i, sentence] of proposal.sentences.entries()) {
    const reason = sentenceFault(sentence, sent);
    if (typeof reason === "string") {
      removed.push({ reason, pointed: pointed.has(i) });
      continue;
    }
    for (const [k, j] of reason.from.entries()) citationIndex.set(`${sentences.length}:${k}`, j);
    keptIndex.set(i, sentences.length);
    sentences.push({
      lead: sentence.lead.trim(),
      text: composeText(
        sentence.lead,
        reason.citations.map((c) => c.passage),
      ),
      citations: reason.citations,
    });
  }

  // Candidate pairs: those the model pointed at, then every two citations of one kept sentence.
  const modelPairs = new Set<string>();
  const key = (a: [number, number], b: [number, number]) =>
    a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? `${a}|${b}` : `${b}|${a}`;
  const keptCitation = (s: number, c: number): [number, number] | null => {
    const k = keptIndex.get(s);
    if (k === undefined) return null;
    const sentence = sentences[k];
    if (!sentence) return null;
    for (let x = 0; x < sentence.citations.length; x++)
      if (citationIndex.get(`${k}:${x}`) === c) return [k, x];
    return null;
  };
  const pairs: [[number, number], [number, number], boolean][] = [];
  for (const p of proposal.differing) {
    const a = keptCitation(p.sentence_a, p.citation_a);
    const b = keptCitation(p.sentence_b, p.citation_b);
    if (!a || !b || (a[0] === b[0] && a[1] === b[1])) continue;
    if (modelPairs.has(key(a, b))) continue;
    modelPairs.add(key(a, b));
    pairs.push([a, b, true]);
  }
  sentences.forEach((s, k) => {
    for (let x = 0; x < s.citations.length; x++)
      for (let y = x + 1; y < s.citations.length; y++)
        if (!modelPairs.has(key([k, x], [k, y]))) pairs.push([[k, x], [k, y], false]);
  });

  const contradictions: StoredContradiction[] = [];
  for (const [a, b, byModel] of pairs) {
    const ca = sentences[a[0]]?.citations[a[1]];
    const cb = sentences[b[0]]?.citations[b[1]];
    const pa = ca && sent.get(ca.fragment_id);
    const pb = cb && sent.get(cb.fragment_id);
    if (!ca || !cb || !pa || !pb || pa.documentId === pb.documentId) continue;
    const found = statesDifferentValues(ca.passage, cb.passage);
    if (!found && !byModel) continue;
    // The order ranks kinds: it says nothing between two pieces of the same kind.
    const ranked =
      precedence !== null &&
      pa.pieceKind !== null &&
      pb.pieceKind !== null &&
      pa.pieceKind !== pb.pieceKind &&
      precedence.includes(pa.pieceKind) &&
      precedence.includes(pb.pieceKind);
    contradictions.push({
      kind: found ? "contradiction" : "differing",
      a,
      b,
      precedence: ranked ? precedence : null,
    });
  }
  return { sentences, removed, contradictions };
}
