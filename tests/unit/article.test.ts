import { describe, expect, it } from "vitest";
import { articleBefore } from "@/lib/article";

describe("article number before a passage", () => {
  it("is left out when the passage starts with it", () => {
    expect(articleBefore("3.2.1", "3.2.1 Gaines")).toBeNull();
    expect(articleBefore("3.2.1", "  3.2.1 - Gaines")).toBeNull();
  });
  it("is kept otherwise, including a longer number that only starts like it", () => {
    expect(articleBefore("3.2.1", "Les gaines sont en tôle.")).toBe("3.2.1");
    expect(articleBefore("3.2.1", "3.2.13 Registres")).toBe("3.2.1");
    expect(articleBefore(null, "3.2.1 Gaines")).toBeNull();
  });
});
