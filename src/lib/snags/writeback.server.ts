// R104: the states recorded on a snag list, written back into the project manager's own sheet as
// it was imported (the stored original, never an upload): only the mapped status cell and its
// date cell of a snag whose state a person recorded change; every other cell and every other
// part of the file keeps its bytes. The tool sends nothing: a person returns the file.

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { type Locale, translate } from "@/i18n";
import { loadWorkbook } from "../comments/xlsx";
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
  try {
    const sheet = (await loadWorkbook(bytes)).getWorksheet(list.sheetName);
    if (!sheet || !headersMatch(sheet, list.headerRow, list.columns))
      return { ok: false, error: "layoutChanged" };
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: "fileChanged" };
    throw error;
  }

  // The state cells first; a row whose state cell is blocked (a formula, a merged cell) gets no
  // date either, so that no row shows a date without its state.
  const stated = list.rows.filter((r) => r.state !== "open");
  const states: CellWrite[] = stated.map((r) => ({
    cell: `${status.column}${r.row}`,
    text: translate(locale, `snags.states.${r.state}`),
  }));
  const first = fillCells(bytes, list.sheetName, states, { replace: true });
  const blocked = new Set(first.blocked);
  const kept = stated.filter((r) => !blocked.has(`${status.column}${r.row}`));
  const date = list.columns.statusDate;
  const dates: CellWrite[] = date
    ? kept.flatMap((r) =>
        r.statedOn ? [{ cell: `${date.column}${r.row}`, text: r.statedOn }] : [],
      )
    : [];
  const second =
    dates.length > 0
      ? fillCells(first.bytes, list.sheetName, dates, { replace: true })
      : { bytes: first.bytes, blocked: [] as string[] };
  return {
    ok: true,
    bytes: second.bytes,
    fileName: list.fileName,
    written: kept.length,
    untouched: list.rows.length - stated.length,
    notWritten: [...first.blocked, ...second.blocked],
  };
}
