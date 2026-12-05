import type { InterfacePackage, InterfaceProposal } from "../llm";
import { fold, mentionPattern } from "./mention";

/** "at the charge of the present package", in French and English, folded. */
const SELF_CHARGE =
  /(a la charge du present lot|by this (work )?package|under this (work )?package)/;
/** "at the charge of package X", in French and English, folded. */
const CHARGE =
  /(a la charge d(u|es) lots?|by (the )?(work )?packages?|under (the )?(work )?packages?)/;

/** The sentences of a text, as they are written (exact substrings). */
function sentences(text: string): string[] {
  return text
    .split(/(?<=[.;:!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Deterministic stand-in (LLM_PROVIDER=simulated): one item per other package a sentence names,
 * citing that sentence. It measures the pipeline, not a model.
 */
export function simulatedInterfaces(
  text: string,
  packages: InterfacePackage[],
  selfIndexes: number[],
): InterfaceProposal {
  // A common piece (every package is its own): the first package the text names is the self.
  const common = selfIndexes.length === packages.length;
  const named = packages.filter((p) => mentionPattern(p)?.test(fold(text))).map((p) => p.index);
  const self = common ? named[0] : selfIndexes[0];
  if (self === undefined) return { items: [] };
  const items: InterfaceProposal["items"] = [];
  for (const sentence of sentences(text)) {
    const folded = fold(sentence);
    for (const p of packages) {
      if (p.index === self || (!common && selfIndexes.includes(p.index)) || items.length >= 3)
        continue;
      if (!mentionPattern(p)?.test(folded)) continue;
      items.push({
        subject: sentence.slice(0, 500),
        location: "",
        self_index: self,
        other_index: p.index,
        provides_self: "",
        provides_other: "",
        passage: sentence,
        assigns: SELF_CHARGE.test(folded) ? "self" : CHARGE.test(folded) ? "other" : "none",
      });
    }
  }
  return { items };
}
