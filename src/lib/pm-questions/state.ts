// R94: the state of a question to the project manager, shared by the server (which reads) and the
// screens (which filter). A count and its list use the same predicate, so they cannot differ.

export const PM_STATUSES = ["open", "sent", "answered", "closed"] as const;
export type PmStatus = (typeof PM_STATUSES)[number];
export const PM_SOURCES = ["passage", "remark", "entry", "finding", "relay"] as const;
export type PmSource = (typeof PM_SOURCES)[number];
export const PM_FILTERS = ["waiting", "overdue", "contract"] as const;
export type PmFilter = (typeof PM_FILTERS)[number];
/** The roles that raise a question and record its states (pm_question_actor in the database). */
export const PM_ACTOR_ROLES = [
  "administrator",
  "change_manager",
  "producer",
  "checker",
  "approver",
];

export type PmEvent = {
  status: PmStatus;
  statedOn: string | null;
  dueOn: string | null;
  body: string | null;
};

/** The latest state written by a person (`open` is written with the question). */
export const latestStatus = (events: PmEvent[]): PmStatus => events.at(-1)?.status ?? "open";

/** The due date in force: the one entered on the latest `open` row (raised or reopened). */
export const dueOf = (events: PmEvent[]): string | null =>
  lastOf(events, (e) => e.status === "open")?.dueOn ?? null;

/** The last element that matches (ES2022 has no Array.prototype.findLast). */
export function lastOf<T>(list: readonly T[], match: (item: T) => boolean): T | undefined {
  for (let i = list.length - 1; i >= 0; i--) {
    const item = list[i] as T;
    if (match(item)) return item;
  }
  return undefined;
}

/** Waiting for the project manager's answer: open or sent. */
export const isWaiting = (status: PmStatus) => status === "open" || status === "sent";

/** Waiting, and due before `today` (yyyy-mm-dd in Paris). */
export const isOverdue = (status: PmStatus, dueOn: string | null, today: string) =>
  isWaiting(status) && dueOn !== null && dueOn < today;

type Counted = {
  status: PmStatus;
  overdue: boolean;
  changesContract: boolean | null;
  hasChangeOrder: boolean;
};

/** The latest answer marked as changing the contract, with no change order linked now. */
export const changesContractWithoutOrder = (q: Counted) =>
  q.changesContract === true && !q.hasChangeOrder;

export const inPmFilter = (q: Counted, filter: PmFilter | undefined) =>
  filter === undefined ||
  (filter === "waiting"
    ? isWaiting(q.status)
    : filter === "overdue"
      ? q.overdue
      : changesContractWithoutOrder(q));

/** The counts of each filter, from the same list the screen shows. */
export function countPmQuestions(questions: Counted[]): Record<PmFilter, number> {
  const counts = { waiting: 0, overdue: 0, contract: 0 };
  for (const q of questions) for (const f of PM_FILTERS) if (inPmFilter(q, f)) counts[f] += 1;
  return counts;
}

/** The simple interface's groups, in the order the work goes. */
export const PM_GROUPS = ["toSend", "contract", "waiting", "done"] as const;
export type PmGroup = (typeof PM_GROUPS)[number];

/** Each question in one group only, the first that holds it. */
export function pmGroupOf(q: Counted): PmGroup {
  if (q.status === "open") return "toSend";
  if (changesContractWithoutOrder(q)) return "contract";
  if (isWaiting(q.status)) return "waiting";
  return "done";
}
