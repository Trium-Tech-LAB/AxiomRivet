// What the assistant bench derives from the fabricated project instead of typing it per question:
// the change orders in force at (X, T), the pieces a question may draw on, the labels shown beside
// a citation, and the preset question's expected list. Pure. See evals/ASSISTANT.md, section 3.

import {
  ASSISTANT_PIECES,
  ASSISTANT_PRECEDENCE,
  ASSISTANT_REGISTER,
  ASSISTANT_REQUIREMENTS,
  type BenchPiece,
  CHECKPOINTS,
  type Checkpoint,
  type PieceKey,
  STATUS_EVENTS,
} from "../../../tests/fixtures/assistant.ts";
import type { Question } from "../../assistant/questions.ts";

export type AsOf = { x: string; t: Checkpoint };

export const PIECES = new Map<PieceKey, BenchPiece>(ASSISTANT_PIECES.map((p) => [p.key, p]));

export function piece(key: PieceKey): BenchPiece {
  const found = PIECES.get(key);
  if (!found) throw new Error(`unknown piece ${key}`);
  return found;
}

export const isPieceKey = (key: string): key is PieceKey => PIECES.has(key as PieceKey);

const order = (t: Checkpoint) => CHECKPOINTS.indexOf(t);

/** The latest status entry of a change order recorded at or before T, if any. */
function latestStatus(key: PieceKey, t: Checkpoint) {
  return STATUS_EVENTS.filter((e) => e.changeOrder === key && order(e.at) <= order(t)).at(-1);
}

/**
 * Decision D1 (docs/PLAN-v3.md, step 45): a change order is in force at X, as recorded at T, when
 * its latest status entered at or before T is `accepted` with an effective date at or before X.
 */
export function inForce(key: PieceKey, { x, t }: AsOf): boolean {
  const latest = latestStatus(key, t);
  return latest?.status === "accepted" && (latest.effectiveOn ?? "9999-12-31") <= x;
}

/** The effective date shown for a change order at T: its latest accepted entry's, else null. */
export function effectiveOn(key: PieceKey, t: Checkpoint): string | null {
  const latest = latestStatus(key, t);
  return latest?.status === "accepted" ? (latest.effectiveOn ?? null) : null;
}

/**
 * Pieces a question may draw on: the bench project's, in force at its date (change orders by D1,
 * minutes from their meeting date), within its filters.
 */
export function allowedPieces(question: Pick<Question, "asOf" | "filters">): Set<PieceKey> {
  const { phase, pieceKind } = question.filters;
  const allowed = new Set<PieceKey>();
  for (const p of ASSISTANT_PIECES) {
    if (p.project !== "a") continue;
    if (p.kind === "change_order" && !inForce(p.key, question.asOf)) continue;
    // R43 decision: minutes count from the meeting date written in them, never the import date.
    if (p.phase === "site_meeting" && (p.date === null || p.date > question.asOf.x)) continue;
    if (phase && !phase.includes(p.phase)) continue;
    if (pieceKind && !pieceKind.includes(p.kind)) continue;
    allowed.add(p.key);
  }
  return allowed;
}

export function forbiddenPieces(question: Pick<Question, "asOf" | "filters">): Set<PieceKey> {
  const allowed = allowedPieces(question);
  return new Set(ASSISTANT_PIECES.map((p) => p.key).filter((key) => !allowed.has(key)));
}

export type Labels = {
  phase: string;
  piece: string;
  number: string;
  revision: string | null;
  date: string | null;
};

/** What must be shown beside a citation of the piece, for a question asked at (X, T). */
export function labelsOf(key: PieceKey, { t }: AsOf): Labels {
  const p = piece(key);
  return {
    phase: p.phase,
    piece: p.key,
    number: p.number,
    revision: p.revision,
    date: p.kind === "change_order" ? effectiveOn(key, t) : p.date,
  };
}

/**
 * The precedence a contradiction between two pieces must show: the recorded order when both are
 * ranked by it (contract pieces and change orders), else null: the tool states none.
 */
export function expectedPrecedence(a: PieceKey, b: PieceKey): readonly string[] | null {
  const ranked = (key: PieceKey) =>
    (ASSISTANT_PRECEDENCE as readonly string[]).includes(piece(key).kind) &&
    piece(key).project === "a";
  return ranked(a) && ranked(b) ? ASSISTANT_PRECEDENCE : null;
}

export type DerivedLine = {
  requirement: string;
  source: PieceKey;
  passage: string;
  changeOrder?: { number: string; effectiveOn: string };
};

/** The preset question's list for a register entry at (X, T), derived from the register. */
export function presetLines(entryId: string, asOf: AsOf): DerivedLine[] {
  const entry = ASSISTANT_REGISTER.find((e) => e.id === entryId);
  if (!entry) throw new Error(`unknown register entry ${entryId}`);
  return ASSISTANT_REQUIREMENTS.filter(
    (r) =>
      r.status === "validated" &&
      r.workPackage === entry.workPackage &&
      r.concerns.includes(entry.kind),
  ).map((r) => {
    const amendment = r.amendments.filter((a) => inForce(a.changeOrder, asOf)).at(-1);
    if (!amendment) return { requirement: r.id, source: r.piece, passage: r.passage };
    return {
      requirement: r.id,
      source: amendment.changeOrder,
      passage: amendment.passage,
      changeOrder: {
        number: piece(amendment.changeOrder).number,
        effectiveOn: effectiveOn(amendment.changeOrder, asOf.t) ?? "",
      },
    };
  });
}

/** Requirements a preset list may hold for the entry: validated, of the entry's work package. */
export function admissibleRequirements(entryId: string): Set<string> {
  const entry = ASSISTANT_REGISTER.find((e) => e.id === entryId);
  if (!entry) throw new Error(`unknown register entry ${entryId}`);
  return new Set(
    ASSISTANT_REQUIREMENTS.filter(
      (r) => r.status === "validated" && r.workPackage === entry.workPackage,
    ).map((r) => r.id),
  );
}
