import { Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import { describe, expect, it } from "vitest";
import { readCalculationNote } from "@/lib/calc-note/read";
import { FRAGMENT_CAP, readDocxParagraphs, splitDocxParagraphs } from "@/lib/specification/split";

// An invented calculation note: a long section (over FRAGMENT_CAP) with values, and a line break.
async function note(): Promise<Uint8Array> {
  const filler = (i: number) =>
    `Ligne ${i} de texte inventé pour allonger la section sans autre valeur utile ici.`;
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ text: "Réseau inventé", heading: HeadingLevel.HEADING_1 }),
          ...Array.from({ length: 40 }, (_, i) => new Paragraph(filler(i))),
          new Paragraph("Débit soufflé : 1 200 m3/h"),
          new Paragraph({
            children: [new TextRun("Vitesse : 4 m/s"), new TextRun({ text: "Note", break: 1 })],
          }),
        ],
      },
    ],
  });
  return new Uint8Array(await Packer.toBuffer(doc));
}

describe("a calculation note read again against its stored fragments", () => {
  it("is split as it was at import when the current split does not give them back", async () => {
    const bytes = await note();
    const legacy = splitDocxParagraphs(await readDocxParagraphs(bytes, "legacy"), "legacy");
    const current = await readCalculationNote(bytes);
    expect(legacy).toHaveLength(1);
    expect(legacy[0]?.text.length).toBeGreaterThan(FRAGMENT_CAP);
    expect(current.fragments.length).toBeGreaterThan(1);

    const stored = legacy.map((f) => f.text);
    const reread = await readCalculationNote(bytes, { stored });
    expect(reread.fragments.map((f) => f.text)).toEqual(stored);
    // Every value names the stored fragment it was read from, and is a span of its text.
    expect(reread.values.length).toBeGreaterThan(0);
    for (const v of reread.values) {
      expect(v.fragment).toBe(0);
      expect(stored[0]?.slice(v.offset, v.offset + v.passage.length)).toBe(v.passage);
    }
  });

  it("keeps the current split when it gives the stored fragments back", async () => {
    const bytes = await note();
    const current = await readCalculationNote(bytes);
    const reread = await readCalculationNote(bytes, {
      stored: current.fragments.map((f) => f.text),
    });
    expect(reread.fragments).toEqual(current.fragments);
    expect(reread.values).toEqual(current.values);
  });
});
