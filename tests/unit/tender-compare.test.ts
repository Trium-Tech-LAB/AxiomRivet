import { describe, expect, it } from "vitest";
import { leadingArticle } from "@/lib/baseline-review/articles";
import {
  articleKey,
  compareRows,
  compareText,
  foldWrittenUnit,
  normalText,
  type Row,
  readNumber,
  splitRowText,
  type TextFragment,
} from "@/lib/tender/compare";
import { proposePair, titleWords } from "@/lib/tender/pairing";

// R87: two paired pieces compared by the server. Pure; no model, no engine, no price.

let next = 0;
const fragment = (article: string | null, text: string): TextFragment => ({
  id: `f${next++}`,
  article,
  text,
});
const row = (
  article: string | null,
  designation: string,
  quantity: string | null,
  unit: string | null,
): Row => ({
  id: `r${next++}`,
  text: [designation, [quantity, unit].filter(Boolean).join(" ")].filter(Boolean).join(" — "),
  article,
  designation,
  quantity,
  unit,
});

describe("keys and written values", () => {
  it("reads an article number as a key, keeping what is not a number", () => {
    expect(articleKey("02.1.")).toBe("2.1");
    expect(articleKey("Art. 5.2.1 -")).toBe("5.2.1");
    expect(articleKey("a.2")).toBe("A.2");
    expect(articleKey("B.2")).toBe("B.2");
    expect(articleKey("2..1")).toBeNull();
    expect(articleKey("Généralités")).toBeNull();
    expect(articleKey(null)).toBeNull();
    // A detail holds 50 characters at most: a longer number is not a key.
    expect(articleKey(Array(26).fill("1").join("."))).toBeNull();
  });

  it("takes any run of white space for one space", () => {
    expect(normalText("  La vitesse\u00a0de l'air\n ne dépasse pas\u202f4 m/s. ")).toBe(
      "La vitesse de l'air ne dépasse pas 4 m/s.",
    );
  });

  it("reads one written number exactly, or nothing", () => {
    const same = (a: string, b: string) => {
      const x = readNumber(a);
      const y = readNumber(b);
      return x !== null && y !== null && x[0] * y[1] === y[0] * x[1];
    };
    expect(same("85", "85,0")).toBe(true);
    expect(same("1 250,50", "1250.5")).toBe(true);
    expect(same("1\u202f250", "1250")).toBe(true);
    expect(same("1.250,5", "1,250.5")).toBe(true);
    expect(same("1.250.000", "1250000")).toBe(true);
    // A lone mark is the decimal mark, as a French workbook writes it.
    expect(same("1,250", "1.25")).toBe(true);
    expect(same("0.1", "0.10")).toBe(true);
    expect(same("12", "12.01")).toBe(false);
    for (const written of ["", "env. 12", "12 à 15", "1,2,3", "1.25.5", "12e3", "≥ 4", "PM"])
      expect(readNumber(written)).toBeNull();
  });

  it("folds a unit as written, and invents no equivalence", () => {
    expect(foldWrittenUnit("M²")).toBe(foldWrittenUnit("m2"));
    expect(foldWrittenUnit("U.")).toBe(foldWrittenUnit("u"));
    expect(foldWrittenUnit("ml")).not.toBe(foldWrittenUnit("m"));
    expect(foldWrittenUnit(null)).toBe("");
  });

  it("splits the stored text of a baseline row only on a tail that is one number", () => {
    expect(splitRowText("Gaine acier galvanisé Ø250 — 85 ml")).toEqual({
      designation: "Gaine acier galvanisé Ø250",
      quantity: "85",
      unit: "ml",
    });
    expect(splitRowText("Gaine — 1 250,5 ml")).toMatchObject({ quantity: "1 250,5", unit: "ml" });
    expect(splitRowText("Gaine — 1 250")).toMatchObject({ quantity: "1 250", unit: null });
    expect(splitRowText("Essais — ens")).toEqual({
      designation: "Essais",
      quantity: null,
      unit: "ens",
    });
    // A designation that holds the dash itself: nothing is taken for an amount.
    for (const text of ["Fourniture — pose comprise", "Gaine — 12 à 15 ml", "VENTILATION"])
      expect(splitRowText(text)).toEqual({ designation: text, quantity: null, unit: null });
  });
});

describe("two text pieces, article by article", () => {
  const tender = [
    fragment(null, "Préambule\nLe marché est à prix global.\nLes plans priment."),
    fragment("1", "1 Objet\nLe présent document décrit les ouvrages."),
    fragment("2.1", "2.1 Gaines\nLa vitesse de l'air ne dépasse pas 4 m/s."),
    fragment("2.2", "2.2 Clapets\nUn clapet est posé à chaque traversée."),
    fragment("2.4", "2.4 Variante\nUne variante est proposée."),
  ];
  const baseline = [
    // The same paragraphs in another order: no number, so no article to report.
    fragment(null, "Préambule\nLes plans priment.\nLe marché est à prix global."),
    fragment("1", "1 Objet\nLe présent document décrit\u00a0les ouvrages."),
    fragment("2.1", "2.1 Gaines\nLa vitesse de l'air ne dépasse pas 5 m/s."),
    fragment("2.2", "2.2 Clapets\nUn clapet est posé à chaque traversée."),
    fragment("2.3", "2.3 Bouches\nLes bouches sont autoréglables."),
  ];
  const result = compareText(tender, baseline);

  it("finds the article changed, the one added and the one removed", () => {
    expect(result.differences.map((d) => [d.kind, d.article])).toEqual([
      ["article_changed", "2.1"],
      ["article_only_in_tender", "2.4"],
      ["article_only_in_baseline", "2.3"],
    ]);
    const changed = result.differences[0];
    expect(changed?.tender.map((f) => f.text)).toEqual([tender[2]?.text]);
    expect(changed?.baseline.map((f) => f.text)).toEqual([baseline[2]?.text]);
  });

  it("counts what it compared, and the paragraphs without a number it could not match", () => {
    expect(result.counts).toEqual({
      articlesCompared: 3,
      // Article 1 differs by a non-breaking space only.
      articlesIdentical: 2,
      unnumberedUnmatchedTender: 1,
      unnumberedUnmatchedBaseline: 1,
    });
  });

  // A PDF article is cut at each page: a line added earlier moves the cut, not the text.
  it("reads the same article cut otherwise as the same article", () => {
    const one = [
      fragment("2", "2 Gaines\nLa vitesse ne dépasse pas 5 m/s.\nLes gaines sont étanches."),
    ];
    const two = [
      fragment("2", "2 Gaines\nLa vitesse ne dépasse pas 5 m/s."),
      fragment("2", "Les gaines sont étanches."),
    ];
    for (const [a, b] of [
      [one, two],
      [two, one],
    ] as const) {
      const cut = compareText(a, b);
      expect(cut.differences).toEqual([]);
      expect(cut.counts).toMatchObject({ articlesCompared: 1, articlesIdentical: 1 });
    }
    // Cut otherwise and changed: still a change.
    const changed = two.map((f, i) =>
      i === 1 ? { ...f, text: "Les gaines sont calorifugées." } : f,
    );
    expect(compareText(one, changed).differences.map((d) => d.kind)).toEqual(["article_changed"]);
  });

  it("cites the first fragment of the side that lost nothing when an article only grew", () => {
    const before = [fragment("3", "3 Essais"), fragment("3", "Les essais sont dus.")];
    const after = [...before.map((f) => ({ ...f })), fragment("3", "Un rapport est remis.")];
    const grown = compareText(before, after).differences[0];
    expect(grown).toMatchObject({ kind: "article_changed", article: "3", tender: [] });
    expect(grown?.citeTender.map((f) => f.text)).toEqual(["3 Essais"]);
    expect(grown?.baseline.map((f) => f.text)).toEqual(["Un rapport est remis."]);
  });
});

describe("two workbooks, row by row", () => {
  it("matches by number, then by designation, and compares the written quantities", () => {
    const tender = [
      row("3", "VENTILATION", null, null),
      row("3.1", "Centrale de traitement d'air", "1", "u"),
      row("3.2", "Gaine acier galvanisé Ø250", "85", "ml"),
      row("3.3", "Clapet coupe-feu", "12", "u"),
      row("3.4", "Bouche autoréglable", "24,0", "U"),
      row("3.5", "Registre motorisé", "env. 2", "u"),
      row("3.9", "Variante acoustique", "1", "ens"),
      row(null, "Total lot CVC", null, null),
    ];
    const baseline = [
      // No number on this side: matched by its designation.
      row(null, "VENTILATION", null, null),
      row("3.1", "Centrale de traitement d'air", "1", "u"),
      row("3.2", "Gaine acier galvanisé Ø250", "92", "ml"),
      row("3.3", "Clapet coupe-feu", "12", "ens"),
      row("3.4", "Bouche autoréglable", "24", "u"),
      row("3.5", "Registre motorisé", "2", "u"),
      row("3.6", "Piège à son", "2", "u"),
      row(null, "Total lot CVC", null, null),
    ];
    const result = compareRows(tender, baseline);
    expect(
      result.differences.map((d) => [d.kind, d.ref, "changed" in d ? d.changed : undefined]),
    ).toEqual([
      ["row_quantity_changed", "n:3.2", ["quantity"]],
      ["row_quantity_changed", "n:3.3", ["unit"]],
      ["quantity_not_compared", "n:3.5", undefined],
      ["row_only_in_tender", "n:3.9", undefined],
      ["row_only_in_baseline", "n:3.6", undefined],
    ]);
    expect(result.counts).toEqual({
      rowsCompared: 7,
      rowsIdentical: 4,
      quantitiesNotCompared: 1,
      rowsDesignationDiffers: 0,
      rowsUnmatchedTender: 0,
      rowsUnmatchedBaseline: 0,
    });
  });

  it("matches rows that share a number by their designation, and counts what stays ambiguous", () => {
    const tender = [
      row("4", "Gaine Ø200", "10", "ml"),
      row("4", "Gaine Ø250", "20", "ml"),
      row(null, "Divers", "1", "ens"),
      row(null, "Divers", "2", "ens"),
    ];
    const baseline = [
      row("4", "Gaine Ø200", "10", "ml"),
      row("4", "Gaine Ø250", "25", "ml"),
      row("4", "Gaine Ø315", "5", "ml"),
      row(null, "Divers", "1", "ens"),
    ];
    const result = compareRows(tender, baseline);
    expect(result.differences.map((d) => [d.kind, d.ref.replace(/[0-9a-f]{32}$/, "#")])).toEqual([
      ["row_quantity_changed", "nd:4:#"],
      ["row_only_in_baseline", "nd:4:#"],
      // The "Divers" row that reads the same on both sides is the same row; the other is alone.
      ["row_only_in_tender", "d:#"],
    ]);
    // Two keys never collide: the mode and the number are part of each.
    expect(new Set(result.differences.map((d) => `${d.kind}|${d.ref}`)).size).toBe(3);
    expect(result.counts).toMatchObject({
      rowsCompared: 3,
      rowsIdentical: 2,
      rowsUnmatchedTender: 0,
      rowsUnmatchedBaseline: 0,
    });
    // The same designation twice on each side, with other quantities: nothing tells which row
    // answers which, and nothing is reported.
    const twice = compareRows(
      [row(null, "Divers", "1", "ens"), row(null, "Divers", "2", "ens")],
      [row(null, "Divers", "3", "ens"), row(null, "Divers", "4", "ens")],
    );
    expect(twice.differences).toEqual([]);
    expect(twice.counts).toMatchObject({ rowsUnmatchedTender: 2, rowsUnmatchedBaseline: 2 });
  });

  // The signed side is read back from the stored text of its rows ("designation — quantity
  // unit"): a row that reads the same on both sides is the same row, whatever that reading
  // makes of its tail or of the start of its designation.
  it("reports nothing for a row whose stored text is the same on both sides", () => {
    const written: [string | null, string, string | null, string | null][] = [
      ["3.1", "Mise en service", "PM", null],
      ["3.2", "Gaine souple", "12", "m lin."],
      ["3.3", "Lot 3 — CVC", null, null],
      ["3.5", "2 coudes à 90° Ø250", "4", "u"],
    ];
    const tender = written.map((w) => row(...w));
    const baseline = tender.map((r) => {
      const split = splitRowText(r.text);
      return {
        ...split,
        id: `b${r.id}`,
        text: r.text,
        article: leadingArticle(split.designation),
        articleFromText: true,
      };
    });
    const result = compareRows(tender, baseline);
    expect(result.differences).toEqual([]);
    expect(result.counts).toMatchObject({ rowsCompared: 4, rowsIdentical: 4 });
  });

  it("lists a row found by its number whose designation reads otherwise, as information", () => {
    const result = compareRows(
      [row("3.2", "Gaine acier Ø250", "85", "ml"), row("3.3", "Clapet coupe-feu", "12", "u")],
      [
        row("3.2", "Gaine inox Ø400 calorifugée", "85", "ml"),
        // The number repeated in front of the designation is not a difference.
        row("3.3", "3.3 Clapet coupe-feu", "14", "u"),
      ],
    );
    expect(result.differences.map((d) => [d.kind, d.ref])).toEqual([
      ["row_designation_differs", "n:3.2"],
      ["row_quantity_changed", "n:3.3"],
    ]);
    expect(result.counts).toMatchObject({
      rowsCompared: 2,
      rowsIdentical: 1,
      rowsDesignationDiffers: 1,
    });
  });

  it("does not match by designation two rows that carry different numbers", () => {
    const result = compareRows(
      [row("5.1", "Calorifuge", "10", "ml")],
      [row("5.2", "Calorifuge", "10", "ml")],
    );
    expect(result.differences.map((d) => [d.kind, d.ref])).toEqual([
      ["row_only_in_tender", "n:5.1"],
      ["row_only_in_baseline", "n:5.2"],
    ]);
  });

  it("says a quantity appeared or went, and reads no tolerance", () => {
    const result = compareRows(
      [row("1", "Pompe", null, "u"), row("2", "Vanne", "10", "u")],
      [row("1", "Pompe", "1", "u"), row("2", "Vanne", "10,001", "u")],
    );
    expect(result.differences.map((d) => d.kind)).toEqual([
      "row_quantity_changed",
      "row_quantity_changed",
    ]);
  });
});

describe("the pair the rules propose", () => {
  const candidate = (
    documentId: string,
    pieceKind: string,
    fileName: string,
    wp: string[] = [],
  ) => ({
    documentId,
    pieceKind,
    fileName,
    workPackageIds: wp,
  });
  const candidates = [
    candidate("d1", "cctp", "CCTP CVC indice B.docx", ["cvc"]),
    candidate("d2", "cctp", "CCTP Electricité indice B.docx", ["elec"]),
    candidate("d3", "dpgf", "DPGF CVC signé.xlsx"),
    candidate("d4", "drawing", "Plan niveau 2.pdf"),
  ];
  const piece = (pieceKind: string | null, fileName: string, wp: string[] = []) => ({
    pieceKind,
    fileName,
    workPackageIds: wp,
  });

  it("reads a title without its index, its extension or its accents", () => {
    expect([...titleWords("CCTP Électricité indice B signé.docx")]).toEqual([
      "cctp",
      "electricite",
    ]);
  });

  it("proposes the piece of the same kind with the closest title, or of the shared work package", () => {
    expect(proposePair(piece("cctp", "CCTP CVC indice A.docx"), candidates)).toBe("d1");
    expect(proposePair(piece("cctp", "Cahier des clauses.docx", ["elec"]), candidates)).toBe("d2");
    expect(proposePair(piece("dpgf", "DPGF CVC.xlsx"), candidates)).toBe("d3");
  });

  it("proposes nothing for another kind, a title that shares no word, or two level candidates", () => {
    expect(proposePair(piece("ccap", "CCAP.docx"), candidates)).toBeNull();
    expect(proposePair(piece("drawing", "Coupe CTA.pdf"), candidates)).toBeNull();
    expect(proposePair(piece("cctp", "CCTP indice A.docx"), candidates)).toBeNull();
    expect(proposePair(piece(null, "CCTP CVC.docx"), candidates)).toBeNull();
  });
});
