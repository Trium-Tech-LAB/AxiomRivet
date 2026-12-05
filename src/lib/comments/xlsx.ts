import ExcelJS from "exceljs";
import { ImportError, requireZip, requireZipWithinLimits } from "../import-error";
import { cleanText } from "../text";
import { parseSheetDate } from "./due";
import { type CommentDraft, type Reconciliation, reconcile, type SkippedEntry } from "./types";

/** Column letters chosen by the user for each field; only the comment column is required. */
export type ColumnMapping = {
  comment: string;
  reviewedDocument?: string | null;
  itemMark?: string | null;
  author?: string | null;
  workPackage?: string | null;
  dueDate?: string | null;
};

export type SheetPreview = {
  name: string;
  headerRow: number;
  columns: { letter: string; header: string }[];
};

export async function loadWorkbook(bytes: Uint8Array) {
  requireZip(bytes);
  requireZipWithinLimits(bytes);
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch {
    throw new ImportError("unsupportedFormat");
  }
  return workbook;
}

type Cell = ExcelJS.Cell;

/** Text of a cell, or null when its value is an error (#REF!, #N/A...). */
export function cellText(cell: Cell): string | null {
  const text = rawCellText(cell);
  return text === null ? null : cleanText(text).trim();
}

function rawCellText(cell: Cell): string | null {
  const value = cell.value;
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if ("error" in value) return null;
  if ("richText" in value)
    return value.richText
      .map((part) => part.text)
      .join("")
      .trim();
  if ("formula" in value || "sharedFormula" in value) {
    const result = (value as { result?: unknown }).result;
    // A date computed by a formula (a due date "=B2+10") reads like a date cell.
    if (result instanceof Date) return result.toISOString().slice(0, 10);
    if (result && typeof result === "object" && "error" in result) return null;
    return result === undefined || result === null ? "" : String(result).trim();
  }
  if ("text" in value) return String(value.text).trim();
  return null;
}

/** The first non-empty row is the header row. */
export function headerRowOf(sheet: ExcelJS.Worksheet): number {
  for (let row = 1; row <= sheet.rowCount; row++) {
    if (sheet.getRow(row).hasValues) return row;
  }
  return 1;
}

export async function previewSheets(bytes: Uint8Array): Promise<SheetPreview[]> {
  const workbook = await loadWorkbook(bytes);
  return workbook.worksheets.map((sheet) => {
    const headerRow = headerRowOf(sheet);
    const columns: SheetPreview["columns"] = [];
    sheet.getRow(headerRow).eachCell((cell) => {
      columns.push({ letter: cell.address.replace(/\d+$/, ""), header: cellText(cell) ?? "" });
    });
    return { name: sheet.name, headerRow, columns };
  });
}

/**
 * One row after the header with any non-empty cell is one source entry. It becomes a comment,
 * or a skipped entry when its comment cell is empty, unreadable or merged.
 */
export async function parseReviewSheet(
  bytes: Uint8Array,
  sheetName: string,
  mapping: ColumnMapping,
): Promise<Reconciliation> {
  const workbook = await loadWorkbook(bytes);
  const sheet = workbook.getWorksheet(sheetName);
  if (!sheet) throw new ImportError("unknownSheet");
  const comments: CommentDraft[] = [];
  const skipped: SkippedEntry[] = [];
  const optional = (column: string | null | undefined, row: number) => {
    if (!column) return null;
    const text = cellText(sheet.getCell(`${column}${row}`));
    return text ? text : null;
  };

  const first = headerRowOf(sheet) + 1;
  // Counted on the sheet itself, apart from the classification below.
  let sourceEntries = 0;
  for (let row = first; row <= sheet.rowCount; row++)
    if (sheet.getRow(row).hasValues) sourceEntries++;

  for (let row = first; row <= sheet.rowCount; row++) {
    if (!sheet.getRow(row).hasValues) continue;
    const cell = sheet.getCell(`${mapping.comment}${row}`);
    const anchor = { kind: "cell" as const, sheet: sheet.name, cell: cell.address };
    const text = cellText(cell);
    if (cell.isMerged) skipped.push({ anchor, reason: "mergedCell" });
    else if (text === null) skipped.push({ anchor, reason: "unreadable" });
    else if (text === "") skipped.push({ anchor, reason: "empty" });
    else
      comments.push({
        ordinal: comments.length,
        anchor,
        originalText: text,
        reviewedDocument: optional(mapping.reviewedDocument, row),
        itemMark: optional(mapping.itemMark, row),
        author: optional(mapping.author, row),
        mappedWorkPackage: optional(mapping.workPackage, row)?.slice(0, 200) ?? null,
        mappedDueText: optional(mapping.dueDate, row)?.slice(0, 200) ?? null,
        mappedDueOn: parseSheetDate(optional(mapping.dueDate, row)),
      });
  }
  return reconcile(sourceEntries, comments, skipped);
}
