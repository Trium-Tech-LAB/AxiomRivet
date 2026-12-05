// R40: the durations calibrated from the project's history (decision D8), as the server function
// `resolved_durations` returns them per work package and document kind, and what one entry's own
// overrides change. Pure code: the screen, the ranking and the export read the same values.

export const KINDS = [
  "drawing",
  "calculation_note",
  "datasheet",
  "method_statement",
  "other",
] as const;
export type Kind = (typeof KINDS)[number];

export const CALIBRATED = ["client_review", "reply_time", "review_cycles"] as const;
export type Calibrated = (typeof CALIBRATED)[number];
export const RESOLVED = [...CALIBRATED, "resubmission_margin"] as const;
export type Resolved = (typeof RESOLVED)[number];

/** Where a value comes from, the first that applies winning. */
export const LEVELS = [
  "entry",
  "override",
  "scope",
  "kind",
  "computed",
  "entered",
  "contract",
  "none",
] as const;
export type Level = (typeof LEVELS)[number];

export type ResolvedValue = {
  duration: Resolved;
  workPackageId: string | null;
  kind: string;
  value: number | null;
  level: Level;
  /** The window used and the completed observations of the scope. */
  n: number | null;
  total: number | null;
  openCounted: number | null;
  excluded: number | null;
  /** The same kind over the whole project. */
  kindN: number | null;
  kindTotal: number | null;
  windowK: number;
  minimumM: number;
  calibratedValue: number | null;
  calibratedLevel: "scope" | "kind" | "computed" | null;
  enteredDays: number | null;
  enteredSource: "entered" | "contract" | null;
  enteredPassage: string | null;
  enteredFragmentId: string | null;
  overrideReason: string | null;
  overrideAt: string | null;
  components: { cycles: number; review: number; reply: number } | null;
};

/** The latest override of one entry, per duration (a null value withdraws it). */
export type EntryOverride = { duration: Resolved; value: number | null; reason: string };

export type Applied = { value: number | null; level: Level };

const key = (workPackageId: string | null, kind: string, duration: Resolved) =>
  `${workPackageId ?? ""}|${kind}|${duration}`;

export class DurationTable {
  private readonly byKey: Map<string, ResolvedValue>;
  constructor(readonly rows: ResolvedValue[]) {
    this.byKey = new Map(rows.map((r) => [key(r.workPackageId, r.kind, r.duration), r]));
  }
  get(workPackageId: string | null, kind: string, duration: Resolved) {
    return this.byKey.get(key(workPackageId, kind, duration)) ?? null;
  }
}

/** A scope's value, with a value entered with a citation named as the contract's. */
export function levelOf(row: ResolvedValue | null): Applied {
  if (!row) return { value: null, level: "none" };
  if (row.level === "entered" && row.enteredSource === "contract")
    return { value: row.value, level: "contract" };
  return { value: row.value, level: row.level };
}

/**
 * The values that apply to one entry: its own override wins; the resubmission margin is then
 * recomputed from the entry's terms when the scope's margin was computed, so that an override of
 * the review delay of one entry moves its margin too.
 */
export function forEntry(
  table: DurationTable,
  workPackageId: string | null,
  kind: string,
  overrides: EntryOverride[],
): Record<Resolved, Applied> {
  const own = new Map(
    overrides.filter((o) => o.value !== null).map((o) => [o.duration, o.value as number]),
  );
  const out = {} as Record<Resolved, Applied>;
  for (const d of CALIBRATED) {
    const v = own.get(d);
    out[d] =
      v !== undefined ? { value: v, level: "entry" } : levelOf(table.get(workPackageId, kind, d));
  }
  const margin = own.get("resubmission_margin");
  const scope = table.get(workPackageId, kind, "resubmission_margin");
  if (margin !== undefined) {
    out.resubmission_margin = { value: margin, level: "entry" };
  } else if (scope?.level === "override") {
    out.resubmission_margin = { value: scope.value, level: "override" };
  } else {
    const cycles = out.review_cycles.value;
    const review = out.client_review.value;
    const reply = out.reply_time.value;
    const touched = CALIBRATED.some((d) => own.has(d));
    if (touched && cycles !== null && review !== null && reply !== null) {
      out.resubmission_margin = {
        value: Math.max(cycles - 1, 0) * (review + reply),
        level: "computed",
      };
    } else {
      out.resubmission_margin = levelOf(scope);
    }
  }
  return out;
}

/** "median of 6 reviews, window of 10" and its fallback, as message variables. */
export type Basis =
  | { kind: "override"; reason: string; at: string | null; calibrated: number | null }
  | { kind: "scope" | "kind"; n: number; total: number; open: number; excluded: number }
  | { kind: "computed"; cycles: number; review: number; reply: number }
  | { kind: "entered" | "contract"; passage: string | null; kindTotal: number; m: number }
  | { kind: "none"; kindTotal: number; m: number };

export function basisOf(row: ResolvedValue): Basis {
  if (row.level === "override")
    return {
      kind: "override",
      reason: row.overrideReason ?? "",
      at: row.overrideAt,
      calibrated: row.calibratedValue,
    };
  if (row.level === "scope")
    return {
      kind: "scope",
      n: row.n ?? 0,
      total: row.total ?? 0,
      open: row.openCounted ?? 0,
      excluded: row.excluded ?? 0,
    };
  if (row.level === "kind")
    return {
      kind: "kind",
      n: row.kindN ?? 0,
      total: row.kindTotal ?? 0,
      open: row.openCounted ?? 0,
      excluded: row.excluded ?? 0,
    };
  if (row.level === "computed" && row.components) return { kind: "computed", ...row.components };
  if (row.level === "entered")
    return {
      kind: row.enteredSource === "contract" ? "contract" : "entered",
      passage: row.enteredPassage,
      kindTotal: row.kindTotal ?? 0,
      m: row.minimumM,
    };
  return { kind: "none", kindTotal: row.kindTotal ?? 0, m: row.minimumM };
}
