import type ExcelJS from "exceljs";
import { cellText, headerRowOf, withWorkbook } from "../comments/xlsx";

export type TemplateSheet = { name: string; columns: { letter: string; header: string }[] };

/** Rows below the first one that a header may span through vertically merged cells. */
const MAX_HEADER_DEPTH = 4;

/**
 * The header of each column: the first non-empty row that is not a title, and the rows under it that a vertically
 * merged header cell spans (a two-level header gives "Group / Column"). Read, never evaluated.
 */
export function columnHeaders(sheet: ExcelJS.Worksheet): Map<string, string> {
  const { first, last } = headerRows(sheet);
  const headers = new Map<string, string>();
  for (let column = 1; column <= sheet.columnCount; column++) {
    const parts: string[] = [];
    for (let row = first; row <= last; row++) {
      const text = cellText(sheet.getCell(row, column)) ?? "";
      if (text && parts.at(-1) !== text) parts.push(text);
    }
    if (parts.length > 0) headers.set(sheet.getColumn(column).letter, parts.join(" / "));
  }
  return headers;
}

/** The first and last rows of the header that columnHeaders reads. */
export function headerRows(sheet: ExcelJS.Worksheet): { first: number; last: number } {
  // Skips empty rows and title rows: one merged cell across the table, above the header.
  const first = headerRowOf(sheet);
  let last = first;
  for (let row = first + 1; row <= first + MAX_HEADER_DEPTH; row++) {
    let spanned = false;
    sheet.getRow(row).eachCell({ includeEmpty: true }, (cell) => {
      if (cell.isMerged && Number(cell.master.row) < row && Number(cell.master.row) >= first)
        spanned = true;
    });
    if (!spanned) break;
    last = row;
  }
  return { first, last };
}

export async function previewTemplate(bytes: Uint8Array): Promise<TemplateSheet[]> {
  return withWorkbook(bytes, (workbook) =>
    workbook.worksheets.map((sheet) => ({
      name: sheet.name,
      columns: [...columnHeaders(sheet)].map(([letter, header]) => ({ letter, header })),
    })),
  );
}
