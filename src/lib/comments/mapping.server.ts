import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { cellText, type SheetPreview, withWorkbook } from "./xlsx";

type Client = SupabaseClient<Database>;

export const MAPPED_FIELDS = [
  "comment",
  "reviewedDocument",
  "itemMark",
  "author",
  "workPackage",
  "dueDate",
] as const;
type MappedField = (typeof MAPPED_FIELDS)[number];

/** A review-sheet mapping as the import form uses it: column letters, and the review code cell. */
export type SavedMapping = {
  sheet: string;
  mapping: { comment: string } & Partial<Record<Exclude<MappedField, "comment">, string | null>>;
  codeCell: string | null;
  /** Set when the mapping fits a row other than the detected header row of this file. */
  headerRow?: number;
  /**
   * R99: the reviewer saved with the mapping, proposed for the file; null when none was, or when
   * the same layout was saved for several reviewers (a sheet imposed on all of them).
   */
  reviewerId?: string | null;
};

type StoredColumns = Partial<Record<MappedField, { column: string; header: string }>>;

/**
 * The project's latest mapping that fits this file: same sheet name and, for every mapped column,
 * the header the column had when the mapping was saved, on the detected header row or else on
 * another of the first rows (a title block the detection reads as headers). A file whose layout
 * changed gets none and goes through the mapping screen again.
 */
export async function findSavedMapping(
  supabase: Client,
  projectId: string,
  sheets: SheetPreview[],
): Promise<SavedMapping | null> {
  const rows = await supabase
    .from("review_sheet_mapping")
    .select("sheet, columns, code_cell, reviewer_id")
    .eq("project_id", projectId)
    .order("seq", { ascending: false })
    .limit(20);
  if (rows.error) throw new Error(rows.error.message);
  let found: SavedMapping | null = null;
  const reviewers = new Set<string>();
  for (const row of rows.data) {
    const sheet = sheets.find((s) => s.name === row.sheet);
    if (!sheet) continue;
    const columns = row.columns as StoredColumns;
    if (!columns.comment) continue;
    const fits = (candidate: SheetPreview["columns"]) => {
      const headers = new Map(candidate.map((c) => [c.letter, c.header]));
      return Object.values(columns).every((c) => c && headers.get(c.column) === c.header);
    };
    const other = fits(sheet.columns)
      ? undefined
      : sheet.rows?.find((r) => r.row !== sheet.headerRow && fits(r.columns))?.row;
    if (!fits(sheet.columns) && other === undefined) continue;
    // A mapping saved with no reviewer (before reviewers existed, or "not recorded") names
    // nobody: it does not stand against another mapping's reviewer.
    if (row.reviewer_id) reviewers.add(row.reviewer_id);
    if (found) continue;
    found = {
      ...(other !== undefined && { headerRow: other }),
      sheet: row.sheet,
      mapping: {
        comment: columns.comment.column,
        reviewedDocument: columns.reviewedDocument?.column ?? null,
        itemMark: columns.itemMark?.column ?? null,
        author: columns.author?.column ?? null,
        workPackage: columns.workPackage?.column ?? null,
        dueDate: columns.dueDate?.column ?? null,
      },
      codeCell: row.code_cell,
      ...(row.reviewer_id && { reviewerId: row.reviewer_id }),
    };
  }
  // The latest fitting mapping is used; a reviewer is proposed only when exactly one reviewer's
  // mappings fit the same file, even if the latest one was saved with none.
  if (found) {
    const [only] = reviewers;
    if (reviewers.size === 1 && only) found.reviewerId = only;
    else delete found.reviewerId;
  }
  return found;
}

/** Records the mapping used for an import, unless it is already the project's latest one. */
export async function saveMapping(
  supabase: Client,
  projectId: string,
  sheet: SheetPreview,
  used: SavedMapping,
) {
  const headers = new Map(sheet.columns.map((c) => [c.letter, c.header]));
  const columns: StoredColumns = {};
  for (const field of MAPPED_FIELDS) {
    const column = used.mapping[field];
    if (column) columns[field] = { column, header: headers.get(column) ?? "" };
  }
  // A column without header, or two fields on one column, is not a layout a later file can match:
  // the import stands, the next return goes through the mapping screen again.
  const mapped = Object.values(columns);
  if (
    mapped.some((c) => !c.header.trim()) ||
    new Set(mapped.map((c) => c.column)).size < mapped.length
  )
    return;
  // The latest mapping saved for this reviewer (or for none): each reviewer's own layout is kept.
  const latestQuery = supabase
    .from("review_sheet_mapping")
    .select("sheet, columns, code_cell")
    .eq("project_id", projectId);
  const latest = await (used.reviewerId
    ? latestQuery.eq("reviewer_id", used.reviewerId)
    : latestQuery.is("reviewer_id", null)
  )
    .order("seq", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latest.error) throw new Error(latest.error.message);
  const stored = (latest.data?.columns ?? {}) as StoredColumns;
  if (
    latest.data?.sheet === used.sheet &&
    latest.data.code_cell === used.codeCell &&
    MAPPED_FIELDS.every(
      (f) => stored[f]?.column === columns[f]?.column && stored[f]?.header === columns[f]?.header,
    )
  )
    return;
  const saved = await supabase.from("review_sheet_mapping").insert({
    project_id: projectId,
    sheet: used.sheet,
    columns,
    code_cell: used.codeCell,
    reviewer_id: used.reviewerId ?? null,
  });
  if (saved.error) throw new Error(saved.error.message);
}

/** The review code written in the mapped cell of the sheet, if any. */
export async function readCodeCell(bytes: Uint8Array, sheet: string, cell: string | null) {
  if (!cell) return null;
  const text = await withWorkbook(bytes, (workbook) => {
    const worksheet = workbook.getWorksheet(sheet);
    return worksheet ? cellText(worksheet.getCell(cell)) : null;
  });
  return text ? text.slice(0, 50) : null;
}
