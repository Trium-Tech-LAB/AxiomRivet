// R95: the project manager's late review returns. Pure: the register rows as the caller reads them
// (R10), the review duration each one resolves (R39, R40) and today in Paris give two lists, the
// indices whose return is overdue and those that cannot be judged because no review duration is
// set. The tool counts days: it never says who is liable for a delay nor what the contract grants.

import type { Level } from "../register/calibration";
import type { RegisterRow } from "../register/rank";

/** Where the review duration used comes from, as the list and the export name it. */
export const REVIEW_SOURCES = [
  "contract",
  "entered",
  "calibrated",
  "override",
  "document",
] as const;
export type ReviewSource = (typeof REVIEW_SOURCES)[number];

const CALIBRATED_LEVELS: readonly Level[] = ["scope", "kind", "computed"];

/** The source of a resolved duration, or null when none is set (level `none`). */
export function reviewSourceOf(level: Level): ReviewSource | null {
  if (level === "contract") return "contract";
  if (level === "entered") return "entered";
  // A person's value for a package and kind, or for this one document (R40).
  if (level === "override") return "override";
  if (level === "entry") return "document";
  if (CALIBRATED_LEVELS.includes(level)) return "calibrated";
  return null;
}

/** One index awaiting its return, with the review duration its entry resolves. */
export type AwaitedIn = {
  entryId: string;
  code: string;
  title: string;
  /** The register kind, which with the package locates a calibrated duration (R40). */
  kind: string;
  workPackageId: string | null;
  index: string | null;
  depositedOn: string | null;
  /** The client's review duration in calendar days, null when none is set. */
  reviewDays: number | null;
  reviewLevel: Level;
  /**
   * R99: the expected reviewers (labels) with no file for this index yet. Empty when the project
   * expects no reviewer: the index then awaits its first return only.
   */
  missing: string[];
};

export type LateReturn = AwaitedIn & {
  reviewDays: number;
  source: ReviewSource;
  /** A calibrated duration while the calibration is not validated: said beside it. */
  indicative: boolean;
  /** The deposit day plus the review duration. */
  dueOn: string;
  daysOver: number;
};

/** Why an awaited index is listed apart and never counted as overdue. */
export type ApartReason = "no_review_duration" | "no_deposit_date";
export type ApartReturn = AwaitedIn & { reason: ApartReason };

const DAY = 86_400_000;
const time = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** `day` moved by `days`, in UTC calendar arithmetic. */
export const plusDays = (day: string, days: number) =>
  new Date(time(day) + days * DAY).toISOString().slice(0, 10);

/** Whole calendar days from `from` to `to`. */
export const daysBetween = (from: string, to: string) => Math.round((time(to) - time(from)) / DAY);

/** The steps of an index with at least one returned file, its next index not drafted yet. */
const returned = (r: RegisterRow) =>
  r.step === "sort" ||
  r.step === "code" ||
  r.step === "done" ||
  (r.step === "drafting" && r.nextIndex);

/**
 * The indices of the register that wait for the project manager's return: the current index is
 * deposited and no return of it is recorded (step `visa`, held by the project manager). R99: an
 * index returned by some reviewers waits as well while an expected reviewer has not returned it.
 * A status a person recorded on the entry is not read: it may date from an earlier index.
 */
export function awaitedReturns(
  rows: (RegisterRow & { reviewDays: number | null; reviewLevel: Level })[],
  /** R99: the expected reviewers still to return each row's current index (labels). */
  missingOf: (row: RegisterRow) => string[] = () => [],
): AwaitedIn[] {
  return rows.flatMap((r) => {
    if (r.step !== "visa" && !returned(r)) return [];
    const missing = missingOf(r);
    if (r.step !== "visa" && missing.length === 0) return [];
    return [
      {
        entryId: r.entryId,
        code: r.code,
        title: r.title,
        kind: r.kind,
        workPackageId: r.workPackageId,
        index: r.index,
        depositedOn: r.depositedOn,
        reviewDays: r.reviewDays,
        reviewLevel: r.reviewLevel,
        missing,
      },
    ];
  });
}

/**
 * The two lists: an index is overdue when it awaits its return, a review duration is set and the
 * deposit day plus that duration is before today; one with no duration (or no deposit day) is
 * listed apart, never counted. Overdue first by days over, then by code.
 */
export function lateReturns(
  awaited: AwaitedIn[],
  today: string,
  calibrationValidated: boolean,
): { overdue: LateReturn[]; apart: ApartReturn[] } {
  const overdue: LateReturn[] = [];
  const apart: ApartReturn[] = [];
  for (const a of awaited) {
    const source = a.reviewDays === null ? null : reviewSourceOf(a.reviewLevel);
    if (a.reviewDays === null || source === null) {
      apart.push({ ...a, reason: "no_review_duration" });
      continue;
    }
    if (a.depositedOn === null) {
      apart.push({ ...a, reason: "no_deposit_date" });
      continue;
    }
    const dueOn = plusDays(a.depositedOn, a.reviewDays);
    if (dueOn >= today) continue;
    overdue.push({
      ...a,
      reviewDays: a.reviewDays,
      source,
      indicative: source === "calibrated" && !calibrationValidated,
      dueOn,
      daysOver: daysBetween(dueOn, today),
    });
  }
  const byCode = (x: AwaitedIn, y: AwaitedIn) =>
    x.code.localeCompare(y.code, "en", { numeric: true }) || x.entryId.localeCompare(y.entryId);
  overdue.sort((x, y) => y.daysOver - x.daysOver || byCode(x, y));
  apart.sort(byCode);
  return { overdue, apart };
}
