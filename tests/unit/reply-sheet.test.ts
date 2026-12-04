import ExcelJS from "exceljs";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { parseReviewSheet } from "@/lib/comments/xlsx";
import { fillCells } from "@/lib/reply-sheet/patch";
import { columnHeaders } from "@/lib/reply-sheet/template";
import { buildTemplate, diffWorkbooks, TEMPLATE } from "../fixtures/reply-sheet";

const cellValue = async (bytes: Uint8Array, sheet: string, cell: string) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
  return workbook.getWorksheet(sheet)?.getCell(cell);
};

describe("filling cells of an .xlsx copy", () => {
  it("changes only the written cells and keeps every other part byte for byte", async () => {
    const original = await buildTemplate();
    const writes = [
      { cell: "D3", text: "Débit porté à 1 200 m3/h, voir note." }, // styled empty cell
      { cell: "F3", text: "4.2" }, // cell absent from the file
      { cell: "D7", text: 'Ligne 1\nLigne 2 <&> "guillemets"' },
      { cell: "I8", text: "après la dernière colonne" },
      { cell: TEMPLATE.formulaCell, text: "15/01/2026" }, // formula: refused
      { cell: "E1", text: "dans l'en-tête fusionné" }, // merged: refused
      { cell: "D9", text: "ligne absente" }, // row not in the file: refused
      { cell: "H4", text: "par-dessus" }, // holds a value: refused
    ];
    const { bytes, blocked } = fillCells(original, TEMPLATE.sheet, writes);
    expect(blocked.sort()).toEqual(["D9", "E1", "H4", TEMPLATE.formulaCell].sort());

    expect((await diffWorkbooks(original, bytes)).sort()).toEqual(
      ["Visa!D3", "Visa!F3", "Visa!D7", "Visa!I8"].sort(),
    );
    for (const write of writes.filter((w) => !blocked.includes(w.cell)))
      expect((await cellValue(bytes, TEMPLATE.sheet, write.cell))?.value).toBe(write.text);
    // The style of the replaced cell is kept.
    expect((await cellValue(bytes, TEMPLATE.sheet, "D3"))?.fill).toEqual(
      (await cellValue(original, TEMPLATE.sheet, "D3"))?.fill,
    );

    // Every part but the written worksheet is unchanged, byte for byte.
    const [before, after] = [unzipSync(original), unzipSync(bytes)];
    expect(Object.keys(after)).toEqual(Object.keys(before));
    const changed = Object.keys(before).filter(
      (name) => Buffer.compare(before[name] as Uint8Array, after[name] as Uint8Array) !== 0,
    );
    expect(changed).toEqual(["xl/worksheets/sheet2.xml"]);

    // The copy reopens with the import parser and gives the same counts.
    const mapping = { comment: TEMPLATE.commentColumn };
    const [parsedBefore, parsedAfter] = await Promise.all([
      parseReviewSheet(original, TEMPLATE.sheet, mapping),
      parseReviewSheet(bytes, TEMPLATE.sheet, mapping),
    ]);
    expect(parsedAfter).toEqual(parsedBefore);
    expect(parsedAfter.sourceEntries).toBe(TEMPLATE.sourceEntries);
    expect(parsedAfter.comments.length).toBe(Object.keys(TEMPLATE.remarks).length);
  });

  it("refuses an unknown sheet and a file that is not a zip", async () => {
    const original = await buildTemplate();
    expect(() => fillCells(original, "Absent", [])).toThrow("unknownSheet");
    expect(() => fillCells(new TextEncoder().encode("not a zip"), "Visa", [])).toThrow(
      "unsupportedFormat",
    );
  });
});

describe("template headers", () => {
  it("joins a two-level merged header and lists hidden columns", async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await buildTemplate()) as unknown as ArrayBuffer);
    const headers = columnHeaders(workbook.getWorksheet(TEMPLATE.sheet) as ExcelJS.Worksheet);
    expect(Object.fromEntries(headers)).toEqual({
      A: "N°",
      B: "Document",
      C: "Remarque",
      ...Object.fromEntries(Object.values(TEMPLATE.columns).map((c) => [c.column, c.header])),
      H: "Interne",
    });
  });

  it("skips a title merged across the table above the header", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Visa");
    sheet.mergeCells("A1:C1");
    sheet.getCell("A1").value = "Fiche de visa - lot CVC";
    sheet.getRow(2).values = ["N°", "Remarque", "Réponse"];
    expect(Object.fromEntries(columnHeaders(sheet))).toEqual({
      A: "N°",
      B: "Remarque",
      C: "Réponse",
    });
  });
});
