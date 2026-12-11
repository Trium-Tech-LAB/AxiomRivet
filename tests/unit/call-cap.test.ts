import { describe, expect, it } from "vitest";
import { callCapUsage, nextCallMonth } from "@/lib/llm";

describe("monthly call cap usage", () => {
  it("counts from the first day of the next UTC month", () => {
    expect(nextCallMonth(new Date("2026-12-11T13:20:00Z"))).toBe("2027-01-01");
    // 00:30 in Paris on 1 December is still November in UTC, as the database counts.
    expect(nextCallMonth(new Date("2026-11-30T23:30:00Z"))).toBe("2026-12-01");
  });

  it("reads the cap and the count of the database's refusal detail", () => {
    const now = new Date("2026-12-11T13:20:00Z");
    expect(callCapUsage('{"cap": 5, "used": 7}', now)).toEqual({
      cap: 5,
      used: 7,
      resetsOn: "2027-01-01",
    });
  });

  it("gives nothing for a detail it cannot read", () => {
    expect(callCapUsage(undefined)).toBeNull();
    expect(callCapUsage("not json")).toBeNull();
    expect(callCapUsage('{"cap": "five"}')).toBeNull();
    expect(callCapUsage('{"cap": 1.5, "used": 2}')).toBeNull();
  });
});
