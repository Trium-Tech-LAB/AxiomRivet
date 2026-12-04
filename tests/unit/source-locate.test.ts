import { PDFDocument, StandardFonts } from "pdf-lib";
import { getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";
import { findOnPage, locatePassage, type Run, spanBox } from "@/lib/source/locate";

// R8a: a cited value under 12 characters is boxed over its own words, on a fabricated note.
const SIZE = 11;
const LEFT = 60;
const LINES = [
  { y: 760, text: "3.4 Diffusion" },
  { y: 740, text: "Vitesse maximale en gaine principale : 4,6 m/s" },
  { y: 720, text: "Vitesse maximale de soufflage au droit des bouches : 4,6 m/s" },
  { y: 700, text: "Les registres sont reglables." },
];
const FRAGMENT = `${LINES[2]?.text}\n${LINES[3]?.text}`;

async function fabricatedNote() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([595, 842]);
  for (const line of LINES) page.drawText(line.text, { x: LEFT, y: line.y, size: SIZE, font });
  return { bytes: await pdf.save(), font };
}

async function pageOf(bytes: Uint8Array) {
  const page = await (await getDocumentProxy(bytes)).getPage(1);
  const runs = (await page.getTextContent()).items.filter((i) => "str" in i) as Run[];
  return { runs, viewport: page.getViewport({ scale: 1 }) };
}

describe("source viewer: locating a cited passage on a PDF page", () => {
  it("boxes a 7-character value over its words, on the line of the cited fragment", async () => {
    const { bytes, font } = await fabricatedNote();
    const { runs, viewport } = await pageOf(bytes);
    const value = "4,6 m/s";
    expect(value.length).toBeLessThan(12);

    const spans = locatePassage(runs, value, FRAGMENT);
    expect(spans.length).toBeGreaterThan(0);
    const measure = (text: string) => font.widthOfTextAtSize(text, 1);
    const boxes = spans.map((span) => {
      const run = runs[span.run] as Run;
      return spanBox(run, span, (x, y) => viewport.convertToViewportPoint(x, y), 1, measure);
    });
    const left = Math.min(...boxes.map((b) => b.left));
    const right = Math.max(...boxes.map((b) => b.left + b.width));
    const top = Math.min(...boxes.map((b) => b.top));

    // Where pdf-lib drew the value: after the rest of the third line.
    const line = LINES[2]?.text ?? "";
    const start = LEFT + font.widthOfTextAtSize(line.slice(0, line.indexOf(value)), SIZE);
    const end = start + font.widthOfTextAtSize(value, SIZE);
    expect(Math.abs(left - start)).toBeLessThan(3);
    expect(Math.abs(right - end)).toBeLessThan(3);
    // The third line, not the second where the same value also stands.
    const baseline = 842 - 720;
    expect(top).toBeGreaterThan(baseline - SIZE * 1.5);
    expect(top).toBeLessThan(baseline);
    expect(right - left).toBeLessThan(font.widthOfTextAtSize(line, SIZE) / 2);
  });

  it("takes the first occurrence when the fragment is not on the page", async () => {
    const { bytes } = await fabricatedNote();
    const { runs } = await pageOf(bytes);
    const [span] = locatePassage(runs, "4,6 m/s", "a fragment of another page");
    expect(runs[span?.run ?? -1]?.str).toContain("gaine principale");
  });

  it("finds nothing for a passage that is not on the page", async () => {
    const { bytes } = await fabricatedNote();
    const { runs } = await pageOf(bytes);
    expect(locatePassage(runs, "5,2 m/s", FRAGMENT)).toEqual([]);
    expect(locatePassage(runs, "   ", FRAGMENT)).toEqual([]);
  });

  it("finds every occurrence of a searched text, case and spacing ignored", async () => {
    const { bytes } = await fabricatedNote();
    const { runs } = await pageOf(bytes);
    expect(findOnPage(runs, "4,6 M/S")).toHaveLength(2);
    expect(findOnPage(runs, "vitessemaximale")).toHaveLength(2);
    expect(findOnPage(runs, "")).toEqual([]);
  });

  it("matches a passage split over several runs and spaced differently", () => {
    const runs = [{ str: "Débit : 4," }, { str: "6" }, { str: " m / s" }];
    const spans = locatePassage(runs, "4,6 m/s");
    expect(spans).toEqual([
      { run: 0, from: 8, to: 10 },
      { run: 1, from: 0, to: 1 },
      { run: 2, from: 1, to: 6 },
    ]);
  });
});
