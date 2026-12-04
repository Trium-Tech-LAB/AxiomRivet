import ExcelJS from "exceljs";

/**
 * A fabricated project manager's review sheet (fictional, lot CVC): a legend sheet first, then the
 * "Visa" sheet with a two-level merged header, a formula in every remark row, a formula in one
 * cell of the date column, a list validation on the status column, styled empty reply cells and a
 * hidden column. Built in memory so that a test can change one header (a template that changed).
 */
export const TEMPLATE = {
  sheet: "Visa",
  commentColumn: "C",
  columns: {
    reply: { column: "D", header: "Réponse de l'entreprise / Réponse" },
    status: { column: "E", header: "Réponse de l'entreprise / Statut" },
    reference: { column: "F", header: "Réponse de l'entreprise / Référence CCTP" },
    date: { column: "G", header: "Réponse de l'entreprise / Date" },
  },
  /** Remark rows, by row number; row 6 has no remark (skipped as empty). */
  remarks: {
    3: "Préciser le débit d'air neuf de la CTA 01.",
    4: "La gaine principale doit être calorifugée.",
    5: "Ajouter les registres coupe-feu au synoptique.",
    7: "Indiquer le niveau sonore des bouches.",
    8: "Joindre la notice du ventilateur VMC 02.",
  } as Record<number, string>,
  /** The date cell of this row holds a formula: never written. */
  formulaCell: "G5",
  /** Remark rows, the empty row 6, the merged row 2 and the total row 10. */
  sourceEntries: 8,
};

export async function buildTemplate(
  options: { statusHeader?: string; priorReply?: string } = {},
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const legend = workbook.addWorksheet("Légende");
  legend.getCell("A1").value = "Statut";
  legend.getCell("A2").value = "Accepté";
  legend.getCell("A3").value = "Refusé";
  legend.getCell("B1").value = { formula: "COUNTA(A2:A3)", result: 2 };

  const sheet = workbook.addWorksheet("Visa");
  sheet.columns = [
    { width: 6 },
    { width: 16 },
    { width: 50 },
    { width: 50 },
    { width: 14 },
    { width: 18 },
    { width: 12 },
    { width: 10, hidden: true },
  ];
  for (const [range, text] of [
    ["A1:A2", "N°"],
    ["B1:B2", "Document"],
    ["C1:C2", "Remarque"],
    ["D1:G1", "Réponse de l'entreprise"],
    ["H1:H2", "Interne"],
  ] as const) {
    sheet.mergeCells(range);
    sheet.getCell(range.slice(0, 2)).value = text;
  }
  sheet.getCell("D2").value = "Réponse";
  sheet.getCell("E2").value = options.statusHeader ?? "Statut";
  sheet.getCell("F2").value = "Référence CCTP";
  sheet.getCell("G2").value = "Date";
  for (const row of [1, 2]) sheet.getRow(row).font = { bold: true };

  for (let row = 3; row <= 8; row++) {
    sheet.getCell(`A${row}`).value = { formula: `ROW()-2`, result: row - 2 };
    sheet.getCell(`B${row}`).value = "CVC-NOT-001";
    const remark = TEMPLATE.remarks[row];
    if (remark) sheet.getCell(`C${row}`).value = remark;
    // Styled empty reply cells: the copy keeps their style.
    for (const column of ["D", "E"])
      sheet.getCell(`${column}${row}`).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFFFF2CC" },
      };
    sheet.getCell(`H${row}`).value = `int-${row}`;
  }
  // A reply already in the sheet (an earlier round): never overwritten.
  if (options.priorReply) sheet.getCell("D3").value = options.priorReply;
  sheet.getCell(TEMPLATE.formulaCell).value = { formula: "DATE(2026,1,15)", result: 46037 };
  sheet.getCell("A10").value = "Total";
  sheet.getCell("B10").value = { formula: "COUNTA(C3:C8)", result: 5 };
  for (let row = 3; row <= 8; row++)
    sheet.getCell(`E${row}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ['"Accepté,Refusé"'],
    };
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

const read = async (bytes: Uint8Array) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
  return workbook;
};

/**
 * Compares two workbooks cell by cell (value, formula, style) on every sheet, and their merged
 * ranges, validations, column widths and hidden columns. Returns the cells that differ, as
 * "Sheet!A1", and throws on any structural difference.
 */
export async function diffWorkbooks(before: Uint8Array, after: Uint8Array): Promise<string[]> {
  const [a, b] = [await read(before), await read(after)];
  const names = (w: ExcelJS.Workbook) => w.worksheets.map((s) => s.name);
  if (JSON.stringify(names(a)) !== JSON.stringify(names(b))) throw new Error("sheets differ");
  const differing: string[] = [];
  for (const sheetA of a.worksheets) {
    const sheetB = b.getWorksheet(sheetA.name) as ExcelJS.Worksheet;
    const structure = (s: ExcelJS.Worksheet) =>
      JSON.stringify({
        merges: [...s.model.merges].sort(),
        // Not in the typings of exceljs.
        validations: (s as unknown as { dataValidations: { model: unknown } }).dataValidations.model,
        // Defined columns only: a cell written past the last one adds an undefined column to the view.
        columns: (s.columns ?? []).filter((c) => c.width !== undefined).map((c) => [c.width, c.hidden]),
        state: s.state,
      });
    if (structure(sheetA) !== structure(sheetB))
      throw new Error(`structure of ${sheetA.name} differs`);
    const rows = Math.max(sheetA.rowCount, sheetB.rowCount);
    const columns = Math.max(sheetA.columnCount, sheetB.columnCount);
    for (let row = 1; row <= rows; row++)
      for (let column = 1; column <= columns; column++) {
        const cell = (s: ExcelJS.Worksheet) => {
          const c = s.getCell(row, column);
          return JSON.stringify({ value: c.value, style: c.style, type: c.type });
        };
        if (cell(sheetA) !== cell(sheetB))
          differing.push(`${sheetA.name}!${sheetA.getCell(row, column).address}`);
      }
  }
  return differing;
}
