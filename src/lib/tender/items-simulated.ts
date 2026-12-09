// R90: the deterministic stand-in of the offer items proposal (LLM_PROVIDER=simulated). It cites
// the sentences that hold a cue word and says nothing of its own: it measures the pipeline and
// its guards, never a model.
import { fold } from "../interfaces/mention";
import type { OfferItemsProposal } from "../llm";
import type { TenderItemKind } from "./kinds";

const CUES: [TenderItemKind, RegExp][] = [
  ["assumption", /\b(hypothese|suppose|nous avons considere|assum(es|ed|ption))\b/],
  ["exclusion", /\b(exclus?|exclue?s?|non compris(e|es)?|hors prestation|not included|excluded)\b/],
  ["reserve", /\b(sous reserve|reserve|subject to)\b/],
  ["variant", /\b(variante?|variant)\b/],
  ["option", /\boption\b/],
  [
    "supplier_condition",
    /\b(validite de l offre|offre valable|delai de livraison|conditions? de (vente|paiement|livraison)|valid for|lead time)\b/,
  ],
];

/** The sentences of a text, as they are written (exact substrings). */
const sentences = (text: string) =>
  text
    .split(/(?<=[.;!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20);

export function simulatedOfferItems(text: string): OfferItemsProposal {
  const items: OfferItemsProposal["items"] = [];
  for (const sentence of sentences(text)) {
    const folded = fold(sentence);
    const kind = CUES.find(([, cue]) => cue.test(folded))?.[0];
    if (!kind || items.length >= 5) continue;
    items.push({ kind, text: sentence, passage: sentence, article: "", equipment_tag: "" });
  }
  return { items };
}
