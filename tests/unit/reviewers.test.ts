import { describe, expect, it } from "vitest";
import { awaitedReturns } from "@/lib/late-returns/build";
import type { RegisterRow } from "@/lib/register/rank";
import {
  keptByReviewer,
  missingReviewers,
  NOT_RECORDED,
  offeredReviewers,
  type Reviewer,
} from "@/lib/reviewers/reviewers";

// R99: pure parts of the reviewer of each returned file (invented labels).

const reviewer = (id: string, over: Partial<Reviewer> = {}): Reviewer => ({
  id,
  label: id,
  kind: "project_manager",
  expected: true,
  withdrawn: false,
  expectedSince: "2026-05-01T08:00:00Z",
  ...over,
});

describe("reviewer filters", () => {
  it("keep the rows of that reviewer only; a row without key is kept by no filter", () => {
    expect(keptByReviewer(["pm", "ct"], "pm")).toBe(true);
    expect(keptByReviewer(["ct"], "pm")).toBe(false);
    expect(keptByReviewer(NOT_RECORDED, NOT_RECORDED)).toBe(true);
    expect(keptByReviewer("pm", NOT_RECORDED)).toBe(false);
    // An index refused to a design office, a remark of no returned file.
    expect(keptByReviewer(null, NOT_RECORDED)).toBe(false);
    expect(keptByReviewer(undefined, "pm")).toBe(false);
    // No filter keeps everything.
    expect(keptByReviewer(null, undefined)).toBe(true);
  });

  it("offers the current reviewers only, by label", () => {
    expect(
      offeredReviewers([
        reviewer("b"),
        reviewer("a"),
        reviewer("w", { withdrawn: true, expected: false }),
      ]).map((r) => r.id),
    ).toEqual(["a", "b"]);
  });
});

describe("expected reviewers that have not returned an index", () => {
  it("names those expected since the deposit at the latest, never a withdrawn one", () => {
    const list = [
      reviewer("pm"),
      reviewer("ct", { expectedSince: "2026-06-01T09:00:00Z" }),
      reviewer("ar", { expected: false, expectedSince: null }),
      reviewer("old", { withdrawn: true, expected: false, expectedSince: null }),
    ];
    // Deposited before the inspector was expected: only the project manager is awaited.
    expect(missingReviewers(list, new Set(), "2026-05-20").map((r) => r.id)).toEqual(["pm"]);
    expect(missingReviewers(list, new Set(["pm"]), "2026-06-02").map((r) => r.id)).toEqual(["ct"]);
    expect(missingReviewers(list, new Set(), null)).toEqual([]);
  });

  it("dates the expectation by its Paris day, as deposit dates are", () => {
    // 00:30 in Paris on 2026-12-10 is still 2026-12-09 in UTC.
    const list = [reviewer("ct", { expectedSince: "2026-12-09T23:30:00Z" })];
    expect(missingReviewers(list, new Set(), "2026-12-09")).toEqual([]);
    expect(missingReviewers(list, new Set(), "2026-12-10").map((r) => r.id)).toEqual(["ct"]);
  });

  it("keeps an index awaited while an expected reviewer has not returned it", () => {
    const row = (entryId: string, over: Partial<RegisterRow>) =>
      ({
        entryId,
        code: entryId,
        title: entryId,
        workPackageId: null,
        index: "A",
        depositedOn: "2026-05-01",
        step: "visa",
        nextIndex: false,
        reviewDays: 14,
        reviewLevel: "entered",
        ...over,
      }) as RegisterRow & { reviewDays: number | null; reviewLevel: "entered" };
    const missing = (r: RegisterRow) =>
      r.entryId === "part" || r.entryId === "next" ? ["MOE"] : [];
    expect(
      awaitedReturns(
        [
          row("visa", {}),
          row("part", { step: "sort" }),
          row("next", { step: "drafting", nextIndex: true }),
          row("full", { step: "done" }),
          // Not deposited yet: never awaited, whatever the list says.
          row("draft", { step: "drafting" }),
        ],
        missing,
      ).map((a) => [a.entryId, a.missing]),
    ).toEqual([
      ["visa", []],
      ["part", ["MOE"]],
      ["next", ["MOE"]],
    ]);
  });
});
