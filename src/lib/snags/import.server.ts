// R104: importing a snag list, testable without HTTP. The sheet is read on the server with no
// model; its mapped headers must be the ones the person mapped; the bytes are stored under their
// digest once the database said the caller may import; the database records the list, creates
// each snag on its first appearance in the project, and checks that the counts add up.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { serviceClient } from "../service.server";
import { sha256, type UploadErrorCode } from "../specification/import.server";
import { cleanText } from "../text";
import { readSnagSheet, type SnagUnread } from "./read";
import { type SnagMapping, snagColumnsSchema } from "./sheet";
import { readSnags } from "./snags.server";

type Client = SupabaseClient<Database>;

/** A database refusal, as a code the screen translates. */
export function snagRefusal(code: string | undefined) {
  switch (code) {
    case "42501":
      return "forbidden" as const;
    case "AR229":
      return "state" as const;
    case "AR230":
      return "counts" as const;
    case "AR231":
      return "assignee" as const;
    default:
      return "invalid" as const;
  }
}
export type SnagRefusal = ReturnType<typeof snagRefusal>;

/** The project's mapping in force: the latest one saved. */
export async function latestSnagMapping(supabase: Client, projectId: string) {
  const m = (
    await supabase
      .from("snag_sheet_mapping")
      .select("id, sheet_name, header_row, columns")
      .eq("project_id", projectId)
      .order("seq", { ascending: false })
      .limit(1)
      .maybeSingle()
  ).data;
  const columns = m ? snagColumnsSchema.safeParse(m.columns) : null;
  return m && columns?.success
    ? { id: m.id, sheetName: m.sheet_name, headerRow: m.header_row, columns: columns.data }
    : null;
}

export type SnagImportResult =
  | {
      ok: true;
      sourceRows: number;
      read: number;
      unread: SnagUnread[];
      /** Snags already in the project, found again in this list. */
      carried: number;
      /** Snags this list names for the first time. */
      added: number;
      /** Snags of the previous list this one no longer names. */
      absent: number;
    }
  | {
      ok: false;
      error:
        | UploadErrorCode
        | "unreadable"
        | "unknownSheet"
        | "layoutChanged"
        | "tooManyRows"
        | ReturnType<typeof snagRefusal>;
    };

const sameMapping = (a: SnagMapping, b: SnagMapping) =>
  a.sheetName === b.sheetName &&
  a.headerRow === b.headerRow &&
  JSON.stringify(Object.entries(a.columns).sort()) ===
    JSON.stringify(Object.entries(b.columns).sort());

export async function importSnagList(
  supabase: Client,
  projectId: string,
  fileName: string,
  bytes: Uint8Array,
  mapping: SnagMapping,
): Promise<SnagImportResult> {
  // The object's folder is the project id as the database writes it.
  if (projectId !== projectId.toLowerCase()) return { ok: false, error: "forbidden" };
  const allowed = await supabase.rpc("snag_may_import", { p_project_id: projectId });
  if (allowed.error && allowed.error.code !== "42501") throw new Error(allowed.error.message);
  if (allowed.data !== true) return { ok: false, error: "forbidden" };

  const reading = await readSnagSheet(bytes, mapping);
  if (!reading.ok) return reading;

  const saved = await latestSnagMapping(supabase, projectId);
  let mappingId = saved && sameMapping(saved, mapping) ? saved.id : null;
  if (!mappingId) {
    const created = await supabase.rpc("save_snag_sheet_mapping", {
      p_project_id: projectId,
      p_sheet_name: mapping.sheetName,
      p_header_row: mapping.headerRow,
      p_columns: mapping.columns,
    });
    if (created.error) return { ok: false, error: snagRefusal(created.error.code) };
    mappingId = created.data;
  }

  const before = await readSnags(supabase, projectId);
  const known = new Set(before.map((s) => s.reference));
  const previous = new Set(before.filter((s) => s.inLatestList).map((s) => s.reference));

  const digest = sha256(bytes);
  // The service role writes the bytes only, under the digest the server computed, once the
  // database said the caller may import; the database then checks the object is there.
  const stored = await serviceClient()
    .storage.from("documents")
    .upload(`${projectId}/${digest}`, bytes, {
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
  if (stored.error && !/exists/i.test(stored.error.message)) throw new Error(stored.error.message);
  const recorded = await supabase.rpc("record_snag_list", {
    p_project_id: projectId,
    p_mapping_id: mappingId,
    p_file_name: cleanText(fileName).trim().slice(0, 255) || "snags.xlsx",
    p_sha256: digest,
    p_source_rows: reading.sourceRows,
    p_unread: reading.unread,
    p_lines: reading.lines,
  });
  if (recorded.error) {
    // Bytes this very call stored, for a list that was not recorded, do not stay behind. Bytes
    // already there are another list's or another import's under way, and are never removed.
    if (!stored.error && !["23505", "42501"].includes(recorded.error.code))
      await serviceClient()
        .storage.from("documents")
        .remove([`${projectId}/${digest}`]);
    return { ok: false, error: snagRefusal(recorded.error.code) };
  }
  const names = new Set(reading.lines.map((l) => l.reference));
  return {
    ok: true,
    sourceRows: reading.sourceRows,
    read: reading.lines.length,
    unread: reading.unread,
    carried: reading.lines.filter((l) => known.has(l.reference)).length,
    added: reading.lines.filter((l) => !known.has(l.reference)).length,
    absent: [...previous].filter((r) => !names.has(r)).length,
  };
}
