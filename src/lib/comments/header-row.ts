import type { SheetColumn, SheetPreview } from "./xlsx";

/** A header that names the remarks of a review sheet, in French or in English. */
export const COMMENT_HEADER = /remarque|comment|observation|avis/i;

/** The columns of a sheet as they read with `row` as the header row. */
export function columnsAt(sheet: SheetPreview | undefined, row: number | null): SheetColumn[] {
  if (!sheet) return [];
  if (!row || row === sheet.headerRow) return sheet.columns;
  return sheet.rows?.find((r) => r.row === row)?.columns ?? [];
}

/**
 * The header row a mapping form starts from: the detected one, unless it names no remark column
 * and a later one of the first rows does (a title block of several lines above the headers). A
 * row of a single cell is a line of a title ("Review sheet: comments"), never the headers.
 */
export function startingHeaderRow(sheet: SheetPreview | undefined): number | null {
  if (!sheet) return null;
  const names = (columns: SheetColumn[]) =>
    columns.filter((c) => c.header).length > 1 &&
    columns.some((c) => COMMENT_HEADER.test(c.header));
  if (names(sheet.columns)) return sheet.headerRow;
  return (
    sheet.rows?.find((r) => r.row > sheet.headerRow && names(r.columns))?.row ?? sheet.headerRow
  );
}
