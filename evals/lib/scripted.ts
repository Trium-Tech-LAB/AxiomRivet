// A scripted, deterministic stand-in for the model, built from the reference set. It is a perfect
// reader of whatever the search hands it: when a candidate fragment holds a reference passage it
// cites it exactly, otherwise it says undetermined. So the pass measures the search, the prompt
// plumbing and the guards of assessComment, not a model. Never evidence about a real model.
import type {
  AssessmentModel,
  CandidateFragment,
  LlmAssessment,
  Prompt,
} from "../../src/lib/llm.ts";
import { norm } from "./norm.ts";
import type { Reference, ReferenceRow } from "./reference.ts";
import type { RunInput } from "./run.ts";

/**
 * Measure 2 of the scripted pipeline pass on the fictional set. Of the 6 wrong rows, V-C8 and P6
 * are never extracted (by design of the set) and V-C6, V-C7, P1 and B3 are rows whose reference
 * the search does not hand to the model. Change it only with the fixtures or the search, never
 * to silence a drop.
 */
export const SCRIPTED_PIPELINE_EXPECTED = { right: 11, total: 17 };

/** The shortest span of `text` whose norm equals norm(passage), exactly as written in `text`. */
export function exactSpan(text: string, passage: string): string | null {
  const wanted = norm(passage);
  if (wanted === "") return null;
  const chars = [...text];
  const pieces = chars.map((c) => norm(c));
  for (let start = 0; start < chars.length; start++) {
    if (!pieces[start] || !wanted.startsWith(pieces[start] as string)) continue;
    let seen = "";
    for (let end = start; end < chars.length; end++) {
      seen += pieces[end];
      if (seen === wanted) return chars.slice(start, end + 1).join("");
      if (!wanted.startsWith(seen)) break;
    }
  }
  return null;
}

const UNDETERMINED: LlmAssessment = {
  technical_merit: "undetermined",
  contract_status: "undetermined",
  citations: [],
  proposed_reply: "",
  missing_information: "",
};

export class ScriptedModel implements AssessmentModel {
  readonly model = "scripted";

  constructor(private reference: Reference) {}

  /** The row whose comment text is the start of the comment received; the longest text wins. */
  private rowOf(comment: string): ReferenceRow | undefined {
    const wanted = (r: ReferenceRow) => norm(r.commentText);
    return this.reference.comments
      .filter((r) =>
        wanted(r) === ""
          ? r.commentText.trim() !== "" && comment.trim() === r.commentText.trim()
          : norm(comment).startsWith(wanted(r)),
      )
      .sort((a, b) => wanted(b).length - wanted(a).length)[0];
  }

  async assess(
    _prompt: Prompt,
    candidates: CandidateFragment[],
    comment: string,
  ): Promise<LlmAssessment> {
    const row = this.rowOf(comment);
    if (!row || row.noReference) return UNDETERMINED;
    for (const ref of row.refs) {
      for (const fragment of candidates) {
        if (!norm(fragment.text).includes(norm(ref.passage))) continue;
        const passage = exactSpan(fragment.text, ref.passage);
        if (passage === null) continue;
        // An article without a number (a .docx heading) cannot be named in a reply.
        const numbered = fragment.article !== null && /^\d+(\.\d+)*$/.test(fragment.article);
        return {
          technical_merit: (row.technicalMerit || "partially_justified") as never,
          contract_status: (row.contractStatus || "in_scope") as never,
          citations: [{ fragment_id: fragment.id, passage }],
          proposed_reply: numbered ? `Voir l'article ${fragment.article}.` : "Voir le CCTP.",
          missing_information: "",
        };
      }
    }
    return UNDETERMINED;
  }
}

/** The input of the scripted pipeline pass: live assessment, no replay, no judgements file. */
export const scriptedRun = (referencePath: string, judgementsPath: string): RunInput => ({
  referencePath,
  proposalsPath: null,
  judgementsPath,
  model: (reference) => new ScriptedModel(reference),
});
