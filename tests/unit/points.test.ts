import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { en } from "@/i18n/en";
import { fr } from "@/i18n/fr";
import { POINTS_LISTS as FEEDBACK_POINTS_LISTS } from "@/lib/feedback/values";
import {
  type LineIn,
  type ListIn,
  POINTS_LISTS,
  type RowIn,
  reconcilePoints,
} from "@/lib/points/reconcile";
import { pointsColumn, readPointsList, rowText, sheetRows } from "@/lib/points/sheet";

// R100, part 2: the points list read one fragment per row, its tag column read by a mapping, and
// set against the equipment list. Fabricated inputs.

const pattern = {
  prefixes: ["CTA", "VEX", "DSF"],
  separators: ["-", " "],
  digitsMin: 2,
  digitsMax: 2,
  suffixLetters: 0,
};

async function workbook() {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Points");
  sheet.addRow(["Repère", "Libellé"]);
  sheet.addRow(["CTA-01", "Centrale"]);
  sheet.addRow([]);
  sheet.addRow([null, "Sans repère"]);
  sheet.addRow([{ error: "#N/A" }, "Erreur"]);
  sheet.addRow(["VEX 02", "Fusion"]);
  sheet.mergeCells("A7:B7");
  sheet.getCell("A7").value = "DSF-03";
  return new Uint8Array(await book.xlsx.writeBuffer());
}

describe("R100 points list reading", () => {
  it("imports one fragment per row holding a value, and reads the tag column of each", async () => {
    const bytes = await workbook();
    const { fragments } = await readPointsList(bytes);
    expect(fragments.map((f) => [f.rowNumber, f.text])).toEqual([
      [1, "Repère | Libellé"],
      [2, "CTA-01 | Centrale"],
      [4, "Sans repère"],
      [5, "Erreur"],
      [6, "VEX 02 | Fusion"],
      [7, "DSF-03"],
    ]);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes as unknown as ArrayBuffer);
    const { rows } = sheetRows(book);
    expect(pointsColumn(rows, "Points", 1, "A")).toEqual([
      { row_number: 2, cell: "A2", tag_text: "CTA-01", skip_reason: null },
      { row_number: 4, cell: "A4", tag_text: null, skip_reason: "empty" },
      { row_number: 5, cell: "A5", tag_text: null, skip_reason: "unreadable" },
      { row_number: 6, cell: "A6", tag_text: "VEX 02", skip_reason: null },
      { row_number: 7, cell: "A7", tag_text: "DSF-03", skip_reason: null },
    ]);
    expect(pointsColumn(rows, "Points", 1, "B").find((r) => r.row_number === 7)).toEqual({
      row_number: 7,
      cell: "B7",
      tag_text: null,
      skip_reason: "merged",
    });
    // A cell past the reader's columns is counted as not read.
    const wide = new ExcelJS.Workbook();
    wide.addWorksheet("Large").getCell(1, 201).value = "CTA-09";
    const far = await readPointsList(new Uint8Array(await wide.xlsx.writeBuffer()));
    expect(far).toEqual({
      fragments: [],
      notRead: [{ reason: "cellsNotRead", sheet: "Large", cells: 1 }],
    });
    const { notRead } = sheetRows(wide);
    expect(notRead).toEqual([{ reason: "cellsNotRead", sheet: "Large", cells: 1 }]);
    // A tag column past the reader's columns: every cell is not read, never "empty".
    const past = pointsColumn(rows, "Points", 1, "GS");
    expect(past.length).toBeGreaterThan(0);
    expect(past.every((r) => r.skip_reason === "unreadable" && r.tag_text === null)).toBe(true);
    // Each tag text is in its row's fragment.
    for (const r of pointsColumn(rows, "Points", 1, "A"))
      if (r.tag_text) {
        const row = rows.find((x) => x.rowNumber === r.row_number);
        expect(row && rowText(row)).toContain(r.tag_text);
      }
  });
});

const line = (tag: string, workPackageId = "CVC", over: Partial<LineIn> = {}): LineIn => ({
  id: `${workPackageId}/${tag}`,
  tag,
  designation: "",
  workPackageId,
  fireSafety: false,
  ...over,
});
let n = 0;
const row = (tagText: string | null, passage = tagText ?? ""): RowIn => {
  n += 1;
  return {
    id: `r${n}`,
    rowNumber: n + 1,
    cell: `A${n + 1}`,
    fragmentId: `f${n}`,
    passage,
    tagText,
    skipReason: tagText === null ? "empty" : null,
  };
};
const list = (rows: RowIn[], scope = ["CVC", "SMK"]): ListIn => ({
  documentId: "d",
  document: "LDP A",
  readingId: "x",
  sheet: "Points",
  tagColumn: "A",
  headerRow: 1,
  scope,
  rows,
});

describe("R100 points list reconciliation", () => {
  const lines = [
    line("CTA-01"),
    line("CTA-01", "DES"),
    line("VEX-02"),
    line("VEX-03"),
    line("PAC-01"),
    line("DSF-04", "SMK", { fireSafety: true }),
  ];
  const rows = [
    row("CTA 01"),
    // The label names VEX-03: never read, the tag cell only.
    row("VEX-02", "VEX-02 | asservi à VEX-03"),
    row("VEX-09"),
    row(null),
    row("Défaut général"),
  ];

  it("lists each planted gap and no other; counts are the lists", () => {
    const r = reconcilePoints(lines, [list(rows)], pattern);
    expect(r.line_not_in_points.map((l) => l.id)).toEqual(["CVC/VEX-03", "SMK/DSF-04"]);
    expect(r.points_not_on_list.map((p) => p.tag)).toEqual(["VEX-09"]);
    expect(r.shared_tag.map((s) => s.line.id)).toEqual(["CVC/CTA-01"]);
    expect(r.row_not_read.map((x) => x.reason)).toEqual(["empty", "no_tag"]);
    expect(r.not_sought.map((l) => l.tag)).toEqual(["PAC-01"]);
    expect(r.counts).toEqual({
      inScope: 5,
      outOfScope: 1,
      found: 1,
      rows: 5,
      rowsWithTag: 3,
      tags: 3,
      tagsOnList: 2,
    });
    expect(
      r.counts.found + r.line_not_in_points.length + r.not_sought.length + r.shared_tag.length,
    ).toBe(r.counts.inScope);
    expect(r.counts.tagsOnList + new Set(r.points_not_on_list.map((p) => p.tag)).size).toBe(
      r.counts.tags,
    );
    expect(r.counts.rowsWithTag + r.row_not_read.length).toBe(r.counts.rows);
  });

  it("finds a line only in a list that covers its package", () => {
    const other = { ...list([row("VEX-03")], ["DES"]), documentId: "d2", document: "LDP-DES A" };
    const r = reconcilePoints(lines, [list(rows), other], pattern);
    // VEX-03 is named by the DES list only: still missing from the list that covers CVC; CTA-01
    // of DES, now covered, is named by no DES list.
    expect(r.line_not_in_points.map((l) => l.id)).toEqual([
      "DES/CTA-01",
      "CVC/VEX-03",
      "SMK/DSF-04",
    ]);
  });

  it("without a list read looks for nothing; without a pattern reads no tag", () => {
    const none = reconcilePoints(lines, [], pattern);
    expect(none.listsRead).toBe(false);
    expect([none.line_not_in_points, none.not_sought, none.points_not_on_list]).toEqual([
      [],
      [],
      [],
    ]);
    const blind = reconcilePoints(lines, [list(rows)], null);
    expect(blind.not_sought).toHaveLength(5);
    expect(blind.row_not_read).toHaveLength(5);
  });

  it("keeps the feedback lists in step and labels every list in both languages", () => {
    expect([...FEEDBACK_POINTS_LISTS]).toEqual([...POINTS_LISTS]);
    for (const catalog of [en, fr])
      for (const l of POINTS_LISTS) expect(catalog.points.gaps[l]).toBeTruthy();
  });
});
