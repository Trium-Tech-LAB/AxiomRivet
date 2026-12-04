// Who holds a deliverable at each step, as the register already derives it (R10): the track of the
// current index, and the lanes of every index from its recorded acts. Nothing here is stored.
import type { Database } from "../database.types";
import type { Holder, RegisterRow, Step } from "./rank";

export const CYCLE = ["drafting", "verification", "approval", "deposit", "visa", "sort"] as const;
export type CycleStep = (typeof CYCLE)[number];
export const PARTY_OF: Record<CycleStep, Holder> = {
  drafting: "design_office",
  verification: "us",
  approval: "us",
  deposit: "us",
  visa: "project_manager",
  sort: "us",
};
export type State = "done" | "now";
type EventKind = Database["public"]["Enums"]["index_event_kind"];
export type IndexEvent = {
  index_label: string;
  kind: EventKind;
  occurred_on: string | null;
  created_at: string;
  reason: string | null;
};

// A review code to map comes after the sort: it is shown on the sort's place.
const position = (step: Step) =>
  step === "done" ? CYCLE.length : CYCLE.indexOf(step === "code" ? "sort" : step);

/** The steps of the current index: done before the step the entry is at, now at it, else ahead. */
export function track(step: Step) {
  const at = position(step);
  return CYCLE.map((s, i) => ({
    step: s,
    party: PARTY_OF[s],
    state: (i < at ? "done" : i === at ? "now" : null) as State | null,
  }));
}

export type Dot = {
  /** null: the next index, not named yet. */
  index: string | null;
  party: Holder;
  act: EventKind | Step;
  date: string | null;
  reason: string | null;
  state: State;
};

/**
 * One dot per act and index, in order, then the step the entry is at. An index deposited and
 * followed by another, or by the sort, came back with the project manager's visa.
 */
export function lanes(
  events: IndexEvent[],
  row: Pick<RegisterRow, "index" | "step" | "nextIndex">,
) {
  const dots: Dot[] = [];
  const visa = (index: string | null): Dot => ({
    index,
    party: "project_manager",
    act: "visa",
    date: null,
    reason: null,
    state: "done",
  });
  events.forEach((e, i) => {
    dots.push({
      index: e.index_label,
      party: e.kind === "drafted" ? "design_office" : "us",
      act: e.kind,
      date: e.occurred_on ?? e.created_at.slice(0, 10),
      reason: e.reason,
      state: "done",
    });
    if (e.kind === "deposited" && i < events.length - 1) dots.push(visa(e.index_label));
  });
  if (events.at(-1)?.kind === "deposited" && row.step !== "visa") dots.push(visa(row.index));
  if (row.step !== "done")
    dots.push({
      index: row.nextIndex ? null : row.index,
      party: row.step === "code" ? "us" : PARTY_OF[row.step],
      act: row.step,
      date: null,
      reason: null,
      state: "now",
    });
  return dots;
}

/** The latest act of each step of the current index, and the reason of its latest return. */
export function currentActs(events: IndexEvent[], index: string | null) {
  const mine = index === null ? [] : events.filter((e) => e.index_label === index);
  const latest = (kind: EventKind) => mine.filter((e) => e.kind === kind).at(-1);
  const last = mine.at(-1);
  return {
    date: {
      drafting: latest("drafted"),
      verification: latest("verified"),
      approval: latest("approved"),
      deposit: latest("deposited"),
    } as Partial<Record<CycleStep, IndexEvent>>,
    returned: last?.kind.endsWith("_returned") ? last : undefined,
  };
}
