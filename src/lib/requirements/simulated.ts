import type { RequirementProposal } from "../llm";
import { type Comparator, foldUnit, UNIT_KINDS } from "./values";

// French phrasings of a bound, written with escapes: only fr.ts holds accented characters.
const MAX = String.raw`ne dépasse pas|ne doit pas dépasser|inférieure? ou égale? à|au plus|au maximum|maximale? de|limitée? à`;
const MIN = String.raw`au moins|supérieure? ou égale? à|au minimum|minimale? de`;
const UNIT = String.raw`m3\/h|m³\/h|m3\/s|m³\/s|l\/s|l\/h|m\/s|kPa|Pa|bar|kW|W|mm2|mm²|cm2|cm²|m2|m²|mm|cm|m`;
const BOUND = new RegExp(
  String.raw`(${MAX}|${MIN})\s*(\d{1,12}(?:[.,]\d{1,12})?)\s*(${UNIT})(?![\p{L}\p{N}])`,
  "iu",
);

/**
 * Deterministic stand-in for the requirement proposal, selected with LLM_PROVIDER=simulated: the
 * first sentence that states a bound with a known unit, else nothing. It measures the pipeline,
 * not a model.
 */
export function simulatedRequirement(text: string): RequirementProposal {
  const sentences = text.split(/(?<=\.)\s+|\n+/).filter((s) => s.trim());
  for (const sentence of sentences) {
    const match = BOUND.exec(sentence);
    const [, phrase = "", threshold = "", unit = ""] = match ?? [];
    const kind = UNIT_KINDS[foldUnit(unit)];
    if (!match || !kind) continue;
    const comparator: Comparator = new RegExp(`^(?:${MIN})$`, "iu").test(phrase) ? "ge" : "le";
    const passage = sentence.trim();
    return {
      is_requirement: true,
      text: passage,
      passage,
      quantity: { kind, comparator, threshold, unit },
    };
  }
  return { is_requirement: false, text: "", passage: "", quantity: null };
}
