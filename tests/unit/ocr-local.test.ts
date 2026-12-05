// The local OCR end to end, without a database: render the zone a remark points at on the
// fabricated vector drawing, read it with this machine's Tesseract, find the label. The deployment's
// selftest runs it inside the application container, where Tesseract comes with the image.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { calloutFor, calloutLines, ocr, renderZone, usableWords, zoneOf } from "@/lib/ocr/zone";
import { DRAWING_FIXTURE } from "../fixtures/drawing";

const BYTES = new Uint8Array(
  readFileSync(join(import.meta.dirname, "../fixtures/files", DRAWING_FIXTURE.file)),
);

describe("local OCR of a drawing zone", () => {
  it("reads the label a callout points at, with the French and English data", async () => {
    const remark = DRAWING_FIXTURE.remarks[0];
    const lines = await calloutLines(BYTES);
    const zone = zoneOf(
      [...remark.rect],
      calloutFor(lines, DRAWING_FIXTURE.page, [...remark.rect]),
    );
    expect(zone?.origin).toBe("callout");
    if (!zone) return;
    const png = await renderZone(BYTES, DRAWING_FIXTURE.page, zone);
    const words = usableWords(await ocr(png))
      .map((w) => w.text.toUpperCase())
      .join(" ");
    for (const word of remark.words) expect(words).toContain(word);
  }, 60_000);
});
