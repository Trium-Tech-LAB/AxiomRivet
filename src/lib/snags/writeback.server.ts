// R104: the states recorded on a snag list, written back into the project manager's own sheet as
// it was imported (the stored original, never an upload): only the mapped status cell and its
// date cell of a snag whose state a person recorded change; every other cell and every other
// part of the file keeps its bytes. The tool sends nothing: a person returns the file.

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Worksheet } from "exceljs";
import { z } from "zod";
import { type Locale, locales, translate } from "@/i18n";
import { withWorkbook } from "../comments/xlsx";
import type { Database } from "../database.types";
import { ImportError } from "../import-error";
import { type CellWrite, fillCells } from "../reply-sheet/patch";
import { serviceClient } from "../service.server";
import { headersMatch } from "./read";
import { snagColumnsSchema } from "./sheet";
import { SNAG_STATES } from "./state";

type Client = SupabaseClient<Database>;

const writebackSchema = z.object({
  storagePath: z.string(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  fileName: z.string(),
  sheetName: z.string(),
  headerRow: z.number().int().min(1),
  columns: snagColumnsSchema,
  rows: z.array(
    z.object({
      row: z.number().int().min(1),
      state: z.enum(SNAG_STATES),
      statedOn: z.iso.date().nullable(),
    }),
  ),
});

export type SnagWriteBack =
  | {
      ok: true;
      bytes: Uint8Array;
      fileName: string;
      /** Snags whose state cell was written. */
      written: number;
      /** Snags with no state recorded: their row is left as the project manager wrote it. */
      untouched: number;
      /** Cells not written: a formula, a merged cell. */
      notWritten: string[];
      /**
       * Cells written over a text of the sheet's own that says something else than what was
       * written (the project manager's answer, a date): listed so that a person checks them
       * before returning the file, never replaced without being told.
       */
      replaced: { cell: string; before: string }[];
    }
  | { ok: false; error: "forbidden" | "noStatusColumn" | "fileChanged" | "layoutChanged" };

export async function writeBackSnagSheet(
  supabase: Client,
  listId: string,
  locale: Locale,
): Promise<SnagWriteBack> {
  // The database decides who writes back (a full access administrator or change manager) and
  // gives the list's own mapping: never the latest one, which may map another layout.
  const asked = await supabase.rpc("snag_sheet_writeback", { p_list_id: listId });
  if (asked.error?.code === "42501") return { ok: false, error: "forbidden" };
  if (asked.error) throw new Error(asked.error.message);
  const list = writebackSchema.parse(asked.data);
  const status = list.columns.status;
  if (!status) return { ok: false, error: "noStatusColumn" };

  const file = await serviceClient().storage.from("documents").download(list.storagePath);
  if (file.error) throw new Error(file.error.message);
  const bytes = new Uint8Array(await file.data.arrayBuffer());
  // The object is named by its digest: bytes that do not hash to it are not the imported sheet.
  if (createHash("sha256").update(bytes).digest("hex") !== list.sha256)
    return { ok: false, error: "fileChanged" };
  // The state cells first; a row whose state cell is blocked (a formula, a merged cell) gets no
  // date either, so that no row shows a date without its state.
  const stated = list.rows.filter((r) => r.state !== "open");
  const date = list.columns.statusDate;
  // What the cells to write hold before, read while the workbook is open (office-memory.ts).
  let held: Map<string, { text: string; day: string | null }> | null;
  try {
    held = await withWorkbook(bytes, (workbook) => {
      const sheet = workbook.getWorksheet(list.sheetName);
      if (!sheet || !headersMatch(sheet, list.headerRow, list.columns)) return null;
      const cells = new Map<string, { text: string; day: string | null }>();
      for (const r of stated)
        for (const column of [status.column, date?.column]) {
          const ref = column ? `${column}${r.row}` : null;
          if (ref) cells.set(ref, { text: cellText(sheet, ref), day: cellDay(sheet, ref) });
        }
      return cells;
    });
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: "fileChanged" };
    throw error;
  }
  if (!held) return { ok: false, error: "layoutChanged" };
  const cells = held;
  const before = (ref: string) => cells.get(ref) ?? { text: "", day: null };

  const states: CellWrite[] = stated.map((r) => ({
    cell: `${status.column}${r.row}`,
    text: translate(locale, `snags.states.${r.state}`),
  }));
  const first = fillCells(bytes, list.sheetName, states, { replace: true });
  const blocked = new Set(first.blocked);
  const kept = stated.filter((r) => !blocked.has(`${status.column}${r.row}`));
  const dates: CellWrite[] = date
    ? kept.flatMap((r) =>
        r.statedOn ? [{ cell: `${date.column}${r.row}`, text: r.statedOn }] : [],
      )
    : [];
  const second =
    dates.length > 0
      ? fillCells(first.bytes, list.sheetName, dates, { replace: true })
      : { bytes: first.bytes, blocked: [] as string[] };
  // What the written cells held: a text other than every locale's label of the state written
  // (or another day than the one written) is the sheet's own answer, and is reported.
  const written = new Set([...first.blocked, ...second.blocked]);
  const replaced: { cell: string; before: string }[] = [];
  for (const r of kept) {
    const stateCell = `${status.column}${r.row}`;
    const stateText = before(stateCell).text;
    const labels = locales.map((l) => fold(translate(l, `snags.states.${r.state}`)));
    if (stateText && !labels.includes(fold(stateText)))
      replaced.push({ cell: stateCell, before: stateText });
    if (!date || !r.statedOn) continue;
    const dateCell = `${date.column}${r.row}`;
    if (written.has(dateCell)) continue;
    const { text, day } = before(dateCell);
    if (day !== null && day !== r.statedOn) replaced.push({ cell: dateCell, before: text });
  }
  return {
    ok: true,
    bytes: second.bytes,
    fileName: list.fileName,
    written: kept.length,
    untouched: list.rows.length - stated.length,
    notWritten: [...first.blocked, ...second.blocked],
    replaced,
  };
}

const fold = (text: string) => text.trim().toLocaleLowerCase().normalize("NFC");

/** The text a cell shows, trimmed and cut to a readable length; "" when empty. */
function cellText(sheet: Worksheet, ref: string): string {
  const cell = sheet.getCell(ref);
  const value = cell.value;
  const text = value instanceof Date ? value.toISOString().slice(0, 10) : (cell.text ?? "");
  return [...text.trim()].slice(0, 80).join("");
}

/** The day a cell holds, as YYYY-MM-DD: a date value, or a text that reads as one; null when empty. */
function cellDay(sheet: Worksheet, ref: string): string | null {
  const value = sheet.getCell(ref).value;
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return cellText(sheet, ref) || null;
}
