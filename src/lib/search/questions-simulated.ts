import type { QuestionPassage, ReverseQuestionsProposal } from "../llm";

/**
 * The simulated model's questions (LLM_PROVIDER=simulated): one per passage, made of its first
 * eight words. It measures the pipeline, not a model, and adds no word the passage lacks.
 */
export function simulatedQuestions(passages: QuestionPassage[]): ReverseQuestionsProposal {
  return {
    items: passages.map((p) => {
      const words = p.text.split(/\s+/).filter(Boolean).slice(0, 8).join(" ");
      return { index: p.index, questions: words ? [`${words.slice(0, 190)}?`] : [] };
    }),
  };
}
