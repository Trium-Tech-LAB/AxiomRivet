// R92b: the assistant's prompt when a question includes the offer as a source group. Built only
// while the deployment's setting is on: the builder refuses otherwise.
import type { SentPassage } from "../assistant/answer";
import { ASSISTANT_SYSTEM, assistantPrompt } from "../assistant/prompt";
import type { Prompt } from "../llm";
import { MAX_OFFER_PASSAGES, TenderTextWithheld } from "./kinds";

// Invariant 1 applies to this text too: it names no verdict word, it describes the behaviour.
const OFFER = `Beside them, at most ${MAX_OFFER_PASSAGES} passages may come from the contractor's own offer file, which is not a contract piece: their phase is "offer", their kind says what the piece is (pricing_study, technical_memo, offer_letter and so on) and their piece says whether the contractor kept it internal or handed it to the client. The offer binds no one and is never cited to the client:
- When a sentence cites the offer, its lead says so ("the offer states ..."); never present what the offer states as what the contract requires.
- Never list a pair of citations under differing when one of them comes from the offer: a person compares the offer with the contract.
- Amounts have been replaced with "[…]". Never guess, state, compare or discuss a price, a total, a margin or a budget.`;

/** The prompt of a question that includes the offer: R43's, with the offer's rules added. */
export function offerAssistantPrompt(
  question: string,
  passages: SentPassage[],
  settings: { tenderModel: boolean },
): Prompt {
  if (settings.tenderModel !== true) throw new TenderTextWithheld();
  return assistantPrompt(question, passages, `${ASSISTANT_SYSTEM}\n\n${OFFER}`);
}
