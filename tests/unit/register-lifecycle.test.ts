import { describe, expect, it } from "vitest";
import { currentActs, type IndexEvent, lanes, track } from "@/lib/register/lifecycle";

const ev = (index_label: string, kind: IndexEvent["kind"], reason: string | null = null) => ({
  index_label,
  kind,
  occurred_on: kind === "deposited" ? "2026-12-01" : null,
  created_at: "2026-11-30T10:00:00Z",
  reason,
});
const cycle = (i: string) =>
  (["drafted", "verified", "approved", "deposited"] as const).map((k) => ev(i, k));

describe("track", () => {
  it("marks the steps before the current one done and the current one now", () => {
    expect(track("approval").map((s) => s.state)).toEqual([
      "done",
      "done",
      "now",
      null,
      null,
      null,
    ]);
  });
  it("shows a code to map on the sort, and a finished cycle all done", () => {
    expect(track("code").at(-1)?.state).toBe("now");
    expect(track("done").every((s) => s.state === "done")).toBe(true);
  });
});

describe("lanes", () => {
  it("adds the visa of a followed index and ends on the step the entry is at", () => {
    const dots = lanes([...cycle("A"), ...cycle("B")], {
      index: "B",
      step: "sort",
      nextIndex: false,
    });
    expect(dots.map((d) => `${d.index}:${d.party}:${d.act}:${d.state}`)).toEqual([
      "A:design_office:drafted:done",
      "A:us:verified:done",
      "A:us:approved:done",
      "A:us:deposited:done",
      "A:project_manager:visa:done",
      "B:design_office:drafted:done",
      "B:us:verified:done",
      "B:us:approved:done",
      "B:us:deposited:done",
      "B:project_manager:visa:done",
      "B:us:sort:now",
    ]);
  });
  it("puts the next index, not named yet, with the design office", () => {
    const dots = lanes(cycle("A"), { index: "A", step: "drafting", nextIndex: true });
    expect(dots.at(-2)?.act).toBe("visa");
    expect(dots.at(-1)).toMatchObject({ index: null, party: "design_office", state: "now" });
  });
  it("waits on the project manager after a deposit, and starts with the design office", () => {
    expect(lanes(cycle("A"), { index: "A", step: "visa", nextIndex: false }).at(-1)).toMatchObject({
      party: "project_manager",
      act: "visa",
      state: "now",
    });
    expect(lanes([], { index: null, step: "drafting", nextIndex: false })).toEqual([
      {
        index: null,
        party: "design_office",
        act: "drafting",
        date: null,
        reason: null,
        state: "now",
      },
    ]);
  });
});

describe("currentActs", () => {
  it("gives the latest act of each step and the reason of a return", () => {
    const acts = currentActs(
      [ev("A", "drafted"), ev("A", "verification_returned", "Bilan faux")],
      "A",
    );
    expect(acts.date.drafting?.kind).toBe("drafted");
    expect(acts.returned?.reason).toBe("Bilan faux");
    expect(currentActs(cycle("A"), null).date).toEqual({});
  });
});
