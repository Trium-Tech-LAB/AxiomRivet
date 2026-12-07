import type { RequirementProposal } from "../llm";
import { type Comparator, ENGINE_UNIT_KINDS, foldUnit } from "./values";

// French phrasings of a bound. Accented letters are built from code points: only fr.ts holds
// accented characters, and the formatter rewrites escapes into literal letters.
const [EA, AG] = [String.fromCodePoint(0xe9), String.fromCodePoint(0xe0)];
const MAX = [
  `ne d${EA}passe pas`,
  `ne doit pas d${EA}passer`,
  `inf${EA}rieure? ou ${EA}gale? ${AG}`,
  "au plus",
  "au maximum",
  "maximale? de",
  `limit${EA}e? ${AG}`,
].join("|");
const MIN = [`au moins`, `sup${EA}rieure? ou ${EA}gale? ${AG}`, "au minimum", "minimale? de"].join(
  "|",
);
const [SQ2, CU3] = [String.fromCodePoint(0xb2), String.fromCodePoint(0xb3)];
const UNIT = [
  // R49, electrical power; longest first.
  "kVA",
  "VA",
  "kV",
  "kA",
  "mA",
  "lux",
  "lx",
  "V",
  "A",
  "m3\\/h",
  `m${CU3}\\/h`,
  "m3\\/s",
  `m${CU3}\\/s`,
  "l\\/s",
  "l\\/h",
  "m\\/s",
  "kPa",
  "Pa",
  "bar",
  "kW",
  "W",
  "mm2",
  `mm${SQ2}`,
  "cm2",
  `cm${SQ2}`,
  "m2",
  `m${SQ2}`,
  "mm",
  "cm",
  "m",
].join("|");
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
    const kind = ENGINE_UNIT_KINDS[foldUnit(unit)];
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
