import { describe, expect, it } from "vitest";
import { verdictHeaders } from "@/lib/approval-form/approval-form.server";
import {
  approvalMappingSchema,
  type ComparedRow,
  headerCellInLines,
  isLineRow,
  lineVerdictWords,
  proposedLine,
  storedTemplateSchema,
} from "@/lib/approval-form/form";

// R101: the lines proposed from a datasheet comparison, the mapping of the project manager's
// form, and the verdict words of a person's line. Fabricated values.

const row = (extra: Partial<ComparedRow> = {}): ComparedRow => ({
  id: "r1",
  kind: "pair",
  passage: "Débit nominal : 12 000 m3/h",
  value: "12 000",
  unit: "m3/h",
  requirement_passage: "Le débit soufflé sera de 12 000 m3/h.",
  stale: false,
  requirement_version: {
    fragment_id: "f1",
    text: "Débit soufflé de 12 000 m3/h",
    passage: "Le débit soufflé sera de 12 000 m3/h.",
  },
  ...extra,
});

const mapping = {
  sheet: "Demande",
  headerCells: { designation: "B2" },
  columns: { article: "A", required: "B", proposed: "C", difference: "D" },
  firstRow: 6,
  lastRow: 12,
};

describe("R101 the proposed lines", () => {
  it("cites the article and the passages, with no wording of the tool", () => {
    expect(proposedLine(row(), "3.2.1")).toEqual({
      article: "3.2.1\nLe débit soufflé sera de 12 000 m3/h.",
      required: "Débit soufflé de 12 000 m3/h",
      proposed: "12 000 m3/h\nDébit nominal : 12 000 m3/h",
      difference: "",
    });
    // A requirement no characteristic answers: nothing proposed on the datasheet's side.
    expect(
      proposedLine(row({ kind: "no_characteristic", passage: null, value: null, unit: null }), null)
        .proposed,
    ).toBe("");
  });

  it("takes a requirement still in force only, never a characteristic without one", () => {
    expect(isLineRow(row())).toBe(true);
    expect(isLineRow(row({ stale: true }))).toBe(false);
    expect(isLineRow(row({ kind: "no_requirement", requirement_version: null }))).toBe(false);
  });
});

describe("R101 the verdict words of a line", () => {
  it("refuses a verdict word the person wrote, in either language", () => {
    expect(lineVerdictWords({ difference: "Matériel conforme." }, row())).not.toEqual([]);
    expect(lineVerdictWords({ difference: "The unit is compliant." }, row())).not.toEqual([]);
    // The contract article the proposal names, a section title read from the stored fragment.
    const article = { article: "Matériel conforme aux plans" };
    expect(lineVerdictWords(article, row())).not.toEqual([]);
    expect(lineVerdictWords(article, row(), "Matériel conforme aux plans")).toEqual([]);
    expect(lineVerdictWords({ difference: "Débit inférieur de 500 m3/h." }, row())).toEqual([]);
  });

  it("exempts the text of the requirement a person validated", () => {
    const required = "Matériels conformes à FAB-STD-1";
    const validated = row({
      requirement_version: { fragment_id: "f1", text: required, passage: "Passage." },
    });
    expect(lineVerdictWords({ required }, validated)).toEqual([]);
  });

  it("exempts a validated requirement one of whose lines is also the cited passage", () => {
    const passage = "Les matériels seront conformes à FAB-STD-1.";
    const r = row({
      requirement_passage: passage,
      requirement_version: {
        fragment_id: "f1",
        text: `${passage}\nIls seront conformes aux plans.`,
        passage,
      },
    });
    expect(lineVerdictWords({ required: proposedLine(r, null).required }, r)).toEqual([]);
  });

  it("exempts the passages the row cites, and only those", () => {
    const quoted = "Les matériels seront conformes à la norme FAB-STD-1.";
    const cited = row({ requirement_passage: quoted });
    expect(lineVerdictWords({ article: `3.2\n${quoted}` }, cited)).toEqual([]);
    expect(lineVerdictWords({ difference: "Conforme." }, cited)).not.toEqual([]);
    // A verdict word lifted out of a cited passage is the person's own.
    expect(lineVerdictWords({ difference: "Matériel « conforme »." }, cited)).not.toEqual([]);
    expect(lineVerdictWords({ article: `3.2\nMatériel « conformes ».` }, cited)).not.toEqual([]);
    // A line that is a cited passage only part of: the person's own words.
    expect(lineVerdictWords({ article: "seront conformes" }, cited)).not.toEqual([]);
  });

  it("finds a column whose header asks for a verdict", () => {
    expect(verdictHeaders({ difference: "Conformité" })).not.toEqual([]);
    expect(verdictHeaders({ difference: "Compliance" })).not.toEqual([]);
    expect(verdictHeaders({ difference: "Écart" })).toEqual([]);
    // A column or a cell that asks for the project manager's opinion, in either language.
    expect(verdictHeaders({ difference: "Avis du maître d'œuvre" })).not.toEqual([]);
    expect(verdictHeaders(["Visa MOE"])).not.toEqual([]);
    expect(verdictHeaders(["Approval status"])).not.toEqual([]);
    expect(verdictHeaders(["Décision"])).not.toEqual([]);
    expect(verdictHeaders(["Caractéristique demandée", "Désignation", "Marque et modèle"])).toEqual(
      [],
    );
  });
});

describe("R101 the mapping of the form", () => {
  it("bounds the line area and maps each column once", () => {
    expect(approvalMappingSchema.safeParse(mapping).success).toBe(true);
    expect(approvalMappingSchema.safeParse({ ...mapping, lastRow: 5 }).success).toBe(false);
    expect(approvalMappingSchema.safeParse({ ...mapping, lastRow: 2000 }).success).toBe(false);
    expect(
      approvalMappingSchema.safeParse({
        ...mapping,
        columns: { ...mapping.columns, difference: "A" },
      }).success,
    ).toBe(false);
  });

  it("reads back a stored mapping that leaves optional cells and columns out", () => {
    const stored = {
      sheet: "Demande",
      header_cells: { designation: { cell: "B2" } },
      columns: {
        article: { column: "A", header: "Article" },
        required: { column: "B", header: "Exigence" },
        proposed: { column: "C", header: "Proposé" },
      },
      first_row: 6,
      last_row: 12,
    };
    expect(storedTemplateSchema.safeParse(stored).success).toBe(true);
  });

  it("refuses a header cell inside the line area or on its header row", () => {
    const parse = (cell: string) =>
      approvalMappingSchema.parse({ ...mapping, headerCells: { designation: cell } });
    expect(headerCellInLines(parse("B2"))).toBe(false);
    expect(headerCellInLines(parse("B5"))).toBe(true);
    expect(headerCellInLines(parse("C9"))).toBe(true);
    expect(headerCellInLines(parse("E9"))).toBe(false);
    expect(headerCellInLines(parse("B13"))).toBe(false);
  });
});
