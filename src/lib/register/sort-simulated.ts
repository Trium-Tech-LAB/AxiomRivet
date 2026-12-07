import type { RemarkSortProposal, SortRemark } from "../llm";

/** Words that ask for the document to change, in French and English. */
const REWORK =
  /\b(reprendre|modifier|corriger|compl[ée]ter|ajouter|revoir|mettre [àa] jour|rework|modify|correct|amend|add|update)\b/i;

/**
 * The simulated model's sort: a remark with a word asking for a change is rework, a question
 * without one is reply only, anything else is unsure. It measures the pipeline, not a model.
 */
export function simulatedSorts(remarks: SortRemark[]): RemarkSortProposal {
  return {
    sorts: remarks.map((r) => ({
      index: r.index,
      action: REWORK.test(r.text)
        ? "rework"
        : r.text.trim().endsWith("?")
          ? "reply_only"
          : "unsure",
    })),
  };
}
