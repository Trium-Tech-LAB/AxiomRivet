// R86: the rules' proposal for one file dropped into the tender file. Rules only: no model reads
// a tender piece at intake, whatever the deployment's settings. Pure.
import { classifyByRules, TEXT_SAMPLE_CHARS, type WorkPackageRef, words } from "../intake/classify";
import type { TenderKind, TenderPieceKind } from "./kinds";

export type TenderProposal = {
  kind: TenderKind | null;
  /** For a piece of the tender documents as priced: the kind of contract piece it is. */
  pieceKind: TenderPieceKind | null;
  workPackageIds: string[];
  index: string | null;
  datedOn: string | null;
};

const stem = (name: string) => name.replace(/^.*\//, "").replace(/\.[^.]{1,5}$/, "");

const SUBCONTRACTOR = / SOUS TRAITANTS? | SOUS TRAITANCE | SUBCONTRACTORS? /;

/** Words of a file name that tell a piece of the offer. The earliest match wins. */
const NAME_RULES: [TenderKind, RegExp][] = [
  ["subcontractor_quote", SUBCONTRACTOR],
  ["supplier_quote", / DEVIS | COTATION | OFFRE DE PRIX | QUOTES? | QUOTATION /],
  [
    "pricing_study",
    / ETUDE DE PRIX | DEBOURSES? | CHIFFRAGE | CHIFFREE?S? | SOUS DETAILS? | PRICING /,
  ],
  ["takeoff", / METRES? | AVANT METRES? | QUANTITATIFS? | TAKE ?OFFS? /],
  ["technical_memo", / MEMOIRE | TECHNICAL MEMO | METHOD STATEMENT /],
  ["consultation_qa", / QUESTIONS? (?:ET )?REPONSES? | Q R | FAQ | CLARIFICATIONS? /],
  ["offer_letter", / LETTRE D OFFRE | LETTRE DE CANDIDATURE | OFFER LETTER /],
];

/** Statements of a first page or of first rows; single short words are left to the name. */
const TEXT_RULES: [TenderKind, RegExp][] = [
  ["supplier_quote", / DEVIS N | OFFRE DE PRIX | VALIDITE DE L OFFRE | QUOTATION N /],
  ["pricing_study", / ETUDE DE PRIX | DEBOURSE SEC /],
  ["technical_memo", / MEMOIRE TECHNIQUE /],
  ["consultation_qa", / QUESTIONS? (?:ET )?REPONSES? /],
];

function earliest(text: string, rules: [TenderKind, RegExp][]): TenderKind | null {
  let best: { kind: TenderKind; at: number } | null = null;
  for (const [kind, rule] of rules) {
    const at = text.search(rule);
    if (at >= 0 && (best === null || at < best.at)) best = { kind, at };
  }
  return best?.kind ?? null;
}

/**
 * A word of the offer in the name first; else what R8's rules read of a contract piece, which
 * makes it a piece of the tender documents as priced; else a statement of the first page. A file
 * the rules leave open stays open: a person chooses.
 */
export function classifyTenderFile(
  path: string,
  sample: string,
  workPackages: WorkPackageRef[],
): TenderProposal {
  const contract = classifyByRules(path, sample, workPackages);
  const common = {
    workPackageIds: contract.workPackageIds,
    index: contract.index,
    datedOn: contract.datedOn,
  };
  const name = words(stem(path));
  let named = earliest(name, NAME_RULES);
  // "Devis sous-traitant": the quote is a subcontractor's wherever the word comes.
  if (named === "supplier_quote" && SUBCONTRACTOR.test(name)) named = "subcontractor_quote";
  if (named) return { ...common, kind: named, pieceKind: null, index: null };
  if (contract.kind)
    return { ...common, kind: "tender_document", pieceKind: contract.kind as TenderPieceKind };
  const stated = earliest(words(sample.slice(0, TEXT_SAMPLE_CHARS)), TEXT_RULES);
  return { ...common, kind: stated, pieceKind: null, index: null };
}
