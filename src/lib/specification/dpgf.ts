import type ExcelJS from "exceljs";
import type { SkippedEntry } from "../comments/types";
import { cellText, headerRowOf, withWorkbook } from "../comments/xlsx";
import { ImportError } from "../import-error";
import type { FragmentDraft } from "./split";

/** Column letters of a DPGF chosen by the user. Price columns are never asked for, never read. */
export type DpgfMapping = { designation: string; unit?: string | null; quantity?: string | null };

/** Invariant 5: every row after the header is a fragment or a skipped row. */
export type DpgfReading = {
  sourceEntries: number;
  fragments: FragmentDraft[];
  skipped: SkippedEntry[];
};

/**
 * A DPGF read row by row: each row with a designation is one fragment, anchored on its sheet, row
 * and designation cell, its text the designation then the quantity and unit. A formula is never
 * computed: its cached result is read, as the workbook's author last saved it.
 */
export async function parseDpgf(
  bytes: Uint8Array,
  sheetName: string,
  mapping: DpgfMapping,
  headerRow?: number | null,
): Promise<DpgfReading> {
  return withWorkbook(bytes, (workbook) => readDpgf(workbook, sheetName, mapping, headerRow));
}

function readDpgf(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  mapping: DpgfMapping,
  headerRow?: number | null,
): DpgfReading {
  const sheet = workbook.getWorksheet(sheetName);
  if (!sheet) throw new ImportError("unknownSheet");
  const optional = (column: string | null | undefined, row: number) =>
    column ? cellText(sheet.getCell(`${column}${row}`)) || null : null;

  // The person picks the header row when title rows sit above it (bulk intake); otherwise the
  // first non-empty row, as for review sheets. Rows above the header are not entries.
  const first = (headerRow ?? headerRowOf(sheet)) + 1;
  // Counted on the sheet itself, apart from the classification below.
  let sourceEntries = 0;
  for (let row = first; row <= sheet.rowCount; row++)
    if (sheet.getRow(row).hasValues) sourceEntries++;

  const fragments: FragmentDraft[] = [];
  const skipped: SkippedEntry[] = [];
  for (let row = first; row <= sheet.rowCount; row++) {
    if (!sheet.getRow(row).hasValues) continue;
    const cell = sheet.getCell(`${mapping.designation}${row}`);
    const anchor = { kind: "cell" as const, sheet: sheet.name, cell: cell.address };
    const designation = cellText(cell);
    if (cell.isMerged && cell.master.address !== cell.address)
      skipped.push({ anchor, reason: "mergedCell" });
    else if (designation === null) skipped.push({ anchor, reason: "unreadable" });
    else if (designation === "") skipped.push({ anchor, reason: "empty" });
    else {
      const amount = [optional(mapping.quantity, row), optional(mapping.unit, row)]
        .filter(Boolean)
        .join(" ");
      fragments.push({
        ordinal: fragments.length,
        sectionPath: [],
        article: null,
        page: null,
        text: amount ? `${designation} — ${amount}` : designation,
        sheet: sheet.name,
        rowNumber: row,
        cell: cell.address,
      });
    }
  }
  if (fragments.length + skipped.length !== sourceEntries)
    throw new Error(
      `reconciliation gap: ${sourceEntries} rows, ${fragments.length} fragments, ${skipped.length} skipped`,
    );
  if (fragments.length === 0) throw new ImportError("emptyDocument");
  return { sourceEntries, fragments, skipped };
}
