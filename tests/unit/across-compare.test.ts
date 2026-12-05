import { describe, expect, it } from "vitest";
import {
  comparePassage as compareWithPassage,
  type IndexFragment,
  locate,
  normalize,
} from "@/lib/across/compare";

const comparePassage = (...args: Parameters<typeof compareWithPassage>) =>
  compareWithPassage(...args).state;

// R37a: where a remark points, and whether that passage changed between two indices.
// Fabricated paragraphs of an invented note.

const cell = { kind: "cell" as const, sheet: "Visa", cell: "C3" };
const pdf = (page: number, quote?: string) => ({
  kind: "pdf" as const,
  page,
  rect: [10, 10, 100, 40],
  ...(quote && { quote }),
});

const indexA: IndexFragment[] = [
  { page: 1, article: "1", text: "1 Objet de la note" },
  { page: 1, article: "1.1", text: "Le débit d'air neuf est de 1 200 m3/h." },
  { page: 2, article: "2", text: "2 Réseau de soufflage" },
  { page: 2, article: "2.1", text: "La vitesse en gaine reste sous 5 m/s." },
  { page: 3, article: "3", text: "3 Désenfumage du hall, débit 12 000 m3/h." },
];
// Index B: paragraph 2.1 rewritten, page 1 re-exported with other white space and case.
const indexB: IndexFragment[] = [
  { page: 1, article: "1", text: "1  OBJET de la note" },
  { page: 1, article: "1.1", text: "Le débit d'air neuf est de 1 200 m3/h." },
  { page: 2, article: "2", text: "2 Réseau de soufflage" },
  { page: 2, article: "2.1", text: "La vitesse en gaine reste sous 4 m/s." },
  { page: 3, article: "3", text: "3 Désenfumage du hall, débit 12 000 m3/h." },
];

describe("where a remark points", () => {
  it("is reliable for an annotation on the PDF, with its quote", () => {
    expect(locate(pdf(2, "Vitesse  en gaine"), "Justifier.")).toEqual({
      kind: "annotation",
      page: 2,
      quote: "vitesse en gaine",
      reliability: "reliable",
    });
    expect(locate(pdf(1), "Justifier.")).toMatchObject({ kind: "annotation", quote: null });
  });

  it("is partial for a sheet line naming a page or a section, section first", () => {
    expect(locate(cell, "Page 3 : préciser le débit.")).toEqual({
      kind: "page",
      page: 3,
      reliability: "partial",
    });
    expect(locate(cell, "Voir p. 12, hypothèses.")).toMatchObject({ kind: "page", page: 12 });
    expect(locate(cell, "§2.1 : justifier la vitesse.")).toEqual({
      kind: "section",
      article: "2.1",
      reliability: "partial",
    });
    expect(locate(cell, "Article 3 incomplet.")).toMatchObject({ kind: "section", article: "3" });
    expect(locate(cell, "Revoir la section 2.1.")).toMatchObject({ article: "2.1" });
  });

  it("is nowhere for several places, a range, or a place in another piece", () => {
    for (const text of [
      "Pages 3 à 5 : reprendre.",
      "p. 3 et 7 : incohérence.",
      "§2.1 : justifier la vitesse (page 2).",
      "Paragraphe 3 de la page 2.",
      "Article 3.2 du CCTP non respecté.",
      "CCTP page 12 : débit différent.",
      "Voir plan page 4.",
      "Articles 2-4 à compléter.",
    ])
      expect(locate(cell, text), text).toBeNull();
    // A French preposition is not a piece.
    expect(locate(cell, "Page 2 : vitesse en gaine trop haute.")).toMatchObject({ page: 2 });
  });

  it("is nowhere for a line without a page or section, a duct section, or a BCF topic", () => {
    expect(locate(cell, "Revoir le dimensionnement.")).toBeNull();
    // A duct cross-section, not a section of the note.
    expect(locate(cell, "Section 200 mm insuffisante.")).toBeNull();
    expect(locate(cell, "Débit de 3 pages au moins")).toBeNull();
    expect(locate({ kind: "bcf", topic: "t-1" }, "Page 2 : voir la maquette.")).toBeNull();
    expect(locate(pdf(0), "x")).toBeNull();
  });
});

describe("whether the passage changed", () => {
  it("reads unchanged through white space and case", () => {
    expect(normalize("  Le DÉBIT\n est ")).toBe("le débit est");
    expect(comparePassage(locate(cell, "Page 1 : préciser.") ?? fail(), indexA, indexB)).toBe(
      "unchanged",
    );
  });

  it("proposes an annotation on an unchanged paragraph, not on a modified one", () => {
    const unchanged = locate(pdf(2, "Réseau de soufflage"), "x") ?? fail();
    const modified = locate(pdf(2, "vitesse en gaine"), "x") ?? fail();
    expect(comparePassage(unchanged, indexA, indexB)).toBe("unchanged");
    expect(comparePassage(modified, indexA, indexB)).toBe("modified");
    // Without a quote, the whole page, which changed.
    expect(comparePassage(locate(pdf(2), "x") ?? fail(), indexA, indexB)).toBe("modified");
  });

  it("compares a section with its sub-sections", () => {
    expect(comparePassage(locate(cell, "§1 : x") ?? fail(), indexA, indexB)).toBe("unchanged");
    expect(comparePassage(locate(cell, "§2 : x") ?? fail(), indexA, indexB)).toBe("modified");
    expect(comparePassage(locate(cell, "§3 : x") ?? fail(), indexA, indexB)).toBe("unchanged");
  });

  it("says absent for a page or section the reviewed index does not have", () => {
    expect(comparePassage(locate(cell, "Page 9 : x") ?? fail(), indexA, indexB)).toBe("absent");
    expect(comparePassage(locate(cell, "§7.4 : x") ?? fail(), indexA, indexB)).toBe("absent");
  });

  it("says absent when the annotated page does not hold the quote (another paging)", () => {
    // The annotated file lacks the cover page: its page 1 is the index's page 2, whose quoted
    // paragraph changed; page 1 of the index is unchanged.
    const quoted = locate(pdf(1, "vitesse en gaine reste sous 4"), "x") ?? fail();
    expect(comparePassage(quoted, indexA, indexB)).toBe("absent");
    // A quote spanning two paragraphs of the page compares the whole page.
    const spanning = locate(pdf(1, "de la note le débit"), "x") ?? fail();
    expect(comparePassage(spanning, indexA, indexB)).toBe("unchanged");
  });

  it("does not compare a page without text in either index", () => {
    const blank = { previous: new Set([1]), reviewed: new Set<number>() };
    expect(comparePassage(locate(cell, "Page 1 : x") ?? fail(), indexA, indexB, blank)).toBe(
      "noText",
    );
    expect(comparePassage(locate(pdf(1, "objet"), "x") ?? fail(), indexA, indexB, blank)).toBe(
      "noText",
    );
  });

  it("returns the compared paragraphs as they read in the reviewed index", () => {
    expect(
      compareWithPassage(locate(pdf(2, "Réseau de soufflage"), "x") ?? fail(), indexA, indexB)
        .passage,
    ).toEqual(["2 Réseau de soufflage"]);
  });

  it("reads a re-layout as modified, never as unchanged", () => {
    const relaid = indexB.map((f) => ({ ...f, page: f.page === 3 ? 4 : f.page }));
    expect(comparePassage(locate(cell, "Page 3 : x") ?? fail(), indexA, relaid)).toBe("absent");
    const merged: IndexFragment[] = [
      { page: 1, article: "1", text: "1 Objet de la note Le débit d'air neuf est de 1 200 m3/h." },
    ];
    expect(comparePassage(locate(cell, "Page 1 : x") ?? fail(), indexA, merged)).toBe("modified");
  });
});

function fail(): never {
  throw new Error("expected a location");
}
