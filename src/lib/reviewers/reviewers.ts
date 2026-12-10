// R99: the reviewer of each returned file. A project keeps a list of reviewers; each returned file
// names one, or reads "reviewer not recorded". Filters take a reviewer's id or NOT_RECORDED; a
// file that is not a return (and a refusal of a design office's index) has no reviewer key and is
// kept by no reviewer filter.
import { z } from "zod";

export const REVIEWER_KINDS = [
  "project_manager",
  "technical_inspector",
  "architect",
  "fire_safety_coordinator",
  "client_adviser",
  "other",
] as const;
export type ReviewerKind = (typeof REVIEWER_KINDS)[number];

/** The filter value of the returned files whose reviewer is not recorded. */
export const NOT_RECORDED = "none";

/** A reviewer filter: a reviewer's id, or NOT_RECORDED. */
export const reviewerFilterSchema = z.union([z.uuid(), z.literal(NOT_RECORDED)]);
export type ReviewerFilter = z.infer<typeof reviewerFilterSchema>;

export type Reviewer = {
  id: string;
  label: string;
  kind: ReviewerKind;
  expected: boolean;
  withdrawn: boolean;
  /** ISO timestamp from which the reviewer is expected without a break, null when not expected. */
  expectedSince: string | null;
};

/** The reviewer key of a returned file: its reviewer's id, or NOT_RECORDED. */
export const reviewerKey = (reviewerId: string | null) => reviewerId ?? NOT_RECORDED;

/** Whether a row with these reviewer keys is kept by the filter (no filter keeps every row). */
export function keptByReviewer(
  keys: Iterable<string> | string | null | undefined,
  filter: ReviewerFilter | undefined,
): boolean {
  if (!filter) return true;
  if (keys === null || keys === undefined) return false;
  if (typeof keys === "string") return keys === filter;
  for (const k of keys) if (k === filter) return true;
  return false;
}

/** The reviewers an import offers: the current ones, by label. */
export const offeredReviewers = (reviewers: Reviewer[]) =>
  reviewers
    .filter((r) => !r.withdrawn)
    .sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }));

/**
 * The expected reviewers with no file on an index deposited on `depositedOn`: an index deposited
 * before a reviewer became expected does not await that reviewer (no day is counted that the
 * reviewer's expectation did not cover).
 */
/** The Paris calendar day of an instant: deposit dates are Paris days (register_deposit_dates). */
const parisDay = (instant: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date(instant));

export function missingReviewers(
  reviewers: Reviewer[],
  returnedBy: ReadonlySet<string>,
  depositedOn: string | null,
): Reviewer[] {
  if (!depositedOn) return [];
  return reviewers.filter(
    (r) =>
      r.expected &&
      !r.withdrawn &&
      r.expectedSince !== null &&
      parisDay(r.expectedSince) <= depositedOn &&
      !returnedBy.has(r.id),
  );
}
