import { describe, expect, it } from "vitest";
import {
  CONFIDENCE_FLOOR,
  MAX_ZONE_PT,
  RECT_MARGIN_PT,
  TARGET_ZONE_PT,
  usableWords,
  zoneOf,
} from "@/lib/ocr/zone";

describe("zoneOf", () => {
  it("reads a square around the start of the callout line, the point the remark designates", () => {
    const zone = zoneOf([500, 500, 600, 540], [100, 100, 300, 300, 500, 520]);
    const h = TARGET_ZONE_PT / 2;
    expect(zone).toEqual({ box: [100 - h, 100 - h, 100 + h, 100 + h], origin: "callout" });
  });

  it("falls back to the annotation rectangle enlarged when there is no callout line", () => {
    const zone = zoneOf([600, 540, 500, 500], null);
    const m = RECT_MARGIN_PT;
    expect(zone).toEqual({ box: [500 - m, 500 - m, 600 + m, 540 + m], origin: "rectangle" });
  });

  it("never renders more than the maximum zone, whatever rectangle a hostile PDF declares", () => {
    const { box } = zoneOf([-1e9, -1e9, 1e9, 1e9], null) ?? { box: [] };
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = box;
    expect(x2 - x1).toBeLessThanOrEqual(MAX_ZONE_PT);
    expect(y2 - y1).toBeLessThanOrEqual(MAX_ZONE_PT);
  });

  it("ignores a malformed callout line", () => {
    expect(zoneOf([0, 0, 10, 10], [5])?.origin).toBe("rectangle");
  });

  it("refuses coordinates that are not finite numbers", () => {
    expect(zoneOf([0, 0, 1e308 * 10, 10], null)).toBeNull();
    expect(zoneOf([0, 0, 10, 10], [Number.NaN, 0, 1, 1])).toBeNull();
  });
});

describe("usableWords", () => {
  it("keeps confident words of two letters or digits, nothing else", () => {
    const words = [
      { text: "CTA", confidence: 91 },
      { text: "01", confidence: CONFIDENCE_FLOOR },
      { text: "VMC", confidence: CONFIDENCE_FLOOR - 1 },
      { text: "|", confidence: 95 },
      { text: "a", confidence: 95 },
    ];
    expect(usableWords(words).map((w) => w.text)).toEqual(["CTA", "01"]);
  });
});
