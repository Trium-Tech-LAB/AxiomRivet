// The cards of the simple interface's "To do" screen (docs/UI-SIMPLE.md): what this person can
// act on now, one card per kind of action. Every count is the length of a list the complete
// interface shows; nothing is computed that the register, the review or the checks do not show.
// The roles only choose which cards appear: the database still refuses an act a role does not
// allow, whatever the screen shows.

import type { PmFilter } from "../pm-questions/state";
import { isLate, type RegisterRow, type Step } from "../register/rank";
import type { ProjectRole } from "../workflow/workflow";
import { QUEUES, type QueueCount, type QueueKind } from "./queues";

/** A register step on our side and the roles that may act on it (register_record_event, sort_remarks). */
export const STEP_ROLES = {
  drafting: ["producer"],
  verification: ["checker"],
  approval: ["approver"],
  deposit: ["producer", "change_manager"],
  visa: ["producer", "change_manager"],
  // sort_remarks also lets a checker and an approver sort the remarks of a returned file.
  sort: ["producer", "change_manager", "checker", "approver"],
  code: ["producer", "change_manager"],
} as const satisfies Record<Exclude<Step, "done">, readonly ProjectRole[]>;
export type OpenStep = keyof typeof STEP_ROLES;
export const OPEN_STEPS = Object.keys(STEP_ROLES) as OpenStep[];

export type TodayCard =
  | { kind: "sort"; count: number }
  | { kind: "revalidate"; count: number }
  | { kind: "step"; step: OpenStep; rows: RegisterRow[]; late: number }
  /** Calculation notes at verification whose values a producer confirms and sets checks up for. */
  | { kind: "compute"; rows: RegisterRow[]; late: number }
  /** A decision outside the register: findings, proposals, additions, questions, supplies, snags. */
  | { kind: "queue"; queue: QueueKind; count: number; late: number; pmFilter?: PmFilter };

/** Whether one of the person's roles may act on a register step. */
export function mayAct(step: OpenStep, roles: readonly ProjectRole[]): boolean {
  return STEP_ROLES[step].some((role) => roles.includes(role));
}

/**
 * Whether an open entry waits on our side. The register names the holder of every draft
 * `design_office`, in-house production included; a draft is ours when no external office
 * produces the entry, as the register's own row action lets a producer record it then. Sending
 * an external office the remarks to rework stays on the register's screen.
 */
/** The register steps the simple interface decides one entry at a time, beside the document. */
export const SIMPLE_DECISION_STEPS = ["verification", "approval"] as const;

function ours(row: RegisterRow, external: Readonly<Record<string, unknown>>): boolean {
  if (row.step === "drafting") return !(row.entryId in external);
  return row.holder === "us";
}

/**
 * The cards, those holding a late entry first, then the remarks to sort, the checks to look at
 * again and the register steps in the order the work goes. A card is never empty.
 */
export function todayCards(input: {
  rows: readonly RegisterRow[];
  today: string;
  roles: readonly ProjectRole[];
  toSort: number;
  toRevalidate: number;
  /** R12: the entries an external design office produces (the register's `offices`). */
  external: Readonly<Record<string, unknown>>;
  /** `entryId/index` of the indices this person verified: they do not approve them. */
  verifiedByMe?: ReadonlySet<string>;
  /** `entryId/index` of the indices this person drafted: they do not verify them. */
  draftedByMe?: ReadonlySet<string>;
  /** `entryId/index` of the calculation notes with values still open. */
  notesOpen?: ReadonlySet<string>;
  /** The decisions outside the register this person may take (readQueues). */
  queues?: Partial<Record<QueueKind, QueueCount>>;
}): TodayCard[] {
  const key = (r: RegisterRow) => `${r.entryId}/${r.index ?? ""}`;
  const ordered = (rows: RegisterRow[]) => {
    const late = rows.filter((r) => isLate(r, input.today));
    return { rows: [...late, ...rows.filter((r) => !isLate(r, input.today))], late: late.length };
  };
  const cards: TodayCard[] = [];
  if (input.toSort > 0) cards.push({ kind: "sort", count: input.toSort });
  // A check is reviewed by the roles that decide its values and compute it: producer or checker.
  if (input.toRevalidate > 0 && input.roles.some((r) => r === "producer" || r === "checker"))
    cards.push({ kind: "revalidate", count: input.toRevalidate });
  for (const step of OPEN_STEPS) {
    if (!mayAct(step, input.roles)) continue;
    const mine = input.rows.filter(
      (r) =>
        r.step === step &&
        ours(r, input.external) &&
        // The four-eyes rule: an index this person verified waits for another approver.
        !(step === "approval" && input.verifiedByMe?.has(key(r))) &&
        // Nor does the person who drafted an index verify it.
        !(step === "verification" && input.draftedByMe?.has(key(r))),
    );
    if (mine.length === 0) continue;
    // Late first, then the register's own order (its ranking, D7).
    cards.push({ kind: "step", step, ...ordered(mine) });
  }
  // A producer the verification card does not reach (no checker role, or the index is theirs):
  // the notes whose values wait for their word or their check.
  if (input.roles.includes("producer")) {
    const checker = input.roles.includes("checker");
    const toCompute = input.rows.filter(
      (r) =>
        r.step === "verification" &&
        r.holder === "us" &&
        input.notesOpen?.has(key(r)) &&
        (!checker || input.draftedByMe?.has(key(r))),
    );
    if (toCompute.length > 0) cards.push({ kind: "compute", ...ordered(toCompute) });
  }
  for (const queue of QUEUES) {
    const q = input.queues?.[queue];
    if (q && q.count > 0) cards.push({ kind: "queue", queue, ...q });
  }
  const lateOf = (c: TodayCard) =>
    c.kind === "step" || c.kind === "compute" || c.kind === "queue" ? c.late : 0;
  // A stable sort: equal cards keep the order above.
  return cards.sort((a, b) => Number(lateOf(b) > 0) - Number(lateOf(a) > 0));
}

/** How many things the person has to do: entries, remarks and checks, each counted once. */
export function todayCount(cards: readonly TodayCard[]): number {
  return cards.reduce(
    (n, c) => n + (c.kind === "step" || c.kind === "compute" ? c.rows.length : c.count),
    0,
  );
}
