import { describe, expect, it } from "vitest";
import { en } from "@/i18n/en";
import { fr } from "@/i18n/fr";
import { filterRefusals, type RefusalRow } from "@/lib/refusals/list";
import {
  ALERTS,
  type AlertKind,
  addDays,
  COVERAGE,
  coverageRows,
  FIGURES,
  hoursTrend,
  itemsIn,
  type NoteIn,
  refusalCounts,
  type SnagIn,
  type SteeringInput,
  steeringAlerts,
  steeringLists,
} from "@/lib/steering/build";
import { type SupplyIn, supplyOf } from "@/lib/supplies/build";

// R41 (step 50 of docs/PLAN-v3.md): every figure is the length of the list it opens, per work
// package and in total; each alert appears and disappears with its cause. Fabricated inputs.

const TODAY = "2026-06-15";

const pm = (
  id: string,
  workPackageIds: string[],
  over: Partial<SteeringInput["pmQuestions"][number]> = {},
): SteeringInput["pmQuestions"][number] => ({
  id,
  number: Number(id.slice(1)),
  body: `Question ${id}`,
  workPackageIds,
  waiting: true,
  dueOn: null,
  changesContractWithoutOrder: false,
  ...over,
});

/** R98: a supply, its two days derived as the server derives them. */
const supply = (equipmentId: string, workPackageId: string, over: Partial<SupplyIn> = {}) =>
  supplyOf(
    {
      equipmentId,
      tag: `CTA-${equipmentId}`,
      designation: "Air handling unit",
      workPackageId,
      neededOn: "2026-07-01",
      leadWeeks: 4,
      orderedOn: null,
      datasheet: null,
      datasheetHidden: false,
      durations: {},
      ...over,
    },
    false,
  );

const snag = (
  id: string,
  workPackageId: string | null,
  state: SnagIn["state"],
  dueOn: string | null,
): SnagIn => ({
  id,
  reference: id.toUpperCase(),
  description: "Snag",
  workPackageId,
  state,
  dueOn,
  inLatestList: true,
});

function input(over: Partial<SteeringInput> = {}): SteeringInput {
  return {
    today: TODAY,
    dueSoonDays: 7,
    outOfScopeDays: 14,
    documents: [
      {
        entryId: "d1",
        code: "N-1",
        title: "Note A",
        workPackageId: "A",
        status: "to_do",
        plannedOn: "2026-06-01",
      },
      {
        entryId: "d2",
        code: "N-2",
        title: "Note B",
        workPackageId: "B",
        status: "in_progress",
        plannedOn: "2026-07-01",
      },
      {
        entryId: "d3",
        code: "N-3",
        title: "Plan A",
        workPackageId: "A",
        status: "validated",
        plannedOn: "2026-06-01",
      },
      {
        entryId: "d4",
        code: "N-4",
        title: "Common",
        workPackageId: null,
        status: "to_do",
        plannedOn: null,
      },
    ],
    remarks: [
      {
        id: "r1",
        text: "Overdue",
        workPackageId: "A",
        status: "open",
        dueOn: "2026-06-10",
        thread: null,
        proposedOn: null,
      },
      {
        id: "r2",
        text: "Soon",
        workPackageId: "B",
        status: "reopened",
        dueOn: "2026-06-20",
        thread: null,
        proposedOn: null,
      },
      {
        id: "r3",
        text: "Answered",
        workPackageId: "A",
        status: "answered",
        dueOn: "2026-06-01",
        thread: null,
        proposedOn: null,
      },
      {
        id: "r4",
        text: "Closed raised",
        workPackageId: "B",
        status: "closed",
        dueOn: null,
        thread: "raised_again",
        proposedOn: null,
      },
      {
        id: "r5",
        text: "Proposal",
        workPackageId: null,
        status: "open",
        dueOn: "2026-06-30",
        thread: null,
        proposedOn: "2026-06-25",
      },
    ],
    outOfScope: [
      {
        commentId: "r1",
        text: "Overdue",
        workPackageId: "A",
        flaggedOn: "2026-05-01",
        linked: false,
      },
      {
        commentId: "r2",
        text: "Soon",
        workPackageId: "B",
        flaggedOn: "2026-06-10",
        linked: false,
      },
      {
        commentId: "r3",
        text: "Answered",
        workPackageId: "A",
        flaggedOn: "2026-04-01",
        linked: true,
      },
    ],
    changeOrders: [
      {
        id: "c1",
        number: "FM-1",
        workPackageIds: ["A", "B"],
        status: "accepted",
        retroactive: 2,
        amended: [{ requirementId: "q1", text: "Flow", checksToRevalidate: 1 }],
      },
      { id: "c2", number: "FM-2", workPackageIds: [], status: null, retroactive: 0, amended: [] },
      {
        id: "c3",
        number: "FM-3",
        workPackageIds: ["B"],
        status: "refused",
        retroactive: 0,
        amended: [],
      },
    ],
    checks: [
      { id: "k1", label: "Duct 1", workPackageId: "A", toRevalidate: true, reason: "change order" },
      { id: "k2", label: "Duct 2", workPackageId: "B", toRevalidate: false, reason: null },
    ],
    interfaces: [
      { id: "i1", subject: "Power to AHU", sides: ["A", "B"], open: true, due: "2026-06-01" },
      { id: "i2", subject: "Openings", sides: ["A", "C"], open: false, due: "2026-06-01" },
      { id: "i3", subject: "Signals", sides: ["B", "C"], open: true, due: null },
    ],
    pmQuestions: [
      // Waiting and overdue, on two packages.
      pm("q1", ["A", "B"], { dueOn: "2026-06-10" }),
      // Waiting, due today: not overdue.
      pm("q2", ["B"], { dueOn: TODAY }),
      // Answered, changes the contract, no change order.
      pm("q3", ["A"], { waiting: false, changesContractWithoutOrder: true }),
      // Answered, nothing pending.
      pm("q4", ["C"], { waiting: false, dueOn: "2026-06-01" }),
    ],
    // R95: one index whose review return is five days over (computed in late-returns/build).
    lateReturns: [
      {
        entryId: "d2",
        code: "N-2",
        title: "Note B",
        kind: "drawing",
        workPackageId: "B",
        index: "B",
        depositedOn: "2026-05-26",
        reviewDays: 15,
        reviewLevel: "contract",
        missing: [],
        source: "contract",
        indicative: false,
        dueOn: "2026-06-10",
        daysOver: 5,
      },
    ],
    supplies: [
      // Latest day to order 2026-06-03, passed, no order: late.
      supply("e1", "A"),
      // The same, ordered: in neither list.
      supply("e2", "A", { orderedOn: "2026-06-01" }),
      // Latest day to order today (2026-08-10 minus 8 weeks), no datasheet: to order soon.
      supply("e3", "B", { neededOn: "2026-08-10", leadWeeks: 8 }),
      // The same with an approved datasheet: in neither list.
      supply("e4", "B", {
        neededOn: "2026-08-10",
        leadWeeks: 8,
        datasheet: { entryId: "d3", code: "FT-1", title: "Sheet", approved: true },
      }),
      // Latest day to order 2026-06-23, past the 7-day window: in neither list.
      supply("e5", "B", { neededOn: "2026-08-18", leadWeeks: 8 }),
    ],
    // R104: a snag to clear and overdue on A, one cleared on B, one accepted, one of no package,
    // one absent from the latest list (in no figure).
    snags: [
      snag("s1", "A", "open", "2026-06-01"),
      snag("s2", "B", "cleared", "2026-06-01"),
      snag("s3", "A", "accepted", "2026-06-01"),
      snag("s4", null, "refused", null),
      { ...snag("s5", "A", "open", "2026-06-01"), inLatestList: false },
    ],
    ...over,
  };
}

const kinds = (i: SteeringInput) =>
  steeringAlerts(i)
    .map((a) => `${a.alert}:${a.id}`)
    .sort();
const has = (i: SteeringInput, alert: AlertKind, id: string) =>
  steeringAlerts(i).some((a) => a.alert === alert && a.id === id);

describe("R41 steering figures", () => {
  it("counts in each cell exactly the lines of the list it opens, per package and in total", () => {
    const lists = steeringLists(input());
    for (const f of FIGURES) {
      const list = lists[f];
      // Every line is in some column, and a column's lines are those naming it.
      for (const item of list)
        expect(
          item.workPackageIds.length === 0
            ? itemsIn(list, null)
            : item.workPackageIds.flatMap((w) => itemsIn(list, w)),
        ).toContainEqual(item);
      // The total is the whole list, each line once.
      expect(new Set(list.map((i) => `${i.kind}:${i.id}`)).size).toBe(list.length);
    }
    const ids = (f: (typeof FIGURES)[number], col: string | null) =>
      itemsIn(lists[f], col).map((i) => i.id);
    expect(ids("documents_to_do", "A")).toEqual(["d1"]);
    expect(ids("documents_to_do", null)).toEqual(["d4"]);
    expect(lists.documents_to_do.map((i) => i.id)).toEqual(["d1", "d4"]);
    expect(ids("documents_late", "A")).toEqual(["d1"]); // d3 validated: not late
    expect(lists.remarks_open.map((i) => i.id)).toEqual(["r1", "r2", "r5"]);
    expect(lists.remarks_overdue.map((i) => i.id)).toEqual(["r1"]); // r3 answered waits on them
    expect(lists.remarks_due_soon.map((i) => i.id)).toEqual(["r2"]); // r5 is 15 days away
    expect(lists.remarks_raised_again.map((i) => i.id)).toEqual(["r4"]);
    expect(lists.out_of_scope_without_change_order.map((i) => i.id)).toEqual(["r1", "r2"]);
    expect(lists.change_orders_unrecorded.map((i) => i.id)).toEqual(["c2"]);
    expect(ids("change_orders_accepted", "A")).toEqual(["c1"]);
    expect(ids("change_orders_accepted", "B")).toEqual(["c1"]);
    expect(lists.checks_to_revalidate.map((i) => i.id)).toEqual(["k1"]);
    expect(lists.interfaces_open.map((i) => i.id)).toEqual(["i1", "i3"]);
    expect(lists.interfaces_overdue.map((i) => i.id)).toEqual(["i1"]);
    // An item of two packages is counted under each, once in the total.
    expect(ids("interfaces_open", "B")).toEqual(["i1", "i3"]);
    expect(ids("interfaces_open", "C")).toEqual(["i3"]);
  });

  it("R94: lists the questions to the project manager waiting, overdue, and changing the contract", () => {
    const lists = steeringLists(input());
    expect(lists.pm_questions_waiting.map((i) => i.id)).toEqual(["q1", "q2"]);
    // Due today is not overdue; an answered question is never overdue.
    expect(lists.pm_questions_overdue.map((i) => i.id)).toEqual(["q1"]);
    expect(itemsIn(lists.pm_questions_overdue, "B").map((i) => i.id)).toEqual(["q1"]);
    expect(lists.answers_changing_contract_without_change_order.map((i) => i.id)).toEqual(["q3"]);
    // Linking a change order takes it out of the list.
    const linked = steeringLists(input({ pmQuestions: [pm("q3", ["A"], { waiting: false })] }));
    expect(linked.answers_changing_contract_without_change_order).toEqual([]);
  });

  it("R95: lists each overdue review return with its days, as the figure and the alert", () => {
    const lists = steeringLists(input());
    expect(lists.documents_review_overdue.map((i) => i.id)).toEqual(["d2"]);
    expect(itemsIn(lists.documents_review_overdue, "B").map((i) => i.id)).toEqual(["d2"]);
    expect(lists.documents_review_overdue[0]?.review).toEqual({
      index: "B",
      depositedOn: "2026-05-26",
      reviewDays: 15,
      source: "contract",
      indicative: false,
      daysOver: 5,
    });
    const alerts = steeringAlerts(input()).filter((a) => a.alert === "review_overdue");
    expect(alerts.map((a) => a.id)).toEqual(lists.documents_review_overdue.map((i) => i.id));
    // A recorded return takes it out of the input: both go.
    expect(steeringLists(input({ lateReturns: [] })).documents_review_overdue).toEqual([]);
    expect(has(input({ lateReturns: [] }), "review_overdue", "d2")).toBe(false);
  });

  it("R98: lists the supplies to order late and soon, as the figures and the alert", () => {
    const lists = steeringLists(input());
    expect(lists.supplies_order_late.map((i) => i.id)).toEqual(["e1"]);
    expect(lists.supplies_to_order_soon.map((i) => i.id)).toEqual(["e3"]);
    expect(itemsIn(lists.supplies_to_order_soon, "B").map((i) => i.on)).toEqual(["2026-06-15"]);
    expect(lists.supplies_order_late[0]?.kind).toBe("equipment");
    const alerts = steeringAlerts(input()).filter((a) => a.alert === "supply_order_late");
    expect(alerts.map((a) => a.id)).toEqual(lists.supplies_order_late.map((i) => i.id));
    // The window the project sets widens the soon list; an order day empties the late one.
    expect(
      steeringLists(input({ dueSoonDays: 8 })).supplies_to_order_soon.map((i) => i.id),
    ).toEqual(["e3", "e5"]);
    const ordered = input({ supplies: [supply("e1", "A", { orderedOn: "2026-06-14" })] });
    expect(steeringLists(ordered).supplies_order_late).toEqual([]);
    expect(has(ordered, "supply_order_late", "e1")).toBe(false);
  });

  it("follows the due-soon window the project sets", () => {
    expect(steeringLists(input({ dueSoonDays: 15 })).remarks_due_soon.map((i) => i.id)).toEqual([
      "r2",
      "r5",
    ]);
  });
});

describe("R41 alerts appear and disappear with their cause", () => {
  it("lists every alert of the fixture once", () => {
    expect(kinds(input())).toEqual(
      [
        "late_document:d1",
        "review_overdue:d2",
        "overdue_remark:r1",
        "raised_again_after_closed:r4",
        "due_date_proposed:r5",
        "overdue_interface:i1",
        "change_order_amends_validated:c1",
        "retroactive_change_order:c1",
        "out_of_scope_without_change_order:r1",
        "supply_order_late:e1",
      ].sort(),
    );
    expect(new Set(steeringAlerts(input()).map((a) => a.alert))).toEqual(new Set(ALERTS));
  });

  it("drops each alert when its cause goes", () => {
    const base = input();
    const with_ = (over: Partial<SteeringInput>) => ({ ...base, ...over });
    expect(
      has(
        with_({
          documents: base.documents.map((d) =>
            d.entryId === "d1" ? { ...d, status: "validated" as const } : d,
          ),
        }),
        "late_document",
        "d1",
      ),
    ).toBe(false);
    expect(
      has(
        with_({
          remarks: base.remarks.map((r) =>
            r.id === "r1" ? { ...r, status: "answered" as const } : r,
          ),
        }),
        "overdue_remark",
        "r1",
      ),
    ).toBe(false);
    expect(
      has(
        with_({
          remarks: base.remarks.map((r) =>
            r.id === "r4" ? { ...r, status: "reopened" as const } : r,
          ),
        }),
        "raised_again_after_closed",
        "r4",
      ),
    ).toBe(false);
    expect(
      has(
        with_({
          remarks: base.remarks.map((r) => (r.id === "r5" ? { ...r, proposedOn: null } : r)),
        }),
        "due_date_proposed",
        "r5",
      ),
    ).toBe(false);
    expect(
      has(
        with_({
          interfaces: base.interfaces.map((i) => (i.id === "i1" ? { ...i, open: false } : i)),
        }),
        "overdue_interface",
        "i1",
      ),
    ).toBe(false);
    const c1 = base.changeOrders[0];
    if (!c1) throw new Error("fixture");
    const orders = (o: Partial<typeof c1>) =>
      base.changeOrders.map((c) => (c.id === "c1" ? { ...c, ...o } : c));
    expect(
      has(
        with_({
          changeOrders: orders({
            amended: [{ requirementId: "q1", text: "Flow", checksToRevalidate: 0 }],
          }),
        }),
        "change_order_amends_validated",
        "c1",
      ),
    ).toBe(false);
    expect(
      has(
        with_({ changeOrders: orders({ status: "withdrawn" }) }),
        "change_order_amends_validated",
        "c1",
      ),
    ).toBe(false);
    expect(
      has(with_({ changeOrders: orders({ retroactive: 0 }) }), "retroactive_change_order", "c1"),
    ).toBe(false);
    expect(
      has(
        with_({ outOfScope: base.outOfScope.map((o) => ({ ...o, linked: true })) }),
        "out_of_scope_without_change_order",
        "r1",
      ),
    ).toBe(false);
    // The flag of r2 is 5 days old: it alerts once the window is shorter.
    expect(has(base, "out_of_scope_without_change_order", "r2")).toBe(false);
    expect(has(with_({ outOfScopeDays: 3 }), "out_of_scope_without_change_order", "r2")).toBe(true);
  });

  it("moves days in calendar arithmetic", () => {
    expect(addDays("2026-02-27", 2)).toBe("2026-03-01");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
  });
});

describe("R41 check coverage per party and per work package", () => {
  const notes: NoteIn[] = [
    {
      documentId: "n1",
      entryId: "e1",
      label: "NDC-1 A",
      partyId: "P1",
      party: "Office One",
      workPackageId: "A",
      items: [
        { id: "x1", label: "flow", state: "checked" },
        { id: "x2", label: "speed", state: "reviewed" },
        { id: "x3", label: "power", state: "proposed" },
        { id: "x4", label: "noise", state: "rejected" },
        { id: "x5", label: "area", state: "not_applicable" },
        { id: "x6", label: "drop", state: "to_revalidate" },
      ],
    },
    {
      documentId: "n2",
      entryId: "e2",
      label: "NDC-2 A",
      partyId: "P1",
      party: "Office One",
      workPackageId: "A",
      items: [],
    },
    {
      documentId: "n3",
      entryId: "e3",
      label: "NDC-3 A",
      partyId: null,
      party: null,
      workPackageId: "B",
      items: [{ id: "y1", label: "flow", state: "awaiting_run" }],
    },
  ];

  it("gives each of the five counts as the length of its list", () => {
    const rows = coverageRows(notes);
    expect(rows.map((r) => [r.party, r.workPackageId])).toEqual([
      ["Office One", "A"],
      [null, "B"],
    ]);
    const [one, ours] = rows;
    const ids = (l: { id: string }[]) => l.map((x) => x.id);
    expect(ids(one?.lists.notes_received ?? [])).toEqual(["n1", "n2"]);
    expect(ids(one?.lists.items_inventoried ?? [])).toEqual(["x1", "x2", "x3", "x5", "x6"]);
    expect(ids(one?.lists.items_engine_checked ?? [])).toEqual(["x1"]);
    expect(ids(one?.lists.items_human_reviewed ?? [])).toEqual(["x2"]);
    expect(ids(one?.lists.items_pending ?? [])).toEqual(["x3", "x6"]);
    expect(ids(ours?.lists.items_pending ?? [])).toEqual(["y1"]);
    expect(Object.keys(one?.lists ?? {})).toEqual([...COVERAGE]);
  });
});

describe("R41 refusals and declared hours", () => {
  const row = (n: number, over: Partial<RefusalRow>): RefusalRow => ({
    id: `f${n}`,
    kind: "index_returned",
    cause: "incomplete",
    note: null,
    entryId: `e${n}`,
    title: null,
    entryKind: "calculation_note",
    documentCode: `D-${n}`,
    index: "A",
    workPackageId: "A",
    partyId: "P1",
    at: "2026-05-20T10:00:00Z",
    remark: null,
    ...over,
  });
  const rows = [
    row(1, {}),
    row(2, { cause: "presentation", at: "2026-06-02T10:00:00Z", entryKind: "drawing" }),
    row(3, { partyId: "P2", at: "2026-05-31T23:30:00Z" }),
    row(4, {
      kind: "remark_not_accepted",
      cause: "outside_contract",
      entryId: null,
      entryKind: null,
      partyId: null,
    }),
  ];

  it("counts each figure with the filter of the list it opens", () => {
    const counts = refusalCounts(rows);
    for (const kind of ["index_returned", "remark_not_accepted"] as const)
      for (const dimension of ["cause", "party", "type", "month"] as const)
        for (const c of counts[kind][dimension])
          expect(c.count).toBe(filterRefusals(rows, c.filter).length);
    expect(counts.index_returned.cause.map((c) => [c.filter.cause, c.count])).toEqual([
      ["incomplete", 2],
      ["presentation", 1],
    ]);
    expect(counts.index_returned.month.map((c) => [c.filter.from, c.filter.to, c.count])).toEqual([
      ["2026-06-01", "2026-06-30", 1],
      ["2026-05-01", "2026-05-31", 2],
    ]);
    expect(counts.index_returned.type.map((c) => [c.filter.type, c.count])).toEqual([
      ["calculation_note", 2],
      ["drawing", 1],
    ]);
    expect(counts.remark_not_accepted.party).toEqual([]);
  });

  it("puts declared hours beside indices and remarks, by rank of index", () => {
    const trend = hoursTrend(
      [
        { entryId: "e1", code: "N-1", title: "Note 1", kind: "calculation_note" },
        { entryId: "e2", code: "N-2", title: "Note 2", kind: "calculation_note" },
        { entryId: "e3", code: "P-1", title: "Plan", kind: "drawing" },
      ],
      [
        { entryId: "e1", index: "B", at: "2026-02-01T00:00:00Z", hours: 12, remarks: 3 },
        { entryId: "e1", index: "A", at: "2026-01-01T00:00:00Z", hours: 34.5, remarks: 10 },
        { entryId: "e2", index: "A", at: "2026-01-05T00:00:00Z", hours: null, remarks: 4 },
        // Index A of e1 returned and deposited again: one index, hours added, remarks once.
        { entryId: "e1", index: "A", at: "2026-01-20T00:00:00Z", hours: 2, remarks: 10 },
      ],
    );
    expect(trend.entries.map((e) => [e.code, e.indices.map((i) => i.index)])).toEqual([
      ["N-1", ["A", "B"]],
      ["N-2", ["A"]],
    ]);
    expect(trend.kinds).toEqual([
      {
        kind: "calculation_note",
        ranks: [
          { rank: 1, indices: 2, declaring: 1, hours: 36.5, remarks: 14 },
          { rank: 2, indices: 1, declaring: 1, hours: 12, remarks: 3 },
        ],
      },
    ]);
  });
});

describe("R41 no ratio, no percentage, no score", () => {
  it("has no percent sign or ratio word in the steering texts of either language", () => {
    for (const catalog of [en, fr]) {
      const texts = JSON.stringify(catalog.steering);
      expect(texts).not.toMatch(/%|percent|pourcent|ratio|taux|score\b/i);
    }
  });
});
