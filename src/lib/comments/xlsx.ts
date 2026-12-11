import ExcelJS from "exceljs";
import { ImportError, requireZip, withOfficeFile } from "../import-error";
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

export type SheetColumn = { letter: string; header: string };

export type SheetPreview = {
  name: string;
  /** The header row as detected: the first row with values that is not a title. */
  headerRow: number;
  columns: SheetColumn[];
  /**
   * The first rows with values, the title block included, each as a header row would read: a
   * person picks another one when the detection took a line of the title block for the headers.
   */
  rows?: { row: number; columns: SheetColumn[] }[];
};

/** How many of the first rows with values a person may pick the header row from. */
const HEADER_CANDIDATES = 15;

/**
 * Reads a workbook into memory and hands it to `use`, holding its share of the memory cap
 * (office-memory.ts) until `use` returns: a workbook never outlives the call, so that the cap
 * counts every workbook held. Refused with `officeFileTooLarge` when it would expand beyond it.
 */
export async function withWorkbook<T>(
  bytes: Uint8Array,
  use: (workbook: ExcelJS.Workbook) => T | Promise<T>,
): Promise<T> {
  requireZip(bytes);
  return withOfficeFile(bytes, async () => {
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
    } catch {
      throw new ImportError("unsupportedFormat");
    }
    return use(workbook);
  });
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

/** A title row: several cells of the row under one horizontal merge, above the header. */
export function isTitleRow(sheet: ExcelJS.Worksheet, row: number): boolean {
  const masters = new Set<string>();
  let cells = 0;
  sheet.getRow(row).eachCell((cell) => {
    cells++;
    masters.add(cell.isMerged ? cell.master.address : cell.address);
  });
  return cells > 1 && masters.size === 1;
}

/** The header row: the first row with values that is not a title, as the reply sheet reads it. */
export function headerRowOf(sheet: ExcelJS.Worksheet): number {
  let first = 1;
  while (first < sheet.rowCount && (!sheet.getRow(first).hasValues || isTitleRow(sheet, first)))
    first++;
  return first;
}

function columnsAt(sheet: ExcelJS.Worksheet, row: number): SheetColumn[] {
  const columns: SheetColumn[] = [];
  sheet.getRow(row).eachCell((cell) => {
    columns.push({ letter: cell.address.replace(/\d+$/, ""), header: cellText(cell) ?? "" });
  });
  return columns;
}

export async function previewSheets(bytes: Uint8Array): Promise<SheetPreview[]> {
  return withWorkbook(bytes, sheetPreviews);
}

function sheetPreviews(workbook: ExcelJS.Workbook): SheetPreview[] {
  return workbook.worksheets.map((sheet) => {
    const headerRow = headerRowOf(sheet);
    const rows: NonNullable<SheetPreview["rows"]> = [];
    for (let row = 1; row <= sheet.rowCount && rows.length < HEADER_CANDIDATES; row++)
      if (sheet.getRow(row).hasValues) rows.push({ row, columns: columnsAt(sheet, row) });
    return { name: sheet.name, headerRow, columns: columnsAt(sheet, headerRow), rows };
  });
}

/** The sheet as it reads with the header row a person chose, or as detected without a choice. */
export function withHeaderRow(sheet: SheetPreview, headerRow?: number | null): SheetPreview {
  if (!headerRow || headerRow === sheet.headerRow) return sheet;
  return {
    ...sheet,
    headerRow,
    columns: sheet.rows?.find((r) => r.row === headerRow)?.columns ?? [],
  };
}

/**
 * One row after the header with any non-empty cell is one source entry. It becomes a comment,
 * or a skipped entry when its comment cell is empty, unreadable or merged. `headerRow` is the
 * row a person chose in place of the detected one.
 */
export async function parseReviewSheet(
  bytes: Uint8Array,
  sheetName: string,
  mapping: ColumnMapping,
  headerRow?: number | null,
): Promise<Reconciliation> {
  return withWorkbook(bytes, (workbook) => reviewSheet(workbook, sheetName, mapping, headerRow));
}

function reviewSheet(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  mapping: ColumnMapping,
  headerRow?: number | null,
): Reconciliation {
  const sheet = workbook.getWorksheet(sheetName);
  if (!sheet) throw new ImportError("unknownSheet");
  const comments: CommentDraft[] = [];
  const skipped: SkippedEntry[] = [];
  const optional = (column: string | null | undefined, row: number) => {
    if (!column) return null;
    const text = cellText(sheet.getCell(`${column}${row}`));
    return text ? text : null;
  };

  const first = (headerRow ?? headerRowOf(sheet)) + 1;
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
