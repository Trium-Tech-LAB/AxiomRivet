import type { SupabaseClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import { type Locale, translate } from "../../i18n";
import type { Database } from "../database.types";
import type { RefusalCause, RefusalKind, RefusalRow } from "./list";

type Client = SupabaseClient<Database>;

const must = <T>(result: { data: T | null; error: { message: string } | null }) => {
  if (result.error) throw new Error(result.error.message);
  return result.data ?? ([] as T);
};

/**
 * The refusals in force of a project, latest first, read with the caller's own session: the
 * policies decide what each account reads (a design office, the returns of its own entries).
 * A withdrawn refusal is no longer listed; its rows stay in the database.
 */
export async function readRefusals(supabase: Client, projectId: string): Promise<RefusalRow[]> {
  const rows = must(
    await supabase
      .from("refusal")
      .select(
        "id, kind, cause, note, entry_id, comment_id, document_code, index_label, work_package_id, party_id, created_at, refusal_withdrawal(id)",
      )
      .eq("project_id", projectId)
      .order("seq", { ascending: false }),
  ).filter((r) => r.refusal_withdrawal.length === 0);
  const entryIds = [...new Set(rows.flatMap((r) => (r.entry_id ? [r.entry_id] : [])))];
  const commentIds = rows.flatMap((r) => (r.comment_id ? [r.comment_id] : []));
  const [entries, comments, fragments] = await Promise.all([
    entryIds.length
      ? supabase.from("register_entry").select("id, title").in("id", entryIds)
      : { data: [], error: null },
    commentIds.length
      ? supabase.from("comment").select("id, original_text, document_id").in("id", commentIds)
      : { data: [], error: null },
    commentIds.length
      ? supabase.from("fragment").select("id, comment_id").in("comment_id", commentIds)
      : { data: [], error: null },
  ]);
  const titleOf = new Map(must(entries).map((e) => [e.id, e.title]));
  const commentOf = new Map(must(comments).map((c) => [c.id, c]));
  const fragmentOf = new Map(must(fragments).map((f) => [f.comment_id, f.id]));
  return rows.map((r) => {
    const comment = r.comment_id ? commentOf.get(r.comment_id) : undefined;
    return {
      id: r.id,
      kind: r.kind as RefusalKind,
      cause: r.cause as RefusalCause,
      note: r.note,
      entryId: r.entry_id,
      title: r.entry_id ? (titleOf.get(r.entry_id) ?? null) : null,
      documentCode: r.document_code,
      index: r.index_label,
      workPackageId: r.work_package_id,
      partyId: r.party_id,
      at: r.created_at,
      remark: comment
        ? {
            text: comment.original_text,
            fragmentId: fragmentOf.get(comment.id) ?? null,
            documentId: comment.document_id,
          }
        : null,
    };
  });
}

/** One row per refusal given, in the locale active at export time. */
export async function exportRefusals(
  rows: RefusalRow[],
  names: { packages: Map<string, string>; parties: Map<string, string> },
  locale: Locale,
) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(t("refusals.export.sheet"));
  sheet.addRow(
    (
      [
        "date",
        "kind",
        "cause",
        "note",
        "document",
        "code",
        "index",
        "remark",
        "workPackage",
        "party",
      ] as const
    ).map((c) => t(`refusals.columns.${c}`)),
  ).font = { bold: true };
  for (const r of rows)
    sheet.addRow([
      r.at.slice(0, 10),
      t(`refusals.kinds.${r.kind}`),
      t(`refusals.causes.${r.cause}`),
      r.note ?? "",
      r.title ?? "",
      r.documentCode ?? "",
      r.index ?? "",
      r.remark?.text ?? "",
      r.workPackageId ? (names.packages.get(r.workPackageId) ?? "") : "",
      r.partyId ? (names.parties.get(r.partyId) ?? "") : "",
    ]);
  sheet.columns.forEach((column, i) => {
    column.width = [12, 22, 32, 40, 36, 18, 8, 40, 12, 24][i];
  });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
