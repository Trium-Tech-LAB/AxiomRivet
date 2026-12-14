import { describe, expect, it } from "vitest";
import { otherLabel } from "@/components/project/piece";

describe("otherLabel", () => {
  it("drops a label that only repeats the file's name", () => {
    expect(otherLabel("FAB-ANNEX-01 Room schedule", "FAB-ANNEX-01 Room schedule.pdf")).toBeNull();
    expect(
      otherLabel(" fab-annex-01 room SCHEDULE ", "dir/FAB-ANNEX-01 Room schedule.xlsx"),
    ).toBeNull();
  });

  it("keeps a label of its own", () => {
    expect(otherLabel("Site logistics plan", "FAB-ANNEX-02.pdf")).toBe("Site logistics plan");
    expect(otherLabel("Site logistics plan")).toBe("Site logistics plan");
  });

  it("has no label when none is written", () => {
    expect(otherLabel(null, "FAB-ANNEX-03.pdf")).toBeNull();
    expect(otherLabel("  ", "FAB-ANNEX-03.pdf")).toBeNull();
  });
});
