// R104: reading the project manager's snag sheet, with no model. Every row below the header row
// that holds a cell which is not blank is one source row (invariant 5): it becomes a line, or an
// unread row with its reason. The database checks that the two add up to the source rows.
import type ExcelJS from "exceljs";
import { parseSheetDate } from "../comments/due";
import { cellText, withWorkbook } from "../comments/xlsx";
import { ImportError } from "../import-error";
import type { SnagColumns, SnagMapping } from "./sheet";

/** The first `n` characters of a text, never cutting a character in two (a lone surrogate). */
const cut = (text: string, n: number) => [...text].slice(0, n).join("");

export const SNAG_UNREAD_REASONS = [
  "missingReference",
  "missingDescription",
  "duplicateReference",
  "mergedCell",
  "unreadableCell",
  "tooLong",
] as const;
export type SnagUnreadReason = (typeof SNAG_UNREAD_REASONS)[number];

/** A row read: what record_snag_list stores as a line. */
export type SnagLineDraft = {
  row: number;
  reference: string;
  description: string;
  location: string | null;
  workPackage: string | null;
  due: string | null;
  dueOn: string | null;
};
export type SnagUnread = { row: number; reason: SnagUnreadReason };

export type SnagSheetReading =
  | { ok: true; sourceRows: number; lines: SnagLineDraft[]; unread: SnagUnread[] }
  | {
      ok: false;
      error: "unreadable" | "officeFileTooLarge" | "unknownSheet" | "layoutChanged" | "tooManyRows";
    };

/** The most lines one list holds (the database refuses more). */
export const MAX_SNAG_LINES = 5000;
/** The most rows, read or not, one list counts (the database refuses more). */
export const MAX_SNAG_SOURCE_ROWS = 20000;

/** The fields read at the import; status and its date are only written back. */
const READ_FIELDS = ["reference", "description", "location", "workPackage", "due"] as const;
const LIMITS = { reference: 200, description: 4000, location: 1000 } as const;

/** Whether every mapped column's header, on the header row, is the one the mapping names. */
export function headersMatch(sheet: ExcelJS.Worksheet, headerRow: number, columns: SnagColumns) {
  return Object.values(columns).every(
    (c) => c && cellText(sheet.getCell(`${c.column}${headerRow}`)) === c.header.trim(),
  );
}

/** A source row: one of its cells holds something, an unreadable value included. */
function isSourceRow(row: ExcelJS.Row): boolean {
  let found = false;
  row.eachCell((cell) => {
    if (!found && cellText(cell) !== "") found = true;
  });
  return found;
}

export async function readSnagSheet(
  bytes: Uint8Array,
  mapping: SnagMapping,
): Promise<SnagSheetReading> {
  try {
    return await withWorkbook(bytes, (workbook) => snagSheet(workbook, mapping));
  } catch (error) {
    if (error instanceof ImportError)
      return {
        ok: false,
        error: error.code === "officeFileTooLarge" ? "officeFileTooLarge" : "unreadable",
      };
    throw error;
  }
}

function snagSheet(workbook: ExcelJS.Workbook, mapping: SnagMapping): SnagSheetReading {
  const sheet = workbook.getWorksheet(mapping.sheetName);
  if (!sheet) return { ok: false, error: "unknownSheet" };
  if (!headersMatch(sheet, mapping.headerRow, mapping.columns))
    return { ok: false, error: "layoutChanged" };

  let sourceRows = 0;
  const candidates: SnagLineDraft[] = [];
  const unread: SnagUnread[] = [];
  for (let number = mapping.headerRow + 1; number <= sheet.rowCount; number++) {
    if (!isSourceRow(sheet.getRow(number))) continue;
    sourceRows++;
    const cells = READ_FIELDS.flatMap((field) => {
      const column = mapping.columns[field]?.column;
      return column ? [{ field, cell: sheet.getCell(`${column}${number}`) }] : [];
    });
    const reason = ((): SnagUnreadReason | null => {
      if (cells.some(({ cell }) => cell.isMerged)) return "mergedCell";
      if (cells.some(({ cell }) => cellText(cell) === null)) return "unreadableCell";
      return null;
    })();
    if (reason) {
      unread.push({ row: number, reason });
      continue;
    }
    const text = (field: (typeof READ_FIELDS)[number]) => {
      const found = cells.find((c) => c.field === field);
      return found ? (cellText(found.cell) ?? "") : "";
    };
    const reference = text("reference");
    const description = text("description");
    const location = text("location");
    if (!reference) unread.push({ row: number, reason: "missingReference" });
    else if (!description) unread.push({ row: number, reason: "missingDescription" });
    else if (
      reference.length > LIMITS.reference ||
      description.length > LIMITS.description ||
      location.length > LIMITS.location
    )
      unread.push({ row: number, reason: "tooLong" });
    else {
      const due = text("due");
      candidates.push({
        row: number,
        reference,
        description,
        location: location || null,
        // Kept as written for display; the database matches it against the package codes.
        workPackage: cut(text("workPackage"), 200) || null,
        due: cut(due, 100) || null,
        dueOn: parseSheetDate(due),
      });
    }
  }

  // A reference written twice names no single snag: every occurrence is listed, none is read.
  const seen = new Map<string, number>();
  for (const c of candidates) seen.set(c.reference, (seen.get(c.reference) ?? 0) + 1);
  const lines: SnagLineDraft[] = [];
  for (const c of candidates) {
    if ((seen.get(c.reference) ?? 0) > 1) unread.push({ row: c.row, reason: "duplicateReference" });
    else lines.push(c);
  }
  if (lines.length > MAX_SNAG_LINES || sourceRows > MAX_SNAG_SOURCE_ROWS)
    return { ok: false, error: "tooManyRows" };
  unread.sort((a, b) => a.row - b.row);
  return { ok: true, sourceRows, lines, unread };
}
