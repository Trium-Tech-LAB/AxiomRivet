import type { SupabaseClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import mammoth from "mammoth";
import { cellText, withWorkbook } from "../comments/xlsx";
import type { Database } from "../database.types";
import { withOfficeFile } from "../import-error";
import { isStandardKind } from "../reference/kinds";
import { readReferenceSettings } from "../reference/settings.server";
import { browserUrl } from "../supabase-config";
import { readTenderRows, type TenderRowsView } from "../tender/beside.server";
import { cleanText } from "../text";

type Db = SupabaseClient<Database>;

/** What the viewer opens: a cited passage, a place in a document, or a staged intake file. */
export type Source =
  | { fragmentId: string; passage?: string }
  | { documentId: string; page?: number; rect?: number[] }
  | { intakeFileId: string }
  | { indexFileId: string }
  /** R92: a row of a pricing study of the tender file, for an account that reads it. */
  | { tenderFragmentId: string };

export type SourceView =
  | TenderRowsView
  | ({ fileName: string } & (
      | {
          kind: "pdf";
          url: string;
          page: number;
          passage: string;
          fragmentText: string;
          rect: number[] | null;
        }
      | {
          kind: "sheet";
          sheet: string;
          firstRow: number;
          rows: string[][];
          row: number | null;
          column: number | null;
        }
      | { kind: "text"; text: string; passage: string }
    ));

/** Rows of a sheet sent around the cited row, and columns sent at most. */
const ROWS_AROUND = 200;
const MAX_COLUMNS = 40;
const MAX_TEXT = 200_000;

type Target = {
  fileName: string;
  path: string;
  page: number | null;
  rect: number[] | null;
  sheet: string | null;
  row: number | null;
  cell: string | null;
  text: string | null;
  passage: string;
  documentId: string | null;
};

/** Every read goes through the caller's client: rows and files under row-level security. */
async function resolve(
  db: Db,
  source: Exclude<Source, { tenderFragmentId: string }>,
): Promise<Target | null> {
  const none = { page: null, rect: null, sheet: null, row: null, cell: null, text: null };
  if ("fragmentId" in source) {
    const { data } = await db
      .from("fragment")
      .select("document_id, page, sheet, row_number, cell, text, document(file_name, storage_path)")
      .eq("id", source.fragmentId)
      .maybeSingle();
    // A standard held as references only has no stored file (R17).
    if (!data?.document?.storage_path) return null;
    return {
      fileName: data.document.file_name,
      path: data.document.storage_path,
      page: data.page,
      rect: null,
      sheet: data.sheet,
      row: data.row_number,
      cell: data.cell,
      text: data.text,
      passage: source.passage ?? "",
      documentId: data.document_id,
    };
  }
  if ("documentId" in source) {
    const { data } = await db
      .from("document")
      .select("id, file_name, storage_path, piece_kind")
      .eq("id", source.documentId)
      .maybeSingle();
    if (!data?.storage_path) return null;
    // A standard's file is read only while the deployment holds licensed texts (R17); the storage
    // policy refuses it too.
    if (
      isStandardKind(data.piece_kind) &&
      (await readReferenceSettings(db)).mode !== "licensed_text"
    )
      return null;
    return {
      ...none,
      fileName: data.file_name,
      path: data.storage_path,
      page: source.page ?? null,
      rect: source.rect ?? null,
      passage: "",
      documentId: data.id,
    };
  }
  if ("indexFileId" in source) {
    // A file a design office deposited on an index (R12), read under the same row and storage
    // policies as its download link.
    const { data } = await db
      .from("index_file")
      .select("file_name, storage_path")
      .eq("id", source.indexFileId)
      .maybeSingle();
    if (!data) return null;
    return {
      ...none,
      fileName: data.file_name,
      path: data.storage_path,
      passage: "",
      documentId: null,
    };
  }
  const { data } = await db
    .from("intake_file")
    .select("project_id, file_name, sha256")
    .eq("id", source.intakeFileId)
    .maybeSingle();
  if (!data) return null;
  // The bytes of a staged file wait under the import's own path (src/lib/intake/stage.server.ts).
  return {
    ...none,
    fileName: data.file_name,
    path: `${data.project_id}/${data.sha256}`,
    passage: "",
    documentId: null,
  };
}

const extension = (name: string) => /\.([^./]{1,5})$/.exec(name)?.[1]?.toLowerCase() ?? "";

/** "B12" to its column number, 2. */
function columnOf(cell: string | null) {
  const letters = /^([A-Z]{1,3})\d+$/.exec(cell ?? "")?.[1];
  if (!letters) return null;
  return [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
}

/**
 * The cited sheet as text, around the cited row. Cached values only: a formula cell shows the
 * result the file stores, never a computed one.
 */
async function sheetView(bytes: Uint8Array, target: Target, db: Db) {
  let wanted = target.sheet;
  if (!wanted && target.documentId) {
    // A whole DPGF opens at its priced sheet, the one its fragments come from.
    const { data } = await db
      .from("live_fragment")
      .select("sheet")
      .eq("document_id", target.documentId)
      .not("sheet", "is", null)
      .limit(1);
    wanted = data?.[0]?.sheet ?? null;
  }
  return withWorkbook(bytes, (workbook) => {
    const sheet = (wanted && workbook.getWorksheet(wanted)) || workbook.worksheets[0];
    return sheet ? rowsAround(sheet, target) : null;
  });
}

function rowsAround(sheet: ExcelJS.Worksheet, target: Target) {
  const firstRow = Math.max(1, (target.row ?? 1) - ROWS_AROUND);
  const lastRow = Math.min(sheet.rowCount, (target.row ?? 1) + ROWS_AROUND);
  const columns = Math.min(sheet.columnCount, MAX_COLUMNS);
  const rows: string[][] = [];
  for (let r = firstRow; r <= lastRow; r++) {
    const row = sheet.getRow(r);
    const cells: string[] = [];
    for (let c = 1; c <= columns; c++) {
      const cell = row.getCell(c);
      if (cell.type === ExcelJS.ValueType.Merge) cells.push("");
      else {
        const value = cell.value as { error?: string } | null;
        cells.push(cellText(cell) ?? String(value?.error ?? ""));
      }
    }
    rows.push(cells);
  }
  return {
    kind: "sheet" as const,
    sheet: sheet.name,
    firstRow,
    rows,
    row: target.row,
    column: columnOf(target.cell),
  };
}

/** What the viewer shows of a source, or null when the account may not read it. */
export async function readSource(db: Db, source: Source): Promise<SourceView | null> {
  if ("tenderFragmentId" in source) return readTenderRows(db, source.tenderFragmentId);
  const target = await resolve(db, source);
  if (!target) return null;
  const { fileName } = target;
  const ext = extension(fileName);
  if (ext === "pdf") {
    const signed = await db.storage.from("documents").createSignedUrl(target.path, 60 * 60);
    const url = browserUrl(signed.data?.signedUrl);
    if (signed.error || url === null) return null;
    return {
      fileName,
      kind: "pdf",
      url,
      page: target.page ?? 1,
      passage: target.passage,
      fragmentText: target.text ?? "",
      rect: target.rect,
    };
  }
  if (ext !== "xlsx" && target.text !== null)
    return { fileName, kind: "text", text: target.text, passage: target.passage };
  const file = await db.storage.from("documents").download(target.path);
  if (file.error) return null;
  const bytes = new Uint8Array(await file.data.arrayBuffer());
  try {
    if (ext === "xlsx") {
      const view = await sheetView(bytes, target, db);
      return view && { fileName, ...view };
    }
    if (ext === "docx") {
      const { value } = await withOfficeFile(bytes, () =>
        mammoth.extractRawText({ buffer: Buffer.from(bytes) }),
      );
      return { fileName, kind: "text", text: cleanText(value).slice(0, MAX_TEXT), passage: "" };
    }
  } catch {
    return null;
  }
  return null;
}
