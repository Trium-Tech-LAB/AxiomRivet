// R89: the tender register. What the server works out from the findings a person sorted: which
// work packages a finding belongs to, what of a question may leave the tool, and the handover
// sheet. No model, no score: lists, and counts that are the lengths of those lists.
import type { Json } from "../database.types";

export const TENDER_TRIAGE = ["to_triage", "dismissed", "watch_point", "question"] as const;
export type TenderTriage = (typeof TENDER_TRIAGE)[number];

export const TENDER_DISMISS_REASONS = [
  "legitimate_difference",
  "covered_elsewhere",
  "out_of_scope",
  "other",
] as const;
export type TenderDismissReason = (typeof TENDER_DISMISS_REASONS)[number];

/** What became of a finding since the reading before (R84's four cases). */
export const TENDER_CHANGES = ["new", "unchanged", "changed", "lifted"] as const;
export type TenderChange = (typeof TENDER_CHANGES)[number];

export const TENDER_PASSES = [
  "documents_as_priced",
  "pricing_coverage",
  "priced_equipment",
] as const;

export type RegisterSource = {
  side: "tender" | "baseline";
  name: string;
  passage: string | null;
  /** Tender side: a person recorded the piece as handed to the client. */
  submitted: boolean;
};

export type Detail = Record<string, Json | undefined>;

/** The group of what belongs to no work package: the pieces common to all of them. */
export const COMMON = "common";

/**
 * The work packages a finding belongs to: its own, else those of its tender piece, else those of
 * its signed piece; none means common to all.
 */
export function packagesOf(
  finding: { workPackageId: string | null; pieceId: string | null; documentId: string | null },
  piecePackages: Map<string, string[]>,
  documentPackages: Map<string, string[]>,
): string[] {
  if (finding.workPackageId) return [finding.workPackageId];
  const ofPiece = piecePackages.get(finding.pieceId ?? "") ?? [];
  if (ofPiece.length > 0) return ofPiece;
  return documentPackages.get(finding.documentId ?? "") ?? [];
}

const text = (value: Json | undefined) => (typeof value === "string" && value !== "" ? value : "");
const written = (detail: Detail, side: "tender" | "baseline") =>
  [text(detail[`${side}_quantity`]), text(detail[`${side}_unit`])].filter(Boolean).join(" ");

/**
 * Whether `passage` opens with `number` as its own number: a row or an article of a signed piece
 * starts with it, after the word "Article" at most. The number met further in the text (a
 * quantity, a diameter, a reference to another article) is not it.
 */
function opensWith(passage: string, number: string) {
  const text = passage.trimStart().replace(/^art(?:icle|\.)?\s+/i, "");
  return text.startsWith(number) && !/^(?:[\p{L}\d]|\.\d)/u.test(text.slice(number.length));
}

export type QuestionLine = {
  /** Whether every tender source of the finding was recorded as handed to the client. */
  tenderLeaves: boolean;
  /** The article number, when the contract side itself carries it. */
  article: string;
  baselineWritten: string;
  tenderWritten: string;
  tenderIndex: string;
  baselineIndex: string;
  sources: { name: string; passage: string | null }[];
};

/**
 * What of a finding may leave the tool in the export of the questions: the contract side only.
 * A source of the baseline always; a source of the tender file only when a person recorded its
 * piece as handed to the client. A value the finding carries from the tender side (a quantity, a
 * mention, an index, an article number) leaves only when every tender source is so recorded; the
 * article number also when the finding cites the signed side alone, or when a signed passage
 * that leaves opens with it. Null when nothing of the finding may leave.
 */
export function questionLine(detail: Detail, sources: RegisterSource[]): QuestionLine | null {
  const leaving = sources.filter((s) => s.side === "baseline" || s.submitted);
  if (leaving.length === 0) return null;
  const tender = sources.filter((s) => s.side === "tender");
  const tenderLeaves = tender.length > 0 && tender.every((s) => s.submitted);
  const article = text(detail.article);
  const articleLeaves =
    article !== "" &&
    (tenderLeaves ||
      tender.length === 0 ||
      leaving.some(
        (s) => s.side === "baseline" && s.passage !== null && opensWith(s.passage, article),
      ));
  return {
    tenderLeaves,
    article: articleLeaves ? article : "",
    baselineWritten: written(detail, "baseline"),
    tenderWritten: tenderLeaves ? written(detail, "tender") : "",
    baselineIndex: text(detail.baseline_index),
    tenderIndex: tenderLeaves ? text(detail.tender_index) : "",
    sources: leaving.map((s) => ({ name: s.name, passage: s.passage })),
  };
}

/**
 * Whether the export may name the kind of a finding. A kind of the pricing coverage says what
 * the pricing study holds (no row for an article, an empty price cell, a mention, another
 * quantity), and a kind of the priced equipment what a quote holds (a value that differs, a
 * requirement it does not answer): they leave only with the tender side. A kind of the
 * comparison names a difference between the tender documents and the signed ones, which the
 * client wrote both. Any other pass is read as internal.
 */
export function kindLeaves(pass: string, line: QuestionLine) {
  return pass === "documents_as_priced" || line.tenderLeaves;
}

export type SheetPiece = {
  id: string;
  fileName: string;
  kind: string;
  standing: "internal" | "submitted" | null;
  workPackageIds: string[];
};
export type SheetPair = {
  state: string;
  tender: string | null;
  baseline: string | null;
  workPackageIds: string[];
};
export type SheetFinding = {
  id: string;
  kind: string;
  article: string;
  note: string | null;
  workPackageIds: string[];
};

/** A validated item of the offer assumptions register (R90), as the sheet lists it. */
export type SheetItem = {
  id: string;
  kind: string;
  text: string;
  article: string;
  equipmentTag: string;
  /** The tender piece that writes it and its passage, amounts masked; null when a person states it. */
  source: { pieceName: string; passage: string } | null;
  /** Who entered an item with no written source, and when: shown as stated, never as a citation. */
  statedBy: string | null;
  statedAt: string;
  fate: string | null;
  /** The model that proposed it before a person validated it; null for a person's entry. */
  model: string | null;
  /** Proposed under a version of the feature no person validated. */
  indicative: boolean;
  workPackageIds: string[];
};

/** A line of the equipment list a quote prices (R91), as the sheet lists it. No amount. */
export type SheetPriced = {
  id: string;
  tag: string;
  designation: string;
  quote: string;
  supplierReference: string;
  quotedOn: string;
  validUntil: string;
  pricedReference: string;
  workPackageIds: string[];
};

export const PAIR_STATES = [
  "identical",
  "different",
  "only_in_tender",
  "only_in_baseline",
  "undecided",
] as const;

export type HandoverGroup = {
  /** A work package, or `COMMON` for what belongs to none. */
  workPackageId: string;
  code: string | null;
  pieces: SheetPiece[];
  pairs: Record<(typeof PAIR_STATES)[number], SheetPair[]>;
  watchPoints: SheetFinding[];
  questions: SheetFinding[];
  items: SheetItem[];
  priced: SheetPriced[];
};

/**
 * The handover sheet: one group per work package, then what belongs to none. Lists only; every
 * figure shown is the length of one of them. What concerns two work packages is listed under
 * each. A group with nothing to list is left out.
 */
export function handoverSheet(input: {
  workPackages: { id: string; code: string }[];
  pieces: SheetPiece[];
  pairs: SheetPair[];
  watchPoints: SheetFinding[];
  questions: SheetFinding[];
  items?: SheetItem[];
  priced?: SheetPriced[];
}): HandoverGroup[] {
  const known = new Set(input.workPackages.map((wp) => wp.id));
  const inGroup =
    (group: string) =>
    <T extends { workPackageIds: string[] }>(x: T) => {
      const own = x.workPackageIds.filter((id) => known.has(id));
      return group === COMMON ? own.length === 0 : own.includes(group);
    };
  return [...input.workPackages, { id: COMMON, code: null }]
    .map((wp) => {
      const mine = inGroup(wp.id);
      const pairs = input.pairs.filter(mine);
      return {
        workPackageId: wp.id,
        code: wp.code,
        pieces: input.pieces.filter(mine),
        pairs: Object.fromEntries(
          PAIR_STATES.map((state) => [state, pairs.filter((p) => p.state === state)]),
        ) as HandoverGroup["pairs"],
        watchPoints: input.watchPoints.filter(mine),
        questions: input.questions.filter(mine),
        items: (input.items ?? []).filter(mine),
        priced: (input.priced ?? []).filter(mine),
      };
    })
    .filter(
      (g) =>
        g.pieces.length +
          g.watchPoints.length +
          g.questions.length +
          g.items.length +
          g.priced.length +
          PAIR_STATES.reduce((n, state) => n + g.pairs[state].length, 0) >
        0,
    );
}
