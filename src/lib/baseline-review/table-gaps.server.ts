// R82 and R143: the stated-against-stated checks of a note's or a schedule's tables (totals,
// balances, duct velocities), run by the engine and Lean on values nobody validated. A check that
// finds no gap is only counted; a gap is a possible gap, never a check result (invariant 1).

import type { readCalculationNote } from "../calc-note/read";
import { type EngineOutcome, EngineUnavailable, runEngine } from "../checks/engine.server";
import { checkWithLean, leanInputFor } from "../checks/lean.server";
import { combine, engineRequest, type Snapshot } from "../checks/run.server";
import type { TableCheck } from "./tables";

type Reading = Awaited<ReturnType<typeof readCalculationNote>>;

/** A stored fragment of the piece read, as the citation of a value is matched to it. */
export type StoredFragment = {
  id: string;
  ordinal: number;
  text: string;
  sheet: string | null;
  row_number: number | null;
  page: number | null;
};

export type TableCitation = { document_id: string; fragment_id: string; passage: string };

/**
 * The passages of the stored fragments a check's values rest on: the value with its row's label
 * when they stand close together ("Total ... 300 m3/h"), else the value as written, an exact
 * passage either way. Null when one value cannot be cited (the check is then counted uncited).
 */
export function citeTableCheck(
  check: TableCheck,
  reading: Reading,
  stored: StoredFragment[],
  documentId: string,
): TableCitation[] | null {
  const cites = check.cites.flatMap((v) => {
    const text = reading.fragments[v.fragment]?.text ?? "";
    const start = v.label ? text.lastIndexOf(v.label, v.offset) : -1;
    const row =
      start >= 0 && v.offset - start <= 200
        ? text.slice(start, v.offset + v.passage.length)
        : v.passage;
    // The stored fragment at the value's own place: the reader's ordinal, else its sheet row or
    // page; a passage found elsewhere is evidence only when no other fragment holds it.
    const read = reading.fragments[v.fragment];
    const atPlace = (f: StoredFragment) =>
      f.ordinal === v.fragment ||
      (read?.sheet !== undefined && f.sheet === read.sheet && f.row_number === read.rowNumber) ||
      (read?.page != null && read.sheet === undefined && f.page === read.page);
    const pick = (needle: string) => {
      const holding = stored.filter((f) => f.text.includes(needle));
      return holding.find(atPlace) ?? (holding.length === 1 ? holding[0] : undefined);
    };
    const at = pick(row) ?? pick(v.passage);
    if (!at) return [];
    const passage = at.text.includes(row) ? row : v.passage;
    return [{ document_id: documentId, fragment_id: at.id, passage: passage.slice(0, 4000) }];
  });
  return cites.length < check.cites.length ? null : dedupe(cites);
}

export const dedupe = <T extends { fragment_id: string; passage: string }>(list: T[]) =>
  list.filter(
    (s, i) =>
      list.findIndex((o) => o.fragment_id === s.fragment_id && o.passage === s.passage) === i,
  );

export type TableOutcome =
  | "no_gap"
  | "not_verifiable"
  | "unavailable"
  | {
      assurance: "formal_proof" | "calculation";
      /** The engine's recomputed value as it gave it, in its own unit (`computedUnit`). */
      computed: string | null;
      /** The same value as an exact fraction "num/den", converted on display without rounding. */
      computedExact: string | null;
      computedUnit: string | null;
    };

/**
 * One check on values nobody validated: the engine, then Lean on a gap only. A result that finds
 * no gap is only counted (R82); a gap Lean could not refute keeps the assurance `calculation`.
 */
export async function evaluateTableCheck(check: TableCheck): Promise<TableOutcome> {
  const snapshot: Snapshot = {
    check_id: "baseline-review",
    rule: check.rule,
    requirement: {
      comparator: check.requirement.comparator,
      threshold: check.requirement.threshold,
      unit: check.requirement.unit,
      ...(check.requirement.tolerance && { tolerance: check.requirement.tolerance }),
    },
    inputs: check.inputs.map((i, n) => ({
      id: String(n),
      name: i.name,
      value: i.value,
      unit: i.unit,
    })),
  };
  const request = engineRequest(snapshot);
  let engine: EngineOutcome;
  try {
    engine = await runEngine(request);
  } catch (error) {
    if (error instanceof EngineUnavailable) return "unavailable";
    throw error;
  }
  if (engine.state === "satisfied") return "no_gap";
  if (engine.state !== "violated") return "not_verifiable";
  const input = leanInputFor(request, engine);
  const combined = combine(engine, input ? await checkWithLean(input) : null);
  const value = engine.computed ?? engine.value ?? null;
  return {
    assurance: combined.assurance === "formal_proof" ? "formal_proof" : "calculation",
    computed: value?.decimal ?? null,
    computedExact: value ? `${value.num}/${value.den}` : null,
    computedUnit: value?.unit ?? null,
  };
}
