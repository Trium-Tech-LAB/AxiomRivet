import { describe, expect, it } from "vitest";
import { inThresholdUnit, shownComputed } from "@/lib/baseline-review/computed";

// R82 and R143: a possible gap shows the engine's recomputed value in the unit its threshold is
// written in, never a value in the engine's own unit beside a threshold in another.

describe("the recomputed value in the threshold's unit", () => {
  it("converts a flow the engine gives in m3/s to the m3/h of the note", () => {
    // 350 m3/h is 0.097222... m3/s; the engine's decimal is rounded, the display says so.
    expect(inThresholdUnit("0.1", "m3/s", "m3/h")).toBe("360");
    expect(inThresholdUnit("0.0972222222", "m³/s", "m³/h")).toBe("≈ 350");
    expect(shownComputed("0.1", "m3/s", "m3/h")).toBe("360 m3/h");
  });

  it("rounds to three decimals and says so", () => {
    expect(inThresholdUnit("0.3333", "m/s", "m/s")).toBe("≈ 0.333");
    expect(inThresholdUnit("-0.6667", "Pa", "Pa")).toBe("≈ -0.667");
    expect(inThresholdUnit("1500", "W", "kW")).toBe("1.5");
    expect(inThresholdUnit("2.5", "W", "kW")).toBe("≈ 0.003");
  });

  it("keeps the engine's own unit when the units do not convert", () => {
    expect(inThresholdUnit("1", "m3/s", "Pa")).toBeNull();
    expect(inThresholdUnit("1", "furlong", "m")).toBeNull();
    expect(inThresholdUnit("1", "W", "MW")).toBeNull();
    expect(shownComputed("1", "m3/s", "Pa")).toBe("1 m3/s");
    // A finding stored without the engine's unit shows its value alone, as before.
    expect(shownComputed("12", null, "m3/h")).toBe("12");
    expect(shownComputed(null, "m3/s", "m3/h")).toBe("");
  });
});

describe("the engine's exact fraction", () => {
  it("converts without the decimal's rounding", () => {
    // 50 m3/h is 1/72 m3/s: the decimal 0.01389 would read 50.004.
    expect(inThresholdUnit("0.01389", "m3/s", "m3/h")).toBe("50.004");
    expect(inThresholdUnit("1/72", "m3/s", "m3/h")).toBe("50");
    expect(shownComputed("0.01389", "m3/s", "m3/h", "1/72")).toBe("50 m3/h");
    expect(inThresholdUnit("-7/3", "Pa", "Pa")).toBe("≈ -2.333");
    expect(inThresholdUnit("1/0", "Pa", "Pa")).toBeNull();
  });
});
