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
    expect(compareQuantities(q(null, "u"), q("2", "u"))).toBe("unread");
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
});
