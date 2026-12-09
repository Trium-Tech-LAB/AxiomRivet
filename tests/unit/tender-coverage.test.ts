import { describe, expect, it } from "vitest";
import {
  compareCoverage,
  compareQuantities,
  type PricingRow,
  type ReferenceArticle,
  type ReferenceRow,
} from "@/lib/tender/coverage";

// R88: the pricing coverage of one work package. Pure; no model, no engine, no price: a row of
// the pricing study only says whether its price cell was filled, empty, a mention or unread.

let next = 0;
const text = (designation: string, quantity: string | null, unit: string | null) =>
  [designation, [quantity, unit].filter(Boolean).join(" ")].filter(Boolean).join(" — ");
const dpgf = (
  article: string | null,
  designation: string,
  quantity: string | null = null,
  unit: string | null = null,
  documentId = "dpgf",
): ReferenceRow => ({
  id: `d${next++}`,
  documentId,
  text: text(designation, quantity, unit),
  article,
  designation,
  quantity,
  unit,
});
const article = (
  number: string | null,
  title: string,
  body = "",
  documentId = "cctp",
): ReferenceArticle => ({
  id: `a${next++}`,
  documentId,
  article: number,
  title,
  text: `${title}\n${body}`,
});
const priced = (
  number: string | null,
  designation: string,
  quantity: string | null,
  unit: string | null,
  priceState: PricingRow["priceState"],
  priceMention: string | null = null,
  pieceId = "study",
): PricingRow => ({
  id: `p${next++}`,
  pieceId,
  text: text(designation, quantity, unit),
  article: number,
  designation,
  quantity,
  unit,
  priceState,
  priceMention,
});
const measured = (designation: string, quantity: string | null, unit: string | null) =>
  priced(null, designation, quantity, unit, null, null, "takeoff");

describe("two written quantities", () => {
  it("compares exactly, across the units of one kind, and never across kinds", () => {
    const q = (quantity: string | null, unit: string | null) => ({ quantity, unit });
    expect(compareQuantities(q("85", "ml"), q("85,0", "m"))).toBe("same");
    expect(compareQuantities(q("85", "ml"), q("92", "ML"))).toBe("differs");
    expect(compareQuantities(q("1500", "mm"), q("1,5", "m"))).toBe("same");
    expect(compareQuantities(q("1", "ens"), q("1", "Ft"))).toBe("same");
    expect(compareQuantities(q("6", "m²"), q("6", "m2"))).toBe("same");
    // No tolerance.
    expect(compareQuantities(q("10", "u"), q("10,001", "u"))).toBe("differs");
    // Units of two kinds, or a unit the list does not know and that is written otherwise.
    expect(compareQuantities(q("6", "m2"), q("4", "u"))).toBe("units");
    expect(compareQuantities(q("6", "m2"), q("6", "u"))).toBe("units");
    expect(compareQuantities(q("2", "palettes"), q("2", "u"))).toBe("units");
    expect(compareQuantities(q("2", "palettes"), q("3", "Palettes"))).toBe("differs");
    // Not one written number, or a quantity on one side only.
    expect(compareQuantities(q("env. 2", "u"), q("2", "u"))).toBe("unread");
    expect(compareQuantities(q(null, "u"), q("2", "u"))).toBe("oneSide");
    expect(compareQuantities(q(null, "u"), q(null, null))).toBe("none");
  });
});

describe("the pricing coverage of a work package", () => {
  const reference = [
    dpgf("3", "VENTILATION"),
    dpgf("3.1", "Centrale de traitement d'air", "1", "u"),
    dpgf("3.2", "Gaine acier galvanisé Ø250", "92", "ml"),
    dpgf("3.3", "Clapet coupe-feu", "12", "u"),
    dpgf("3.5", "Calorifuge", "1", "ens"),
    dpgf("3.6", "Piège à son", "2", "u"),
    dpgf("3.7", "Registre motorisé", "2", "u"),
    dpgf("3.8", "Grilles extérieures", "6", "m2"),
    dpgf(null, "Total lot CVC"),
  ];
  const study = [
    priced("3", "VENTILATION", null, null, "empty"),
    priced("3.1", "Centrale de traitement d'air", "1", "u", "filled"),
    priced("3.2", "Gaine acier galvanisé Ø250", "85", "ml", "filled"),
    priced("3.3", "Clapet coupe-feu", "12", "u", "empty"),
    priced("3.5", "Calorifuge", "1", "ens", "mention", "PM"),
    priced("3.6", "Piège à son", "env. 2", "u", "unread"),
    priced("3.8", "Grilles extérieures", "4", "u", "filled"),
    priced("9.1", "Variante acoustique", "1", "ens", "filled"),
    priced(null, "Frais de chantier", "1", "ens", "filled"),
  ];
  const result = compareCoverage({
    cctp: [],
    dpgf: reference,
    pricing: study,
    takeoff: [
      measured("Gaine acier galvanisé Ø250", "85", "ml"),
      measured("Clapet coupe-feu", "12", "u"),
    ],
  });
  const of = (kind: string) => result.findings.filter((f) => f.kind === kind);

  it("finds the article no pricing row carries, and no other", () => {
    expect(of("article_without_pricing_line").map((f) => f.ref)).toEqual(["n:3.7"]);
  });

  it("tells an empty price from a mention, and counts a price it could not read", () => {
    expect(of("pricing_line_without_price").map((f) => f.ref)).toEqual(["n:3.3"]);
    expect(of("pricing_line_with_mention").map((f) => f.ref)).toEqual(["n:3.5"]);
    // The chapter title has rows under it: its empty price is not a gap.
    expect(result.counts.pricesUnread).toBe(1);
  });

  it("lists a pricing row no article carries, as information", () => {
    expect(of("pricing_line_without_article").map((f) => f.ref)).toEqual(["n:9.1"]);
  });

  it("sets the quantities side by side: different, of another unit kind, not read", () => {
    expect(
      of("quantity_differs").map((f) => ("tender" in f ? [f.ref, f.tender.pieceId] : [])),
    ).toEqual([
      ["n:3.2", "study"],
      // The take-off carries no number: found by its designation.
      [expect.stringMatching(/^d:[0-9a-f]{32}$/), "takeoff"],
    ]);
    expect(of("quantity_units_differ").map((f) => f.ref)).toEqual(["n:3.8"]);
    expect(of("pricing_quantity_not_compared").map((f) => f.ref)).toEqual(["n:3.6"]);
    expect(result.counts).toMatchObject({ quantitiesCompared: 8, quantitiesIdentical: 4 });
  });

  it("counts what carries no number", () => {
    expect(result.counts).toMatchObject({
      referenceRows: 9,
      rowsWithoutNumber: 1,
      pricingRows: 9,
      pricingRowsWithoutNumber: 1,
      takeoffRows: 2,
      groupsWithoutPricing: 0,
      pricingWithoutNumbers: 0,
    });
  });
});

describe("what is counted and never reported", () => {
  it("counts a general article, and reports the article beside it", () => {
    const result = compareCoverage({
      cctp: [
        article("3", "Ventilation"),
        article("3.1", "Généralités", "Les ouvrages suivent les règles de l'art."),
        article("3.2", "Gaines", "Les gaines sont en acier galvanisé."),
        article("3.3", "Clapets", "Un clapet est posé à chaque traversée."),
        article(null, "Préambule"),
      ],
      dpgf: [],
      pricing: [priced("3.2", "Gaines", "85", "ml", "filled")],
      takeoff: [],
    });
    expect(result.findings.map((f) => [f.kind, f.ref])).toEqual([
      ["article_without_pricing_line", "n:3.3"],
    ]);
    expect(result.counts).toMatchObject({
      leafArticles: 3,
      generalArticles: 1,
      articlesWithoutNumber: 1,
    });
  });

  it("reports no article against a pricing study without any number", () => {
    const result = compareCoverage({
      cctp: [article("3.2", "Gaines")],
      dpgf: [dpgf("3.1", "Centrale", "1", "u"), dpgf("3.2", "Gaine", "92", "ml")],
      pricing: [
        priced(null, "Centrale", "1", "u", "filled"),
        priced(null, "Gaine", "85", "ml", "empty"),
      ],
      takeoff: [],
    });
    // The quantities are still set side by side, by designation.
    expect(result.findings.map((f) => f.kind)).toEqual(["quantity_differs"]);
    expect(result.counts).toMatchObject({
      pricingWithoutNumbers: 1,
      pricingRowsWithoutNumber: 2,
      articlesOtherNumbering: 0,
    });
  });

  it("counts the articles of a piece numbered otherwise than the pricing study", () => {
    const result = compareCoverage({
      // The CCTP is numbered by chapter, the DPGF and the pricing study by row.
      cctp: [article("2.1", "Gaines"), article("2.2", "Clapets")],
      dpgf: [dpgf("3.1", "Centrale", "1", "u"), dpgf("3.2", "Gaine", "92", "ml")],
      pricing: [priced("3.1", "Centrale", "1", "u", "filled")],
      takeoff: [],
    });
    expect(result.findings.map((f) => [f.kind, f.ref])).toEqual([
      ["article_without_pricing_line", "n:3.2"],
    ]);
    expect(result.counts.articlesOtherNumbering).toBe(2);
  });

  it("says nothing of the articles when the work package has no pricing study", () => {
    const result = compareCoverage({
      cctp: [article("3.2", "Gaines")],
      dpgf: [dpgf("3.2", "Gaine", "92", "ml")],
      pricing: [],
      takeoff: [measured("Gaine", "92", "ml")],
    });
    expect(result.findings).toEqual([]);
    expect(result.counts).toMatchObject({ groupsWithoutPricing: 1, quantitiesIdentical: 1 });
  });

  it("takes a coarser pricing row for the article only when its price is not empty", () => {
    const run = (state: PricingRow["priceState"]) =>
      compareCoverage({
        cctp: [],
        dpgf: [dpgf("3.2.1", "Gaine Ø250", "40", "ml"), dpgf("3.2.2", "Gaine Ø315", "45", "ml")],
        pricing: [priced("3.2", "Gaines", "85", "ml", state)],
        takeoff: [],
      }).findings.map((f) => [f.kind, f.ref]);
    expect(run("filled")).toEqual([]);
    expect(run("empty")).toEqual([
      ["article_without_pricing_line", "n:3.2.1"],
      ["article_without_pricing_line", "n:3.2.2"],
      ["pricing_line_without_price", "n:3.2"],
    ]);
  });

  it("guesses nothing between rows that share a number or a designation", () => {
    const result = compareCoverage({
      cctp: [],
      dpgf: [dpgf("4", "Divers", "1", "ens"), dpgf("4", "Divers", "2", "ens")],
      pricing: [
        priced("4", "Divers", "3", "ens", "filled"),
        priced("4", "Divers", "4", "ens", "empty"),
      ],
      takeoff: [],
    });
    expect(result.findings).toEqual([]);
    expect(result.counts.rowsAmbiguous).toBe(2);
  });

  it("takes one coinciding chapter number for no shared numbering", () => {
    // The estimator's own flat breakdown, 1 to 6, against articles numbered by chapter.
    const result = compareCoverage({
      cctp: ["1.1", "2.1", "2.2", "3.1", "7.1", "8.3"].map((n) => article(n, `Ouvrage ${n}`)),
      dpgf: [],
      pricing: ["1", "2", "3", "4", "5", "6"].map((n) =>
        priced(n, `Poste ${n}`, "1", "ens", "filled"),
      ),
      takeoff: [],
    });
    expect(result.findings).toEqual([]);
    expect(result.counts).toMatchObject({
      articlesOtherNumbering: 6,
      pricingRowsOtherNumbering: 6,
      pricingRowsMatched: 0,
    });
  });

  it("follows a piece only when half of its numbers are shared, and says so by a count", () => {
    const rows = ["1.1", "1.2", "1.3", "1.4", "1.5", "1.6"].map((n) =>
      dpgf(n, `Ouvrage ${n}`, "1", "u"),
    );
    const run = (numbers: string[]) =>
      compareCoverage({
        cctp: [],
        dpgf: rows,
        pricing: numbers.map((n) => priced(n, `Poste ${n}`, "1", "u", "filled")),
        takeoff: [],
      });
    // Two numbers of six: the study numbers otherwise, or prices little of the piece.
    const few = run(["1.1", "1.2"]);
    expect(few.findings).toEqual([]);
    expect(few.counts).toMatchObject({ articlesOtherNumbering: 6, quantitiesCompared: 0 });
    // Three of six: the three others are reported.
    const half = run(["1.1", "1.2", "1.3"]);
    expect(half.findings.map((f) => [f.kind, f.ref])).toEqual([
      ["article_without_pricing_line", "n:1.4"],
      ["article_without_pricing_line", "n:1.5"],
      ["article_without_pricing_line", "n:1.6"],
    ]);
    expect(half.counts).toMatchObject({
      articlesOtherNumbering: 0,
      quantitiesIdentical: 3,
      pricingRows: 3,
      pricingRowsMatched: 3,
    });
  });

  it("takes a subtotal above the study's own rows for no price of the rows it lacks", () => {
    const run = (state: PricingRow["priceState"]) =>
      compareCoverage({
        cctp: [],
        dpgf: [
          dpgf("3.1", "Centrale", "1", "u"),
          dpgf("3.2", "Gaine", "92", "ml"),
          dpgf("3.3", "Clapet", "12", "u"),
        ],
        pricing: [
          priced("3", "VENTILATION", null, null, state),
          priced("3.1", "Centrale", "1", "u", state),
          priced("3.2", "Gaine", "92", "ml", state),
        ],
        takeoff: [],
      }).findings.map((f) => [f.kind, f.ref]);
    // Whatever the chapter row holds: a subtotal, nothing, or a price column nobody mapped.
    for (const state of ["filled", "unread", null] as const)
      expect(run(state)).toEqual([["article_without_pricing_line", "n:3.3"]]);
  });

  it("reads each pricing study by itself when a work package holds two", () => {
    const study = (pieceId: string, state: PricingRow["priceState"]) => [
      priced("3.1", "Centrale", "1", "u", "filled", null, pieceId),
      priced("3.2", "Gaine", "92", "ml", state, null, pieceId),
    ];
    const result = compareCoverage({
      cctp: [],
      dpgf: [dpgf("3.1", "Centrale", "1", "u"), dpgf("3.2", "Gaine", "92", "ml")],
      pricing: [...study("first", "empty"), ...study("second", "filled")],
      takeoff: [],
    });
    expect(result.findings.map((f) => [f.kind, f.ref, "tender" in f && f.tender.pieceId])).toEqual([
      ["pricing_line_without_price", "n:3.2", "first"],
    ]);
    expect(result.counts).toMatchObject({ rowsAmbiguous: 0, quantitiesIdentical: 4 });
  });

  it("reads the numbering of each study by itself, never through another study", () => {
    // A study numbered like the signed bill, and the estimator's own breakdown whose 1.1 is
    // something else: the breakdown reports nothing and compares no quantity by number.
    const signed = [
      dpgf("1.1", "Ventilateur", "2", "u"),
      dpgf("1.2", "Gaine", "40", "ml"),
      dpgf("1.3", "Grille", "6", "u"),
      dpgf("1.4", "Clapet", "3", "u"),
    ];
    const following = signed.map((r) =>
      priced(r.article, r.designation, r.quantity, r.unit, "filled", null, "following"),
    );
    const own = [
      priced("1.1", "Ingénierie", "5", "j", "filled", null, "own"),
      priced("4.1", "Essais", "1", "ens", "filled", null, "own"),
      priced("4.2", "DOE", "1", "ens", "filled", null, "own"),
    ];
    const alone = compareCoverage({ cctp: [], dpgf: signed, pricing: own, takeoff: [] });
    const both = compareCoverage({
      cctp: [],
      dpgf: signed,
      pricing: [...following, ...own],
      takeoff: [],
    });
    const ofOwn = (r: typeof both) =>
      r.findings.filter((f) => "tender" in f && f.tender.pieceId === "own");
    expect(ofOwn(alone)).toEqual([]);
    expect(ofOwn(both)).toEqual([]);
    expect(both.counts.pricingRowsOtherNumbering).toBe(3);
    expect(both.counts.quantitiesIdentical).toBe(4);
  });

  it("never lets the estimator's own breakdown carry a signed article it shares a number with", () => {
    // The following study leaves 1.4 out; the breakdown's 1.4 is something else.
    const signed = [
      dpgf("1.1", "Ventilateur", "2", "u"),
      dpgf("1.2", "Gaine", "40", "ml"),
      dpgf("1.3", "Grille", "6", "u"),
      dpgf("1.4", "Clapet", "3", "u"),
    ];
    const following = signed
      .slice(0, 3)
      .map((r) =>
        priced(r.article, r.designation, r.quantity, r.unit, "filled", null, "following"),
      );
    const own = [
      priced("1.4", "Ingénierie", "5", "j", "filled", null, "own"),
      priced("4.1", "Essais", "1", "ens", "filled", null, "own"),
      priced("4.2", "DOE", "1", "ens", "filled", null, "own"),
      priced("4.3", "Formation", "1", "ens", "filled", null, "own"),
    ];
    const result = compareCoverage({
      cctp: [],
      dpgf: signed,
      pricing: [...following, ...own],
      takeoff: [],
    });
    expect(
      result.findings.filter((f) => f.kind === "article_without_pricing_line").map((f) => f.ref),
    ).toEqual(["n:1.4"]);
  });

  it("does not call missing a signed row whose designation opens with a count", () => {
    const result = compareCoverage({
      cctp: [],
      dpgf: [
        dpgf("3.1", "3.1 Centrale", "1", "u"),
        dpgf("3.2", "3.2 Gaine", "92", "ml"),
        // No number of its own: the count that opens the designation is read as one.
        dpgf("2", "2 ventilateurs de désenfumage", "2", "u"),
      ],
      pricing: [
        priced("3.1", "Centrale", "1", "u", "filled"),
        priced("3.2", "Gaine", "92", "ml", "filled"),
        priced("3.3", "2 ventilateurs de désenfumage", "2", "u", "filled"),
      ],
      takeoff: [],
    });
    expect(result.findings.filter((f) => f.kind === "article_without_pricing_line")).toEqual([]);
  });

  it("counts a row of general provisions of the signed bill, and each piece's own articles", () => {
    const result = compareCoverage({
      cctp: [
        article("3.1", "Centrale", "", "cctp-a"),
        article("3.2", "Gaines", "", "cctp-a"),
        article("3.1", "Centrale", "", "cctp-b"),
        article("3.4", "Clapets", "", "cctp-b"),
      ],
      dpgf: [
        dpgf("1", "1 Généralités"),
        dpgf("3.1", "3.1 Centrale", "1", "u"),
        dpgf("3.2", "3.2 Gaine", "92", "ml"),
      ],
      pricing: [
        priced("3.1", "Centrale", "1", "u", "filled"),
        priced("3.2", "Gaine", "92", "ml", "filled"),
      ],
      takeoff: [],
    });
    // The second specification shares half of its numbers: its own 3.4 is reported.
    expect(result.findings.map((f) => [f.kind, f.ref])).toEqual([
      ["article_without_pricing_line", "n:3.4"],
    ]);
    expect(result.counts.generalArticles).toBe(1);
  });

  it("counts a quantity written on one side only, and matches no row by a coinciding number", () => {
    const result = compareCoverage({
      cctp: [],
      dpgf: [
        dpgf("1.1", "1.1 Centrale", null, "u"),
        dpgf("1.2", "1.2 Gaine", "92", "ml"),
        dpgf("2.1", "2.1 Clapet", "12", "u"),
        dpgf("2.2", "2.2 Bouche", "24", "u"),
        dpgf("2.3", "2.3 Grille", "6", "u"),
      ],
      // The estimator's own breakdown: 1.1 is another row there.
      pricing: [
        priced("1.1", "Etudes", "3", "ens", "filled"),
        priced("4.1", "Centrale", "1", "u", "filled"),
        priced("4.2", "Gaine", "85", "ml", "filled"),
      ],
      takeoff: [],
    });
    expect(result.findings.map((f) => [f.kind, f.ref.slice(0, 2)])).toEqual([
      ["quantity_differs", "d:"],
    ]);
    expect(result.counts).toMatchObject({
      quantitiesOneSide: 1,
      quantitiesCompared: 1,
      articlesOtherNumbering: 5,
      pricingRowsOtherNumbering: 3,
      pricingRowsMatched: 0,
    });
  });
});
