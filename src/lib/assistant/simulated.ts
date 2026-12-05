import { norm } from "../assessment/verify";
import type { AssistantProposal, CandidateFragment } from "../llm";

/** The first sentence of a passage that holds at least 20 letters and digits, else the text. */
function firstSentence(text: string): string {
  for (const m of text.matchAll(/[^.;\n]+[.;]?/g)) {
    const sentence = m[0].trim();
    if (norm(sentence).length >= 20) return sentence;
  }
  return text.trim();
}

/** Deterministic stand-in (LLM_PROVIDER=simulated): quotes the first three passages. */
export function simulatedAnswer(passages: CandidateFragment[]): AssistantProposal {
  return {
    sentences: passages
      .slice(0, 3)
      .map((p) => ({
        lead: "",
        citations: [{ fragment_id: p.id, passage: firstSentence(p.text) }],
      }))
      .filter((s) => norm(s.citations[0]?.passage ?? "").length >= 20),
    differing: [],
  };
}
