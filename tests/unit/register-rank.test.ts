import { describe, expect, it } from "vitest";
import { catalogs } from "@/i18n";
import { findBannedWords } from "@/i18n/banned-words";
import {
  counts,
  isLate,
  latestSubmission,
  list,
  NO_WAITING,
  nextIndexName,
  parisToday,
  type RegisterRow,
  rank,
} from "@/lib/register/rank";

const row = (code: string, extra: Partial<RegisterRow> = {}): RegisterRow => ({
  entryId: code,
  code,
  title: code,
  kind: "drawing",
  workPackageId: null,
  plannedOn: null,
  plannedSource: null,
  index: null,
  step: "drafting",
  holder: "design_office",
  nextIndex: false,
  depositedOn: null,
  toSort: 0,
  derivedStatus: "to_do",
  derivedReason: "no_submission",
  latestCode: null,
  recordedStatus: null,
  recordedReason: null,
  pinnedPosition: null,
  pinReason: null,
  openRework: 0,
  neededOn: null,
  neededNeed: null,
  waiting: NO_WAITING,
  latestSubmit: null,
  ...extra,
});

describe("ranking criteria 2 and 3 (R39)", () => {
  const waiting = (openEntries: number, openItems = 0) => ({
    recorded: openEntries + openItems + 1,
    openEntries,
    openItems,
    hidden: 0,
  });
  const durations = {
    client_review: { value: 14, level: "scope" as const },
    resubmission_margin: { value: 7, level: "entered" as const },
  };

  it("subtracts the review delay and the margin from the needed-by date, naming what is missing", () => {
    expect(latestSubmission("2025-03-22", durations)).toEqual({
      on: "2025-03-01",
      neededOn: "2025-03-22",
      reviewDays: 14,
      marginDays: 7,
      reviewLevel: "scope",
      marginLevel: "entered",
      missing: [],
      // The review delay is calibrated and the feature not validated.
      indicative: true,
    });
    expect(
      latestSubmission("2025-03-22", { client_review: { value: 14, level: "entered" } }),
    ).toMatchObject({
      on: "2025-03-08",
      marginLevel: "none",
      missing: ["resubmission_margin"],
    });
    expect(latestSubmission(null, durations)).toBeNull();
  });

  it("puts what blocks others first, then the latest date to send, before rework", () => {
    const rows = [
      row("R-rework", { openRework: 5 }),
      row("S-later", { latestSubmit: latestSubmission("2025-06-30", durations) }),
      row("S-past", { latestSubmit: latestSubmission("2024-01-10", durations) }),
      row("W-1", {
        waiting: waiting(0, 1),
        latestSubmit: latestSubmission("2024-01-01", durations),
      }),
      row("W-3", { waiting: waiting(2, 1) }),
      row("P", { pinnedPosition: 1, waiting: waiting(9) }),
      // Only closed waiters: no criterion 2.
      row("W-closed", { waiting: { recorded: 4, openEntries: 0, openItems: 0, hidden: 0 } }),
    ];
    expect(rank(rows).map((r) => [r.code, r.placedBy.criterion, r.placedBy.value])).toEqual([
      ["P", 1, 1],
      ["W-3", 2, 3],
      ["W-1", 2, 1],
      ["S-past", 3, "2023-12-20"],
      ["S-later", 3, "2025-06-09"],
      ["R-rework", 4, 5],
      ["W-closed", 5, "W-closed"],
    ]);
  });
});

describe("ranking of the documents to do (D7, criteria 1, 4 and 5)", () => {
  it("lets each criterion decide one pair, and says which one placed each row", () => {
    const rows = [
      row("Z-code-b", { plannedOn: "2025-05-01" }),
      row("Z-code-a", { plannedOn: "2025-05-01" }),
      row("Y-date", { plannedOn: "2025-04-01" }),
      row("X-rework-1", { openRework: 1, plannedOn: "2025-01-01" }),
      row("X-rework-3", { openRework: 3, plannedOn: "2025-12-01" }),
      row("P-2", { pinnedPosition: 2 }),
      row("P-1", { pinnedPosition: 1, openRework: 0 }),
      row("V", { derivedStatus: "validated", openRework: 9 }),
      row("N-none"),
    ];
    expect(rank(rows).map((r) => [r.rank, r.code, r.placedBy])).toEqual([
      [1, "P-1", { criterion: 1, value: 1 }],
      [2, "P-2", { criterion: 1, value: 2 }],
      [3, "X-rework-3", { criterion: 4, value: 3 }],
      [4, "X-rework-1", { criterion: 4, value: 1 }],
      [5, "Y-date", { criterion: 5, value: "2025-04-01" }],
      [6, "Z-code-a", { criterion: 5, value: "2025-05-01" }],
      [7, "Z-code-b", { criterion: 5, value: "2025-05-01" }],
      [8, "N-none", { criterion: 5, value: "N-none" }],
    ]);
  });

  it("puts a recorded status before the derived one", () => {
    const recorded = row("R", { recordedStatus: "validated", recordedReason: "En réunion" });
    expect(rank([recorded])).toEqual([]);
    expect(isLate({ ...recorded, plannedOn: "2020-01-01" }, "2025-01-01")).toBe(false);
  });

  it("gives counts that equal the lists they open, holder filter included", () => {
    const rows = [
      row("A", { workPackageId: "w1", plannedOn: "2020-01-01" }),
      row("B", { workPackageId: "w1", derivedStatus: "in_progress", holder: "project_manager" }),
      row("C", { workPackageId: "w2", derivedStatus: "validated", holder: null }),
      row("D", { holder: "us", step: "verification" }),
    ];
    for (const c of counts(rows, "2025-01-01"))
      for (const s of ["to_do", "in_progress", "validated", "late"] as const)
        expect(list(rows, { workPackage: c.workPackage, status: s }, "2025-01-01")).toHaveLength(
          c[s],
        );
    expect(list(rows, { holder: "us" }, "2025-01-01").map((r) => r.code)).toEqual(["D"]);
    expect(list(rows, { holder: "design_office" }, "2025-01-01").map((r) => r.code)).toEqual(["A"]);
  });

  it("proposes the next index name", () => {
    expect([null, "A", "B", "Z", "01", "9", "B1"].map(nextIndexName)).toEqual([
      "A",
      "B",
      "C",
      "",
      "02",
      "10",
      "",
    ]);
  });

  it.each(Object.entries(catalogs))("has no banned word in the register of %s", (_l, catalog) => {
    const leaves = (node: unknown): string[] =>
      typeof node === "string" ? [node] : Object.values(node as object).flatMap(leaves);
    for (const text of leaves(catalog.register)) expect(findBannedWords(text)).toEqual([]);
  });
});

describe("parisToday", () => {
  it("gives the Paris date, not the UTC one, late in the UTC evening", () => {
    expect(parisToday(new Date("2026-12-04T23:30:00Z"))).toBe("2026-12-05");
    expect(parisToday(new Date("2026-07-04T22:30:00Z"))).toBe("2026-07-05");
    expect(parisToday(new Date("2026-12-04T12:00:00Z"))).toBe("2026-12-04");
  });
});
