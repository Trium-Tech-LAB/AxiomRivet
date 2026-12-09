import { describe, expect, it } from "vitest";
import {
  COMMON,
  handoverSheet,
  kindLeaves,
  PAIR_STATES,
  packagesOf,
  questionLine,
  type RegisterSource,
} from "@/lib/tender/register";

// R89: what the server works out for the tender register without the database: the work packages
// of a finding, what of a question may leave the tool, and the handover sheet's lists.

const baseline = (passage: string | null, name = "DPGF signé.xlsx"): RegisterSource => ({
  side: "baseline",
  name,
  passage,
  submitted: false,
});
const tender = (passage: string | null, submitted: boolean): RegisterSource => ({
  side: "tender",
  name: "Etude de prix.xlsx",
  passage,
  submitted,
});

describe("the work packages of a finding", () => {
  const pieces = new Map([["p1", ["A", "B"]]]);
  const documents = new Map([["d1", ["C"]]]);
  it("takes its own, else its tender piece's, else its signed piece's, else none", () => {
    const of = (workPackageId: string | null, pieceId: string | null, documentId: string | null) =>
      packagesOf({ workPackageId, pieceId, documentId }, pieces, documents);
    expect(of("Z", "p1", "d1")).toEqual(["Z"]);
    expect(of(null, "p1", "d1")).toEqual(["A", "B"]);
    expect(of(null, "p2", "d1")).toEqual(["C"]);
    expect(of(null, null, "d1")).toEqual(["C"]);
    expect(of(null, "p2", null)).toEqual([]);
  });
});

describe("what of a question leaves", () => {
  const detail = {
    article: "3.2",
    tender_quantity: "85",
    tender_unit: "ml",
    baseline_quantity: "92",
    baseline_unit: "ml",
    mention: "PM",
    tender_index: "A",
    baseline_index: "B",
  };

  it("is nothing when every source is internal", () => {
    expect(questionLine(detail, [tender("3.2 Gaine 85 ml", false)])).toBeNull();
    expect(questionLine(detail, [])).toBeNull();
  });

  it("is the signed side alone while the tender piece is internal", () => {
    const line = questionLine(detail, [
      tender("3.2 Gaine acier 85 ml 12 345,00", false),
      baseline("3.2 Gaine acier 92 ml"),
    ]);
    expect(line).toEqual({
      tenderLeaves: false,
      // The signed passage that leaves opens with the number.
      article: "3.2",
      baselineWritten: "92 ml",
      tenderWritten: "",
      baselineIndex: "B",
      tenderIndex: "",
      sources: [{ name: "DPGF signé.xlsx", passage: "3.2 Gaine acier 92 ml" }],
    });
    expect(JSON.stringify(line)).not.toMatch(/85|12 345|Etude de prix|PM/);
  });

  it("keeps a number of the tender side that no signed passage holds", () => {
    // The pricing row's own number, under a coarser article of the signed piece.
    const coarser = questionLine({ article: "3.2.1" }, [
      tender("3.2.1 Gaine", false),
      baseline("3.2 Gaines"),
    ]);
    expect(coarser?.article).toBe("");
    // Not a part of another number either, nor a number inside a word.
    for (const passage of ["13.2 Gaines", "3.21 Gaines", "3.2.4 Gaines", "A3.2 Gaines"])
      expect(
        questionLine({ article: "3.2" }, [tender("x", false), baseline(passage)])?.article,
      ).toBe("");
    // Nor a number met further in the text: a reference, a quantity, a diameter.
    for (const passage of ["Voir 3.2", "(3.2) Gaines", "Gaine de 3.2 m", "Particle 3.2 Gaines"])
      expect(
        questionLine({ article: "3.2" }, [tender("x", false), baseline(passage)])?.article,
      ).toBe("");
    for (const passage of [
      "3.2 Gaines",
      "  3.2. Gaines",
      "Article 3.2. Gaines",
      "Art. 3.2 : gaines",
    ])
      expect(
        questionLine({ article: "3.2" }, [tender("x", false), baseline(passage)])?.article,
      ).toBe("3.2");
    // A whole piece cited without a passage holds no number.
    expect(questionLine({ article: "3.2" }, [tender("x", false), baseline(null)])?.article).toBe(
      "",
    );
  });

  it("lets the tender side leave once every tender source is recorded as submitted", () => {
    const line = questionLine(detail, [tender("3.2 Gaine 85 ml", true), baseline("Gaine 92 ml")]);
    expect(line).toMatchObject({ article: "3.2", tenderWritten: "85 ml", tenderIndex: "A" });
    expect(line?.sources).toHaveLength(2);
    // One internal source among them holds the values back, and its own passage.
    const mixed = questionLine(detail, [
      tender("3.2 Gaine 85 ml", true),
      tender("Note interne", false),
      baseline("Gaine 92 ml"),
    ]);
    expect(mixed).toMatchObject({ article: "", tenderWritten: "", tenderIndex: "" });
    expect(mixed?.sources.map((s) => s.passage)).toEqual(["3.2 Gaine 85 ml", "Gaine 92 ml"]);
  });

  it("carries the article of a finding the signed side alone cites", () => {
    expect(questionLine({ article: "4.1" }, [baseline(null)])?.article).toBe("4.1");
  });

  it("names a kind of the pricing coverage only with the tender side", () => {
    const internal = questionLine(detail, [tender("3.2 Gaine", false), baseline("3.2 Gaine")]);
    const submitted = questionLine(detail, [tender("3.2 Gaine", true), baseline("3.2 Gaine")]);
    const signedOnly = questionLine(detail, [baseline("3.2 Gaine")]);
    if (!internal || !submitted || !signedOnly) throw new Error("a line was expected");
    // What the pricing study holds, or does not hold, is internal like the study.
    expect(kindLeaves("pricing_coverage", internal)).toBe(false);
    expect(kindLeaves("pricing_coverage", signedOnly)).toBe(false);
    expect(kindLeaves("pricing_coverage", submitted)).toBe(true);
    // A difference between the documents as priced and as signed: the client wrote both.
    expect(kindLeaves("documents_as_priced", internal)).toBe(true);
    expect(kindLeaves("documents_as_priced", signedOnly)).toBe(true);
  });
});

describe("the handover sheet", () => {
  const sheet = handoverSheet({
    workPackages: [
      { id: "A", code: "CVC" },
      { id: "B", code: "PLB" },
      { id: "C", code: "ELEC" },
    ],
    pieces: [
      {
        id: "p1",
        fileName: "CCTP.docx",
        kind: "tender_document",
        standing: "internal",
        workPackageIds: ["A"],
      },
      {
        id: "p2",
        fileName: "Mémoire.docx",
        kind: "technical_memo",
        standing: "submitted",
        workPackageIds: [],
      },
      {
        id: "p3",
        fileName: "Etude.xlsx",
        kind: "pricing_study",
        standing: null,
        workPackageIds: ["A", "B"],
      },
      // A work package that no longer exists: listed under what is common, never lost.
      {
        id: "p4",
        fileName: "Devis.pdf",
        kind: "supplier_quote",
        standing: "internal",
        workPackageIds: ["gone"],
      },
    ],
    pairs: [
      {
        state: "different",
        tender: "CCTP.docx",
        baseline: "CCTP signé.docx",
        workPackageIds: ["A"],
      },
      { state: "only_in_baseline", tender: null, baseline: "CCAP.docx", workPackageIds: [] },
    ],
    watchPoints: [
      { id: "f1", kind: "quantity_differs", article: "3.2", note: "n", workPackageIds: ["B"] },
    ],
    questions: [
      { id: "f2", kind: "article_changed", article: "2.1", note: null, workPackageIds: ["A", "B"] },
    ],
  });
  const group = (id: string) => sheet.find((g) => g.workPackageId === id);

  it("lists under each work package what belongs to it, and under each of two what concerns both", () => {
    expect(sheet.map((g) => g.workPackageId)).toEqual(["A", "B", COMMON]);
    expect(group("A")?.pieces.map((p) => p.id)).toEqual(["p1", "p3"]);
    expect(group("B")?.pieces.map((p) => p.id)).toEqual(["p3"]);
    expect(group("A")?.questions.map((f) => f.id)).toEqual(["f2"]);
    expect(group("B")?.questions.map((f) => f.id)).toEqual(["f2"]);
    expect(group("B")?.watchPoints.map((f) => f.id)).toEqual(["f1"]);
    expect(group("A")?.pairs.different).toHaveLength(1);
  });

  it("lists under what is common what belongs to no work package, and leaves out an empty group", () => {
    expect(group(COMMON)?.pieces.map((p) => p.id)).toEqual(["p2", "p4"]);
    expect(group(COMMON)?.pairs.only_in_baseline).toHaveLength(1);
    expect(group("C")).toBeUndefined();
  });

  it("loses nothing and holds every state, even with nothing to list", () => {
    for (const g of sheet) expect(Object.keys(g.pairs)).toEqual([...PAIR_STATES]);
    const ids = new Set(sheet.flatMap((g) => g.pieces.map((p) => p.id)));
    expect(ids).toEqual(new Set(["p1", "p2", "p3", "p4"]));
    expect(sheet.flatMap((g) => PAIR_STATES.flatMap((s) => g.pairs[s]))).toHaveLength(2);
  });
});
