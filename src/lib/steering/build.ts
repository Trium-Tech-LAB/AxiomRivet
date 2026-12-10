// R41 (step 50 of docs/PLAN-v3.md, extended by docs/ROADMAP.md): the steering view, computed when
// read. Pure functions over what the caller reads: every figure the screen shows is the length of
// a list built here, so a count can never differ from the list it opens. No score, no ratio, no
// percentage, no statement on a package or a project (invariant 1).

import type { ThreadSignal } from "../chains/view.server";
import type { ChangeOrderStatus } from "../change-orders/change-orders";
import type { FollowStatus } from "../follow-up/follow-up";
import type { LateReturn, ReviewSource } from "../late-returns/build";
import { CAUSES, filterRefusals, type RefusalFilter, type RefusalRow } from "../refusals/list";
import type { Status } from "../register/rank";
import { awaitingAnswer, overdue, type SnagCounted, toClear } from "../snags/state";
import { type Supply, supplyLists } from "../supplies/build";

/** The figures per work package, in the order of decision D6. */
export const FIGURES = [
  "documents_to_do",
  "documents_in_progress",
  "documents_validated",
  "documents_late",
  "documents_review_overdue",
  "remarks_open",
  "remarks_overdue",
  "remarks_due_soon",
  "remarks_raised_again",
  "out_of_scope_without_change_order",
  "answers_changing_contract_without_change_order",
  "change_orders_unrecorded",
  "change_orders_draft",
  "change_orders_submitted",
  "change_orders_accepted",
  "change_orders_refused",
  "change_orders_withdrawn",
  "checks_to_revalidate",
  "interfaces_open",
  "interfaces_overdue",
  "pm_questions_waiting",
  "pm_questions_overdue",
  "supplies_order_late",
  "supplies_to_order_soon",
  "snags_to_clear",
  "snags_awaiting_answer",
  "snags_overdue",
] as const;
export type Figure = (typeof FIGURES)[number];

/** The sections the figures are grouped under on the screen, in the same order. */
export const FIGURE_GROUPS = [
  { group: "documents", figures: FIGURES.slice(0, 5) },
  { group: "remarks", figures: FIGURES.slice(5, 11) },
  { group: "changeOrders", figures: FIGURES.slice(11, 17) },
  { group: "checks", figures: FIGURES.slice(17, 18) },
  { group: "interfaces", figures: FIGURES.slice(18, 20) },
  { group: "pmQuestions", figures: FIGURES.slice(20, 22) },
  { group: "supplies", figures: FIGURES.slice(22, 24) },
  { group: "snags", figures: FIGURES.slice(24, 27) },
] as const satisfies readonly { group: string; figures: readonly Figure[] }[];

/** The section a figure is under. */
export const groupOf = (figure: Figure) =>
  FIGURE_GROUPS.find((g) => (g.figures as readonly Figure[]).includes(figure))?.group ??
  "documents";

export const ALERTS = [
  "late_document",
  "review_overdue",
  "overdue_remark",
  "overdue_interface",
  "raised_again_after_closed",
  "change_order_amends_validated",
  "retroactive_change_order",
  "due_date_proposed",
  "out_of_scope_without_change_order",
  "supply_order_late",
] as const;
export type AlertKind = (typeof ALERTS)[number];

/** What a line opens: the screen of its item. */
export type ItemKind =
  | "document"
  | "remark"
  | "change_order"
  | "check"
  | "interface"
  | "pm_question"
  | "equipment"
  | "snag";

/**
 * One line of a list. `workPackageIds` are the packages it is counted under; empty means it
 * belongs to no package (common), shown in its own column.
 */
export type Item = {
  kind: ItemKind;
  id: string;
  label: string;
  detail: string | null;
  /** A date that places the line (planned, due, flagged), yyyy-mm-dd. */
  on: string | null;
  workPackageIds: string[];
  /** R95: an index whose review return is overdue, the figures its line shows. */
  review?: ReviewLine;
};
export type Alert = Item & { alert: AlertKind };

/** The days of a late review return: the tool counts days, it states no liability. */
export type ReviewLine = {
  index: string | null;
  depositedOn: string | null;
  reviewDays: number;
  source: ReviewSource;
  indicative: boolean;
  daysOver: number;
};

/** A column of the table: a work package, or `null` for the lines of no package. */
export type Column = string | null;
export const NO_PACKAGE = "none";

/** The lines of `list` counted under `column`: the only way the screen counts a cell. */
export const itemsIn = <T extends Item>(list: T[], column: Column): T[] =>
  list.filter((i) =>
    column === null ? i.workPackageIds.length === 0 : i.workPackageIds.includes(column),
  );

// --- Inputs, as the reader gathers them with the caller's session -------------------------------

export type DocumentIn = {
  entryId: string;
  code: string;
  title: string;
  workPackageId: string | null;
  status: Status;
  plannedOn: string | null;
};
export type RemarkIn = {
  id: string;
  text: string;
  workPackageId: string | null;
  status: FollowStatus;
  dueOn: string | null;
  thread: ThreadSignal | null;
  proposedOn: string | null;
};
export type OutOfScopeIn = {
  commentId: string;
  text: string;
  workPackageId: string | null;
  /** The day (in Paris) a person flagged it, the start of its latest unbroken flag. */
  flaggedOn: string;
  linked: boolean;
};
export type ChangeOrderIn = {
  id: string;
  number: string;
  workPackageIds: string[];
  status: ChangeOrderStatus | null;
  /** Decisions recorded on a baseline now known to have been different (R35). */
  retroactive: number;
  /** Validated requirements this change order amends, with their checks still to revalidate. */
  amended: { requirementId: string; text: string; checksToRevalidate: number }[];
};
export type CheckIn = {
  id: string;
  label: string;
  workPackageId: string | null;
  toRevalidate: boolean;
  reason: string | null;
};
export type InterfaceIn = {
  id: string;
  subject: string;
  sides: string[];
  /** A validated item whose latest status is not `done`. */
  open: boolean;
  due: string | null;
};

/** R94: a question to the project manager the reader reads. */
export type PmQuestionIn = {
  id: string;
  number: number;
  body: string;
  workPackageIds: string[];
  /** Open or sent: waiting for the project manager's answer. */
  waiting: boolean;
  dueOn: string | null;
  /** The latest answer marked as changing the contract, with no change order linked now. */
  changesContractWithoutOrder: boolean;
};

export type SteeringInput = {
  today: string;
  dueSoonDays: number;
  outOfScopeDays: number;
  documents: DocumentIn[];
  remarks: RemarkIn[];
  outOfScope: OutOfScopeIn[];
  changeOrders: ChangeOrderIn[];
  checks: CheckIn[];
  interfaces: InterfaceIn[];
  pmQuestions: PmQuestionIn[];
  /** R95: the indices whose review return by the project manager is overdue. */
  lateReturns: LateReturn[];
  /** R98: the supplies in force of the equipment the reader reads. */
  supplies: Supply[];
  /** R104: the snags of the handover the reader reads. */
  snags: SnagIn[];
};

/** R104: a snag with what is in force; one absent from the latest list is not counted. */
export type SnagIn = SnagCounted & {
  id: string;
  reference: string;
  description: string;
  workPackageId: string | null;
};

/** `day` (yyyy-mm-dd) moved by `days`, in UTC calendar arithmetic. */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const one = (id: string | null) => (id ? [id] : []);
const waitsOnUs = (s: FollowStatus) => s === "open" || s === "reopened";

const documentItem = (d: DocumentIn): Item => ({
  kind: "document",
  id: d.entryId,
  label: `${d.code} ${d.title}`,
  detail: null,
  on: d.plannedOn,
  workPackageIds: one(d.workPackageId),
});
const remarkItem = (r: RemarkIn, on: string | null = r.dueOn): Item => ({
  kind: "remark",
  id: r.id,
  label: r.text.slice(0, 200),
  detail: null,
  on,
  workPackageIds: one(r.workPackageId),
});
const changeOrderItem = (o: ChangeOrderIn): Item => ({
  kind: "change_order",
  id: o.id,
  label: o.number,
  detail: null,
  on: null,
  workPackageIds: o.workPackageIds,
});
const interfaceItem = (i: InterfaceIn): Item => ({
  kind: "interface",
  id: i.id,
  label: i.subject.slice(0, 200),
  detail: null,
  on: i.due,
  workPackageIds: i.sides,
});

const pmQuestionItem = (q: PmQuestionIn): Item => ({
  kind: "pm_question",
  id: q.id,
  // The question's own words: its reference (Q-n) is a catalog format, shown on its own screen.
  label: q.body.slice(0, 200),
  detail: null,
  on: q.dueOn,
  workPackageIds: q.workPackageIds,
});

/** R98: a piece of equipment, placed by its latest day to order. */
const supplyItem = (s: Supply): Item => ({
  kind: "equipment",
  id: s.equipmentId,
  label: s.designation ? `${s.tag} ${s.designation}`.slice(0, 200) : s.tag,
  detail: null,
  on: s.latestOrderOn,
  workPackageIds: [s.workPackageId],
});

const snagItem = (s: SnagIn): Item => ({
  kind: "snag",
  id: s.id,
  label: `${s.reference} ${s.description}`.slice(0, 200),
  detail: null,
  on: s.dueOn,
  workPackageIds: one(s.workPackageId),
});

const lateReturnItem = (r: LateReturn): Item => ({
  kind: "document",
  id: r.entryId,
  label: `${r.code} ${r.title}`,
  detail: null,
  on: r.dueOn,
  workPackageIds: one(r.workPackageId),
  review: {
    index: r.index,
    depositedOn: r.depositedOn,
    reviewDays: r.reviewDays,
    source: r.source,
    indicative: r.indicative,
    daysOver: r.daysOver,
  },
});

const isLateDocument = (d: DocumentIn, today: string) =>
  d.plannedOn !== null && d.plannedOn < today && d.status !== "validated";
const isOverdueRemark = (r: RemarkIn, today: string) =>
  r.dueOn !== null && waitsOnUs(r.status) && r.dueOn < today;
const isOverdueInterface = (i: InterfaceIn, today: string) =>
  i.open && i.due !== null && i.due < today;

/** Every list of the table, keyed by figure. The project total of a figure is its whole list. */
export function steeringLists(input: SteeringInput): Record<Figure, Item[]> {
  const { today } = input;
  const soon = addDays(today, input.dueSoonDays);
  const docs = (status: Status) =>
    input.documents.filter((d) => d.status === status).map(documentItem);
  const orders = (status: ChangeOrderStatus | null) =>
    input.changeOrders.filter((o) => o.status === status).map(changeOrderItem);
  const supplies = supplyLists(input.supplies, today, input.dueSoonDays);
  return {
    documents_to_do: docs("to_do"),
    documents_in_progress: docs("in_progress"),
    documents_validated: docs("validated"),
    documents_late: input.documents.filter((d) => isLateDocument(d, today)).map(documentItem),
    documents_review_overdue: input.lateReturns.map(lateReturnItem),
    remarks_open: input.remarks.filter((r) => waitsOnUs(r.status)).map((r) => remarkItem(r)),
    remarks_overdue: input.remarks
      .filter((r) => isOverdueRemark(r, today))
      .map((r) => remarkItem(r)),
    remarks_due_soon: input.remarks
      .filter((r) => waitsOnUs(r.status) && r.dueOn !== null && r.dueOn >= today && r.dueOn <= soon)
      .map((r) => remarkItem(r)),
    remarks_raised_again: input.remarks
      .filter((r) => r.thread === "raised_again")
      .map((r) => remarkItem(r)),
    out_of_scope_without_change_order: input.outOfScope
      .filter((o) => !o.linked)
      .map((o) => ({
        kind: "remark" as const,
        id: o.commentId,
        label: o.text.slice(0, 200),
        detail: null,
        on: o.flaggedOn,
        workPackageIds: one(o.workPackageId),
      })),
    answers_changing_contract_without_change_order: input.pmQuestions
      .filter((q) => q.changesContractWithoutOrder)
      .map(pmQuestionItem),
    change_orders_unrecorded: orders(null),
    change_orders_draft: orders("draft"),
    change_orders_submitted: orders("submitted"),
    change_orders_accepted: orders("accepted"),
    change_orders_refused: orders("refused"),
    change_orders_withdrawn: orders("withdrawn"),
    checks_to_revalidate: input.checks
      .filter((c) => c.toRevalidate)
      .map((c) => ({
        kind: "check" as const,
        id: c.id,
        label: c.label,
        detail: c.reason,
        on: null,
        workPackageIds: one(c.workPackageId),
      })),
    interfaces_open: input.interfaces.filter((i) => i.open).map(interfaceItem),
    interfaces_overdue: input.interfaces
      .filter((i) => isOverdueInterface(i, today))
      .map(interfaceItem),
    pm_questions_waiting: input.pmQuestions.filter((q) => q.waiting).map(pmQuestionItem),
    pm_questions_overdue: input.pmQuestions
      .filter((q) => q.waiting && q.dueOn !== null && q.dueOn < today)
      .map(pmQuestionItem),
    supplies_order_late: supplies.order_late.map(supplyItem),
    supplies_to_order_soon: supplies.to_order_soon.map(supplyItem),
    snags_to_clear: input.snags.filter(toClear).map(snagItem),
    snags_awaiting_answer: input.snags.filter(awaitingAnswer).map(snagItem),
    snags_overdue: input.snags.filter((s) => overdue(s, today)).map(snagItem),
  };
}

/**
 * The alerts, computed when read: each one exists while its cause does and opens its item.
 * - late document: planned date passed, not validated;
 * - review return overdue (R95): deposited longer ago than the project's review duration;
 * - overdue remark or interface item: due date passed while it waits on us (or stays open);
 * - remark raised again after `closed`: recorded closed, the next return raises it again;
 * - accepted change order amending a validated requirement whose checks are still to revalidate;
 * - retroactive change order: decisions were recorded on a baseline now known to differ;
 * - recalibrated date proposed for a communicated due date (R40), until a person accepts it or
 *   the remark stops waiting on us;
 * - out-of-scope flag older than N days with no change order linked;
 * - supply whose latest day to order has passed with no order day (R98).
 */
export function steeringAlerts(input: SteeringInput): Alert[] {
  const { today } = input;
  const limit = addDays(today, -input.outOfScopeDays);
  const alerts: Alert[] = [];
  for (const d of input.documents)
    if (isLateDocument(d, today)) alerts.push({ ...documentItem(d), alert: "late_document" });
  for (const r of input.lateReturns) alerts.push({ ...lateReturnItem(r), alert: "review_overdue" });
  for (const r of input.remarks) {
    if (isOverdueRemark(r, today)) alerts.push({ ...remarkItem(r), alert: "overdue_remark" });
    if (r.status === "closed" && r.thread === "raised_again")
      alerts.push({ ...remarkItem(r), alert: "raised_again_after_closed" });
    if (r.proposedOn !== null)
      alerts.push({ ...remarkItem(r, r.proposedOn), alert: "due_date_proposed" });
  }
  for (const i of input.interfaces)
    if (isOverdueInterface(i, today))
      alerts.push({ ...interfaceItem(i), alert: "overdue_interface" });
  for (const o of input.changeOrders) {
    const pending = o.amended.filter((a) => a.checksToRevalidate > 0);
    if (o.status === "accepted" && pending.length > 0)
      alerts.push({
        ...changeOrderItem(o),
        detail: pending.map((a) => a.text.slice(0, 120)).join(" · "),
        alert: "change_order_amends_validated",
      });
    if (o.retroactive > 0)
      alerts.push({ ...changeOrderItem(o), alert: "retroactive_change_order" });
  }
  for (const o of input.outOfScope)
    if (!o.linked && o.flaggedOn < limit)
      alerts.push({
        kind: "remark",
        id: o.commentId,
        label: o.text.slice(0, 200),
        detail: null,
        on: o.flaggedOn,
        workPackageIds: one(o.workPackageId),
        alert: "out_of_scope_without_change_order",
      });
  for (const s of supplyLists(input.supplies, today, input.dueSoonDays).order_late)
    alerts.push({ ...supplyItem(s), alert: "supply_order_late" });
  return alerts;
}

// --- Check coverage of the calculation notes, per party and per work package (R41) -----------------

export const COVERAGE = [
  "notes_received",
  "items_inventoried",
  "items_engine_checked",
  "items_human_reviewed",
  "items_pending",
] as const;
export type CoverageFigure = (typeof COVERAGE)[number];

/** States of an item that leave it pending (PENDING_STATES of the notes screen). */
const PENDING = new Set([
  "proposed",
  "validated",
  "not_checked",
  "awaiting_run",
  "to_revalidate",
  "not_computed",
]);

export type NoteIn = {
  documentId: string;
  entryId: string;
  label: string;
  /** The design office that produced it, or null for our own. */
  partyId: string | null;
  party: string | null;
  workPackageId: string | null;
  items: { id: string; label: string; state: string }[];
};

export type CoverageLine = {
  kind: "note" | "note_item";
  id: string;
  /** The note it belongs to (the screen opens the notes screen at it). */
  documentId: string;
  label: string;
};
export type CoverageRow = {
  partyId: string | null;
  party: string | null;
  workPackageId: string | null;
  lists: Record<CoverageFigure, CoverageLine[]>;
};

/** The key of a coverage row: party and work package ids, never a name. */
export const coverageKey = (r: { partyId: string | null; workPackageId: string | null }) =>
  `${r.partyId ?? "ours"}|${r.workPackageId ?? "none"}`;

/** One row per (party, work package) holding notes; each figure is the length of its list. */
export function coverageRows(notes: NoteIn[]): CoverageRow[] {
  const rows = new Map<string, CoverageRow>();
  for (const note of notes) {
    const key = coverageKey(note);
    let row = rows.get(key);
    if (!row) {
      row = {
        partyId: note.partyId,
        party: note.party,
        workPackageId: note.workPackageId,
        lists: {
          notes_received: [],
          items_inventoried: [],
          items_engine_checked: [],
          items_human_reviewed: [],
          items_pending: [],
        },
      };
      rows.set(key, row);
    }
    row.lists.notes_received.push({
      kind: "note",
      id: note.documentId,
      documentId: note.documentId,
      label: note.label,
    });
    for (const item of note.items) {
      const line: CoverageLine = {
        kind: "note_item",
        id: item.id,
        documentId: note.documentId,
        label: `${note.label} · ${item.label}`,
      };
      if (item.state !== "rejected") row.lists.items_inventoried.push(line);
      if (item.state === "checked") row.lists.items_engine_checked.push(line);
      if (item.state === "reviewed") row.lists.items_human_reviewed.push(line);
      if (PENDING.has(item.state)) row.lists.items_pending.push(line);
    }
  }
  return [...rows.values()];
}

// --- Refusals (R12b), counted per cause, party, document type and month --------------------------

export type RefusalCount = { filter: RefusalFilter; count: number };
export type RefusalCounts = Record<
  RefusalRow["kind"],
  { cause: RefusalCount[]; party: RefusalCount[]; type: RefusalCount[]; month: RefusalCount[] }
>;

/** The last day of a month given as yyyy-mm. */
const monthEnd = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/**
 * Each figure is the number of rows `filterRefusals` keeps for the filter the figure opens on the
 * refusals screen, so the figure and the list it opens are one computation.
 */
export function refusalCounts(rows: RefusalRow[]): RefusalCounts {
  const counted = (filters: RefusalFilter[]) =>
    filters
      .map((filter) => ({ filter, count: filterRefusals(rows, filter).length }))
      .filter((c) => c.count > 0);
  const per = (kind: RefusalRow["kind"]) => {
    const mine = rows.filter((r) => r.kind === kind);
    const months = [...new Set(mine.map((r) => r.at.slice(0, 7)))].sort().reverse();
    return {
      cause: counted(CAUSES[kind].map((cause) => ({ kind, cause }))),
      party: counted(
        [...new Set(mine.flatMap((r) => (r.partyId ? [r.partyId] : [])))].map((party) => ({
          kind,
          party,
        })),
      ),
      type: counted(
        [...new Set(mine.flatMap((r) => (r.entryKind ? [r.entryKind] : [])))].map((type) => ({
          kind,
          type,
        })),
      ),
      month: counted(months.map((m) => ({ kind, from: `${m}-01`, to: monthEnd(m) }))),
    };
  };
  return { index_returned: per("index_returned"), remark_not_accepted: per("remark_not_accepted") };
}

// --- Declared hours (R12), beside the number of indices and of remarks --------------------------

export type HoursIndexIn = {
  entryId: string;
  index: string;
  /** Deposit time, ISO: orders the indices of an entry. */
  at: string;
  hours: number | null;
  remarks: number;
};
export type HoursEntryIn = { entryId: string; code: string; title: string; kind: string };

export type HoursEntry = HoursEntryIn & {
  indices: { index: string; hours: number | null; remarks: number }[];
};
export type HoursRank = {
  /** 1 for the first index deposited, 2 for the second... */
  rank: number;
  indices: number;
  declaring: number;
  /** Hours declared on those indices, added up; null when none declared. Never an amount. */
  hours: number | null;
  remarks: number;
};

/**
 * Per entry, its indices in deposit order with the hours declared and the remarks received; per
 * document type, the same added up by rank of index. Labelled "declared" on the screen.
 */
export function hoursTrend(entries: HoursEntryIn[], indices: HoursIndexIn[]) {
  // An index returned and deposited again has several deposits: one index, its hours added up,
  // its remarks counted once, placed by its first deposit.
  const grouped = new Map<string, HoursIndexIn>();
  for (const i of [...indices].sort(
    (a, b) => a.at.localeCompare(b.at) || a.index.localeCompare(b.index),
  )) {
    const key = `${i.entryId}\u0000${i.index}`;
    const seen = grouped.get(key);
    if (!seen) grouped.set(key, { ...i });
    else if (i.hours !== null) seen.hours = Math.round(((seen.hours ?? 0) + i.hours) * 10) / 10;
  }
  const byEntry = new Map<string, HoursIndexIn[]>();
  for (const i of grouped.values()) byEntry.set(i.entryId, [...(byEntry.get(i.entryId) ?? []), i]);
  const perEntry: HoursEntry[] = entries
    .filter((e) => byEntry.has(e.entryId))
    .map((e) => ({
      ...e,
      indices: (byEntry.get(e.entryId) ?? []).map(({ index, hours, remarks }) => ({
        index,
        hours,
        remarks,
      })),
    }));
  const perKind = new Map<string, HoursRank[]>();
  for (const e of perEntry) {
    const ranks = perKind.get(e.kind) ?? [];
    e.indices.forEach((i, n) => {
      let r = ranks[n];
      if (!r) {
        r = { rank: n + 1, indices: 0, declaring: 0, hours: null, remarks: 0 };
        ranks[n] = r;
      }
      r.indices += 1;
      r.remarks += i.remarks;
      if (i.hours !== null) {
        r.declaring += 1;
        r.hours = Math.round(((r.hours ?? 0) + i.hours) * 10) / 10;
      }
    });
    perKind.set(e.kind, ranks);
  }
  return {
    entries: perEntry,
    kinds: [...perKind.entries()].map(([kind, ranks]) => ({ kind, ranks })),
  };
}
