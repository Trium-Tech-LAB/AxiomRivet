// The machine-written set of evals/QUESTIONS.md: the frozen draw and the words typed on the screen.
import { describe, expect, it } from "vitest";
import {
  drawPassages,
  keywordsOf,
  MIN_CHARS,
  type Passage,
} from "../../evals/lib/questions-machine";
import {
  decide,
  minimumToPass,
  normArticle,
  sameArticle,
  sameFile,
} from "../../evals/lib/questions-measure";

const long = (n: number) => `Passage ${n} `.padEnd(MIN_CHARS, "x");
const passages: Passage[] = [
  ...Array.from({ length: 30 }, (_, i) => ({
    id: `a${String(i).padStart(2, "0")}`,
    document_id: "A",
    text: long(i),
  })),
  ...Array.from({ length: 3 }, (_, i) => ({ id: `b${i}`, document_id: "B", text: long(i) })),
  { id: "c0", document_id: "C", text: "Titre court" },
];

describe("the draw", () => {
  it("is the same for the same seed, spreads over documents and skips short passages", () => {
    const first = drawPassages(passages, 6);
    expect(drawPassages([...passages].reverse(), 6)).toEqual(first);
    expect(first.filter((p) => p.document_id === "B")).toHaveLength(3);
    expect(first.some((p) => p.document_id === "C")).toBe(false);
    expect(drawPassages(passages, 6, 1)).not.toEqual(first);
    expect(drawPassages(passages, 100)).toHaveLength(33);
  });
});

describe("the words typed on the screen", () => {
  it("keeps the first four content words of the question", () => {
    expect(keywordsOf("Quel est le débit d'air neuf des salles de réunion ?")).toBe(
      "débit neuf salles réunion",
    );
    expect(keywordsOf("Quand la CTA-01 est-elle arrêtée ?")).toBe("cta-01 arrêtée");
    expect(keywordsOf("Où ?")).toBe("Où ?");
  });
});

describe("matching a location and deciding", () => {
  it("matches files and articles as written by a person", () => {
    expect(sameFile("CCTP Lot 05.pdf", "cctp lot 05")).toBe(true);
    expect(sameFile("CCTP Lot 05.pdf", "CCTP Lot 5.pdf")).toBe(false);
    // A Mac may write the decomposed form.
    expect(sameFile("Note é.pdf", "Note é.pdf")).toBe(true);
    expect(normArticle("Art. 4.2.")).toBe("4.2");
    expect(sameArticle("4.2.1", "article 4.2")).toBe(true);
    expect(sameArticle("4.21", "4.2")).toBe(false);
    expect(sameArticle(null, "4.2")).toBe(false);
  });

  it("passes, blocks or leaves the switch off by the frozen rule", () => {
    expect(minimumToPass()).toBe(6);
    const cells = (b: number, c: number) => ({
      both: 20,
      fullTextOnly: b,
      hybridOnly: c,
      neither: 10,
    });
    expect(decide(cells(0, 6), 20, 36)).toBe("passes");
    expect(decide(cells(1, 7), 21, 38)).toBe("inconclusive");
    expect(decide(cells(1, 8), 21, 39)).toBe("passes");
    expect(decide(cells(3, 2), 23, 35)).toBe("blocked");
    expect(decide(cells(0, 1), 38, 40)).toBe("no_room");
  });
});
