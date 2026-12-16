// R141: the deterministic stand-in of the site decision proposal (LLM_PROVIDER=simulated). It cites
// the sentences of the minutes that hold a cue word and says nothing of its own: it measures the
// pipeline and its guards, never a model.
import { fold, mentionedPackages } from "../interfaces/mention";
import type { InterfacePackage, SiteDecisionsProposal } from "../llm";

const ACTION =
  /\b(transmet|transmettre|fournir|fournit|remettre|envoyer|a faire|sends?|to provide|to send|action)\b/;
const DECISION = /\b(decide|decision|retenu|valide par|acte|agreed|decided)\b/;

/** The sentences of a text, as they are written (exact substrings). */
const sentences = (text: string) =>
  text
    .split(/(?<=[.;!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20);

export function simulatedSiteDecisions(
  text: string,
  packages: InterfacePackage[],
): SiteDecisionsProposal {
  const items: SiteDecisionsProposal["items"] = [];
  for (const sentence of sentences(text)) {
    if (items.length >= 5) break;
    const folded = fold(sentence);
    const kind = ACTION.test(folded) ? "action" : DECISION.test(folded) ? "decision" : null;
    if (!kind) continue;
    const named = mentionedPackages(sentence, packages);
    items.push({
      kind,
      text: sentence,
      passage: sentence,
      work_package_index: named.length === 1 ? (packages[named[0] as number]?.index ?? null) : null,
    });
  }
  return { items };
}
