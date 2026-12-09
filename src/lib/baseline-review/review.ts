// R79 to R85 (docs/ROADMAP.md, "Contract baseline review"): the passes of a review run, the kinds
// of findings and their triage. Pure values shared by the server and the screen.

import type { Database } from "../database.types";

export type ReviewPass = Database["public"]["Enums"]["review_pass"];
export type FindingKind = Database["public"]["Enums"]["review_finding_kind"];
export type TriageStatus = Database["public"]["Enums"]["review_triage"];
export type DismissReason = Database["public"]["Enums"]["review_dismiss_reason"];
export type PieceKind = Database["public"]["Enums"]["piece_kind"];

/** The order a run follows. Reading first; the passes of the model after the ones without it. */
export const PASS_ORDER = [
  "reading",
  "piece_list",
  "cctp_dpgf",
  "tags",
  "indices",
  "tables",
  "requirements",
  "differing_values",
  "interfaces",
] as const satisfies readonly ReviewPass[];

/** Phase A (R80): no model, no cost. */
export const PHASE_A: readonly ReviewPass[] = ["piece_list", "cctp_dpgf", "tags", "indices"];
/** Phase B (R81): the model, quoted first. `differing_values` itself calls no model. */
export const PHASE_B: readonly ReviewPass[] = ["requirements", "differing_values", "interfaces"];
/** Phase C (R82): the engine on values nobody validated, possible gaps only. */
export const PHASE_C: readonly ReviewPass[] = ["tables"];
/** Passes that call the model, bounded by the run's cap. */
export const MODEL_PASSES: readonly ReviewPass[] = ["requirements", "interfaces"];

export const FINDING_KINDS = [
  "piece_not_received",
  "piece_not_listed",
  "piece_index_differs",
  "article_without_row",
  "row_without_article",
  "tag_gap",
  "index_cited_differs",
  "differing_values",
  "interface_gap",
  "interface_overlap",
  "table_total",
  "table_velocity",
  "table_balance",
] as const satisfies readonly FindingKind[];

/** Mirrors public.finding_pass. */
export function passOf(kind: FindingKind): ReviewPass {
  switch (kind) {
    case "piece_not_received":
    case "piece_not_listed":
    case "piece_index_differs":
      return "piece_list";
    case "article_without_row":
    case "row_without_article":
      return "cctp_dpgf";
    case "tag_gap":
      return "tags";
    case "index_cited_differs":
      return "indices";
    case "differing_values":
      return "differing_values";
    case "interface_gap":
    case "interface_overlap":
      return "interfaces";
    default:
      return "tables";
  }
}

export const TRIAGE_STATUSES = [
  "to_triage",
  "dismissed",
  "question",
  "decided",
] as const satisfies readonly TriageStatus[];

export const DISMISS_REASONS = [
  "legitimate_difference",
  "general_clause",
  "covered_elsewhere",
  "other",
] as const satisfies readonly DismissReason[];

/** Which pieces a pass reads, by kind; the others are "not applicable" on their reading sheet. */
export function passApplies(pass: ReviewPass, kind: PieceKind): boolean {
  switch (pass) {
    case "reading":
      return true;
    case "piece_list":
      return kind !== "change_order";
    case "cctp_dpgf":
      return kind === "cctp" || kind === "dpgf";
    case "tags":
      return kind === "drawing" || kind === "equipment_schedule" || kind === "dpgf";
    case "indices":
      return kind !== "drawing";
    case "tables":
      return kind === "equipment_schedule" || kind === "technical_note";
    case "requirements":
    case "differing_values":
    case "interfaces":
      return kind !== "drawing";
  }
}

/** Normalises an index label as written ("ind. b", "B ") for comparison. */
export const normalIndex = (label: string | null | undefined) =>
  (label ?? "")
    .trim()
    .toUpperCase()
    .replace(/^IND(?:ICE)?\.?\s*/, "") || null;
