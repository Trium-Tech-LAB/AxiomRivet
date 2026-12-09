import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { SkippedEntry } from "../comments/types";
import { parseReviewSheet } from "../comments/xlsx";
import type { Database } from "../database.types";
import { ImportError } from "../import-error";
import { importerOf } from "../imports/importer.server";
import { sha256, type UploadErrorCode } from "../specification/import.server";
import { remarkRoutes } from "./routes.server";
import { attachReplies, type Remark } from "./threads";

type Client = SupabaseClient<Database>;

const column = z
  .string()
  .regex(/^[A-Z]{1,3}$/)
  .nullish();

/** Where the replies are in the contractor's sheet, as mapped by the user. */
export const replyMappingSchema = z.object({
  reviewReturnId: z.uuid(),
  sheet: z.string().min(1).max(31),
  mapping: z.object({
    reply: z.string().regex(/^[A-Z]{1,3}$/),
    reference: column,
    remark: column,
  }),
});
export type ReplyMapping = z.infer<typeof replyMappingSchema>;

export type ReplyImportResult =
  | {
      ok: true;
      documentId: string;
      duplicate: boolean;
      sourceEntries: number;
      created: number;
      skipped: SkippedEntry[];
      attachedByReference: number;
    }
  | { ok: false; error: UploadErrorCode };

/**
 * Imports a reply sheet answering one return: each non-empty row is a source entry, a reply when
 * its reply cell has text (same reconciliation as a review sheet), then attaches by reference the
 * replies whose reference names exactly one remark of that return.
 */
export async function importReplySheet(
  supabase: Client,
  projectId: string,
  file: { name: string; type: string; bytes: Uint8Array },
  source: ReplyMapping,
): Promise<ReplyImportResult> {
  const importer = await importerOf(supabase, projectId, "reply_sheet");
  if (!importer) return { ok: false, error: "forbidden" };
  const digest = sha256(file.bytes);
  const existing = await supabase
    .from("document")
    .select("id, source_entry_count, skipped_entries, reply(count)")
    .eq("project_id", projectId)
    .eq("sha256", digest)
    .maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  if (existing.data)
    return {
      ok: true,
      documentId: existing.data.id,
      duplicate: true,
      sourceEntries: existing.data.source_entry_count ?? 0,
      created: existing.data.reply[0]?.count ?? 0,
      skipped: existing.data.skipped_entries as SkippedEntry[],
      attachedByReference: 0,
    };

  let parsed: Awaited<ReturnType<typeof parseReviewSheet>>;
  try {
    // The sheet reader of review sheets, with the reply column in the place of the comment
    // column: same row counting, same skipped entries.
    parsed = await parseReviewSheet(file.bytes, source.sheet, {
      comment: source.mapping.reply,
      itemMark: source.mapping.reference ?? null,
      reviewedDocument: source.mapping.remark ?? null,
    });
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: error.code };
    throw error;
  }

  const storagePath = `${projectId}/${digest}`;
  await importer.store(digest, file.bytes, file.type || "application/octet-stream");

  const replies = parsed.comments.map((c) => ({
    ordinal: c.ordinal,
    anchor: c.anchor,
    reference: c.itemMark?.slice(0, 50) ?? null,
    remark_text: c.reviewedDocument ?? null,
    reply_text: c.originalText,
  }));
  const imported = await supabase.rpc("import_reply_sheet", {
    p_review_return_id: source.reviewReturnId,
    p_file_name: file.name.slice(0, 255),
    p_sha256: digest,
    p_storage_path: storagePath,
    p_source_entry_count: parsed.sourceEntries,
    p_skipped_entries: parsed.skipped,
    p_replies: replies,
  });
  // The return is one of another project than the one the right was checked for.
  if (imported.error?.code === "42501") return { ok: false, error: "forbidden" };
  if (imported.error) throw new Error(imported.error.message);
  const attachedByReference = await attachByReference(supabase, projectId, imported.data);
  return {
    ok: true,
    documentId: imported.data,
    duplicate: false,
    sourceEntries: parsed.sourceEntries,
    created: replies.length,
    skipped: parsed.skipped,
    attachedByReference,
  };
}

/** Inserts the reference attachments of a reply sheet; similarity proposals wait for the user. */
async function attachByReference(supabase: Client, projectId: string, documentId: string) {
  const replies = await supabase
    .from("reply")
    .select("id, reference, remark_text, review_return(id, document_id)")
    .eq("document_id", documentId);
  if (replies.error) throw new Error(replies.error.message);
  const answered = replies.data[0]?.review_return;
  if (!answered) return 0;
  // The remarks of the return the sheet answers, not those of another document of its file.
  const remarks = await remarksOf(supabase, answered.document_id, answered.id);
  const links = attachReplies(
    replies.data.map((r) => ({ id: r.id, reference: r.reference, remarkText: r.remark_text })),
    remarks,
  ).filter((a) => a.method === "reference");
  if (links.length === 0) return 0;
  const inserted = await supabase.from("reply_link").insert(
    links.map((a) => ({
      project_id: projectId,
      reply_id: a.replyId,
      comment_id: a.commentId,
      method: "reference" as const,
      decision: "attached" as const,
      evidence: a.evidence,
    })),
  );
  if (inserted.error) throw new Error(inserted.error.message);
  return links.length;
}

/** The remarks of one returned document, in their order. */
export async function remarksOf(
  supabase: Client,
  documentId: string,
  returnId?: string,
): Promise<(Remark & { ordinal: number })[]> {
  const rows = await supabase
    .from("comment")
    .select("id, ordinal, anchor, original_text")
    .eq("document_id", documentId)
    .order("ordinal");
  if (rows.error) throw new Error(rows.error.message);
  // The remarks of one return of the file: those it holds.
  let routed: Set<string> | null = null;
  if (returnId) {
    const routes = await remarkRoutes(supabase, documentId);
    routed = new Set([...routes].filter(([, r]) => r.returnId === returnId).map(([id]) => id));
  }
  return rows.data
    .filter((c) => !routed || routed.has(c.id))
    .map((c) => {
      const anchor = (c.anchor ?? {}) as { page?: unknown; rect?: unknown };
      return {
        id: c.id,
        ordinal: c.ordinal,
        page: typeof anchor.page === "number" ? anchor.page : null,
        rect: Array.isArray(anchor.rect) ? (anchor.rect as number[]) : null,
        text: c.original_text,
      };
    });
}
