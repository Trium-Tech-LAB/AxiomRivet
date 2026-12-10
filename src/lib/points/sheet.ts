// R100, part 2: a control points list as an .xlsx. Imported with no choice, one fragment per row
// that holds a value, anchored on its sheet and row (sheetRows, pointsFragments); then read by a
// person's mapping, the sheet, the header row and the column of the tags (pointsColumn). The same
// rows serve both, so each tag cell's text is an exact substring of its row's fragment.

import ExcelJS from "exceljs";
import { CELL_SEPARATOR, XLSX_LIMITS } from "../calc-note/read";
import { cellText, loadWorkbook } from "../comments/xlsx";
import type { FragmentDraft } from "../specification/split";

/** A cell as the row's fragment shows it; null when it cannot be read (an error value). */
type Shown = { column: string; text: string | null; merged: boolean };
export type SheetRow = { sheet: string; rowNumber: number; cells: Shown[] };

/** What of a sheet was not read at import: rows past the reader's limit, cells past its columns. */
export type RowsNotRead =
  | { reason: "rowsNotRead"; sheet: string; fromRow: number; toRow: number }
  | { reason: "cellsNotRead"; sheet: string; cells: number };

/** The number of a column from its letters: A is 1, Z 26, AA 27. */
const columnNumber = (letters: string) =>
  [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0);

const columnLetters = (n: number) => {
  let out = "";
  for (let c = n; c > 0; c = Math.floor((c - 1) / 26))
    out = String.fromCharCode(65 + ((c - 1) % 26)) + out;
  return out;
};

const shown = (cell: ExcelJS.Cell): string | null => {
  const text = cellText(cell);
  return text === null ? null : text.normalize("NFC");
};

/** Every row of every sheet holding at least one readable, non-empty cell, in order. */
export function sheetRows(workbook: ExcelJS.Workbook): {
  rows: SheetRow[];
  notRead: RowsNotRead[];
} {
  const rows: SheetRow[] = [];
  const notRead: RowsNotRead[] = [];
  for (const sheet of workbook.worksheets) {
    let cellsNotRead = 0;
    for (let r = 1; r <= sheet.rowCount; r++) {
      const row = sheet.getRow(r);
      if (!row.hasValues) continue;
      if (rows.length >= XLSX_LIMITS.rows) {
        notRead.push({
          reason: "rowsNotRead",
          sheet: sheet.name,
          fromRow: r,
          toRow: sheet.rowCount,
        });
        break;
      }
      const cells: Shown[] = [];
      row.eachCell({ includeEmpty: false }, (cell, column) => {
        if (column > XLSX_LIMITS.columns) {
          cellsNotRead++;
          return;
        }
        const merged = cell.type === ExcelJS.ValueType.Merge;
        cells.push({ column: columnLetters(column), text: merged ? "" : shown(cell), merged });
      });
      if (cells.some((c) => c.text)) rows.push({ sheet: sheet.name, rowNumber: r, cells });
    }
    // Every sheet past the limit is said so, each with its rows.
    if (cellsNotRead > 0)
      notRead.push({ reason: "cellsNotRead", sheet: sheet.name, cells: cellsNotRead });
  }
  return { rows, notRead };
}

/** A row's fragment text: its readable cells, left to right. */
export const rowText = (row: SheetRow) =>
  row.cells.flatMap((c) => (c.text ? [c.text] : [])).join(CELL_SEPARATOR);

/** The fragments of a points list, one per row, and the rows past the reader's limit. */
export async function readPointsList(bytes: Uint8Array) {
  const { rows, notRead } = sheetRows(await loadWorkbook(bytes));
  const fragments: FragmentDraft[] = rows.map((row, ordinal) => ({
    ordinal,
    sectionPath: [row.sheet],
    article: null,
    page: null,
    text: rowText(row),
    sheet: row.sheet,
    rowNumber: row.rowNumber,
  }));
  return { fragments, notRead };
}

/** The longest tag cell kept (public.points_row.tag_text). */
export const TAG_CELL_MAX = 200;

export type PointsRowRead = {
  row_number: number;
  cell: string;
  tag_text: string | null;
  skip_reason: "empty" | "merged" | "unreadable" | null;
};

/**
 * The tag cell of each row of `sheet` below `headerRow` (0: none), as the mapping reads it: every
 * row that has a fragment, each once (invariant 5). A cell that is part of a merge, holds an
 * error or is longer than a tag cell can be is not read, and says why.
 */
export function pointsColumn(
  rows: SheetRow[],
  sheet: string,
  headerRow: number,
  column: string,
): PointsRowRead[] {
  // A column past the reader's columns was never read at import: its cells are not read, never
  // taken for empty ones.
  const beyond = columnNumber(column) > XLSX_LIMITS.columns;
  return rows
    .filter((r) => r.sheet === sheet && r.rowNumber > headerRow)
    .map((r) => {
      const cell = r.cells.find((c) => c.column === column);
      const base = { row_number: r.rowNumber, cell: `${column}${r.rowNumber}` };
      if (beyond) return { ...base, tag_text: null, skip_reason: "unreadable" };
      if (cell?.merged) return { ...base, tag_text: null, skip_reason: "merged" };
      if (cell && cell.text === null) return { ...base, tag_text: null, skip_reason: "unreadable" };
      const text = cell?.text ?? "";
      if (text === "") return { ...base, tag_text: null, skip_reason: "empty" };
      if (text.length > TAG_CELL_MAX) return { ...base, tag_text: null, skip_reason: "unreadable" };
      return { ...base, tag_text: text, skip_reason: null };
    });
}
