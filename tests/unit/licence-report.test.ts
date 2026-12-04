import { describe, expect, it } from "vitest";
import { compatible } from "../../scripts/licence-report.ts";

describe("licence compatibility with Apache-2.0", () => {
  it("accepts permissive licences and a compatible choice in a disjunction", () => {
    expect(compatible("MIT")).toBe(true);
    expect(compatible("(MIT OR GPL-3.0)")).toBe(true);
    expect(compatible("Apache-2.0 / MIT")).toBe(true);
  });
  it("flags copyleft, unknown and a conjunction with an incompatible part", () => {
    expect(compatible("GPL-3.0")).toBe(false);
    expect(compatible("UNKNOWN")).toBe(false);
    expect(compatible("MIT AND GPL-2.0")).toBe(false);
  });
});
