// R104: the states of a snag and what the list and the steering view count. Pure: the screen,
// the steering view and the tests use the same functions, so a figure equals its list.

export const SNAG_STATES = ["open", "cleared", "accepted", "refused", "reopened"] as const;
export type SnagState = (typeof SNAG_STATES)[number];

/** The states a person may record after each one (the database checks the same, AR229). */
export const SNAG_NEXT: Record<SnagState, readonly Exclude<SnagState, "open">[]> = {
  open: ["cleared"],
  reopened: ["cleared"],
  cleared: ["accepted", "refused", "reopened"],
  refused: ["cleared"],
  accepted: ["reopened"],
};

/** The roles that record states and assignments (the database checks the same). */
export const SNAG_ACTOR_ROLES = [
  "administrator",
  "change_manager",
  "producer",
  "checker",
  "approver",
] as const;

/** What a snag row needs for counting. */
export type SnagCounted = {
  state: SnagState;
  dueOn: string | null;
  /** Whether the project's latest list holds it: a snag absent from it is listed, not counted. */
  inLatestList: boolean;
};

/** Waits on us: never cleared, reopened, or refused by the project manager. */
export const toClear = (s: SnagCounted) =>
  s.inLatestList && (s.state === "open" || s.state === "reopened" || s.state === "refused");
/** Cleared by us, waiting for the project manager's answer. */
export const awaitingAnswer = (s: SnagCounted) => s.inLatestList && s.state === "cleared";
/** To clear, and its due date (Paris calendar day) is behind us. */
export const overdue = (s: SnagCounted, today: string) =>
  toClear(s) && s.dueOn !== null && s.dueOn < today;

export const SNAG_FILTERS = [
  "toClear",
  "awaitingAnswer",
  "overdue",
  "accepted",
  "absent",
  "all",
] as const;
export type SnagFilter = (typeof SNAG_FILTERS)[number];

export function filterSnags<T extends SnagCounted>(rows: T[], filter: SnagFilter, today: string) {
  switch (filter) {
    case "toClear":
      return rows.filter(toClear);
    case "awaitingAnswer":
      return rows.filter(awaitingAnswer);
    case "overdue":
      return rows.filter((s) => overdue(s, today));
    case "accepted":
      return rows.filter((s) => s.inLatestList && s.state === "accepted");
    case "absent":
      return rows.filter((s) => !s.inLatestList);
    case "all":
      return rows;
  }
}

export function countSnags(rows: SnagCounted[], today: string): Record<SnagFilter, number> {
  return Object.fromEntries(
    SNAG_FILTERS.map((f) => [f, filterSnags(rows, f, today).length]),
  ) as Record<SnagFilter, number>;
}
