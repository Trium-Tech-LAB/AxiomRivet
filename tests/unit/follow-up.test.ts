import { describe, expect, it } from "vitest";
import { parseSheetDate } from "@/lib/comments/due";
import { disagrees, isLate, nextFollowStatuses } from "@/lib/follow-up/follow-up";

// R37: the due date read from a review sheet, and the follow-up rules the screen shows.

describe("a due date as a review sheet writes it", () => {
  it.each([
    ["2026-02-01", "2026-02-01"],
    ["01/02/2026", "2026-02-01"],
    ["1.2.2026", "2026-02-01"],
    ["01-02-26", "2026-02-01"],
    [" 31/12/2026 ", "2026-12-31"],
  ])("reads %j as %s", (text, iso) => {
    expect(parseSheetDate(text)).toBe(iso);
  });

  it.each(["31/02/2026", "fin janvier", "2026/02/01", "13/13/2026", "", null, "01/02"])(
    "keeps %j as text, not a date",
    (text) => {
      expect(parseSheetDate(text)).toBeNull();
    },
  );
});

describe("follow-up statuses", () => {
  it("offers what the database accepts next", () => {
    expect(nextFollowStatuses("open", false)).toEqual(["open", "answered", "closed"]);
    expect(nextFollowStatuses("open", true)).toEqual(["answered", "closed"]);
    expect(nextFollowStatuses("answered", true)).toEqual(["closed", "reopened"]);
    expect(nextFollowStatuses("closed", true)).toEqual(["reopened"]);
    expect(nextFollowStatuses("reopened", true)).toEqual(["answered", "closed"]);
  });

  it("flags a closed remark that the next return raises again, nothing else", () => {
    expect(disagrees("closed", "raised_again")).toBe(true);
    expect(disagrees("closed", "not_raised_again")).toBe(false);
    expect(disagrees("answered", "raised_again")).toBe(false);
    expect(disagrees("closed", null)).toBe(false);
  });

  it("is late once the due date passed while it waits on us (open or reopened)", () => {
    expect(isLate("2026-01-10", "open", "2026-01-11")).toBe(true);
    expect(isLate("2026-01-10", "reopened", "2026-01-11")).toBe(true);
    expect(isLate("2026-01-10", "answered", "2026-01-11")).toBe(false);
    expect(isLate("2026-01-11", "open", "2026-01-11")).toBe(false);
    expect(isLate("2026-01-10", "closed", "2026-01-11")).toBe(false);
    expect(isLate(null, "open", "2026-01-11")).toBe(false);
  });
});
