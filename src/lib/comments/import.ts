import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Database } from "../database.types";
import { ImportError } from "../import-error";
import { readUpload, sha256, type UploadErrorCode } from "../specification/import";
import { requireUser } from "../supabase.server";
import { parseBcf } from "./bcf";
import { parseAnnotatedPdf } from "./pdf";
import type { Reconciliation, SkippedEntry } from "./types";
import { type ColumnMapping, parseReviewSheet, previewSheets, type SheetPreview } from "./xlsx";

type Client = SupabaseClient<Database>;

const column = z
  .string()
  .regex(/^[A-Z]{1,3}$/)
  .nullish();

export const commentSourceSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("review_sheet"),
    sheet: z.string().min(1).max(31),
    mapping: z.object({
      comment: z.string().regex(/^[A-Z]{1,3}$/),
      reviewedDocument: column,
      itemMark: column,
      author: column,
    }),
  }),
  z.object({ type: z.literal("annotated_pdf") }),
  z.object({ type: z.literal("bcf") }),
]);
export type CommentSource = z.infer<typeof commentSourceSchema>;

export type CommentImportResult =
  | {
      ok: true;
      documentId: string;
      duplicate: boolean;
      sourceEntries: number;
      created: number;
      skipped: SkippedEntry[];
    }
  | { ok: false; error: UploadErrorCode };

async function parse(bytes: Uint8Array, source: CommentSource): Promise<Reconciliation> {
  if (source.type === "review_sheet")
    return parseReviewSheet(bytes, source.sheet, source.mapping as ColumnMapping);
  if (source.type === "annotated_pdf") return parseAnnotatedPdf(bytes);
  return parseBcf(bytes);
}

/** Imports one comment source as the given user and returns its reconciliation. */
export async function importCommentFile(
  supabase: Client,
  projectId: string,
  file: { name: string; type: string; bytes: Uint8Array },
  source: CommentSource,
): Promise<CommentImportResult> {
  const digest = sha256(file.bytes);
  const existing = await supabase
    .from("document")
    .select("id, source_entry_count, skipped_entries, comment(count)")
    .eq("project_id", projectId)
    .eq("sha256", digest)
    .maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  if (existing.data) {
    return {
      ok: true,
      documentId: existing.data.id,
      duplicate: true,
      sourceEntries: existing.data.source_entry_count ?? 0,
      created: existing.data.comment[0]?.count ?? 0,
      skipped: existing.data.skipped_entries as SkippedEntry[],
    };
  }

  let reconciliation: Reconciliation;
  try {
    reconciliation = await parse(file.bytes, source);
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: error.code };
    throw error;
  }

  const upload = async (path: string, bytes: Uint8Array, contentType: string) => {
    const stored = await supabase.storage.from("documents").upload(path, bytes, { contentType });
    // A leftover of a failed attempt has the same digest, hence the same content.
    if (stored.error && !/exists/i.test(stored.error.message))
      throw new Error(stored.error.message);
  };
  const storagePath = `${projectId}/${digest}`;
  await upload(storagePath, file.bytes, file.type || "application/octet-stream");

  const comments = [];
  for (const comment of reconciliation.comments) {
    let snapshotPath: string | null = null;
    const snapshot = comment.bcf?.snapshot;
    if (snapshot) {
      // The topic identifier comes from the archive: never trust it in a path.
      const extension = snapshot.contentType === "image/png" ? "png" : "jpg";
      snapshotPath = `${projectId}/${digest}-snapshot-${comment.ordinal}.${extension}`;
      await upload(snapshotPath, snapshot.bytes, snapshot.contentType);
    }
    comments.push({
      ordinal: comment.ordinal,
      anchor: comment.anchor,
      original_text: comment.originalText,
      reviewed_document: comment.reviewedDocument ?? null,
      item_mark: comment.itemMark ?? null,
      author: comment.author ?? null,
      bcf_status: comment.bcf?.status ?? null,
      bcf_type: comment.bcf?.type ?? null,
      snapshot_path: snapshotPath,
      model_file: comment.bcf?.modelFile ?? null,
      element_ids: comment.bcf?.elementIds ?? null,
    });
  }

  const imported = await supabase.rpc("import_comments", {
    p_project_id: projectId,
    p_type: source.type,
    p_file_name: file.name.slice(0, 255),
    p_sha256: digest,
    p_storage_path: storagePath,
    p_source_entry_count: reconciliation.sourceEntries,
    p_skipped_entries: reconciliation.skipped,
    p_comments: comments,
  });
  if (imported.error) throw new Error(imported.error.message);
  return {
    ok: true,
    documentId: imported.data,
    duplicate: false,
    sourceEntries: reconciliation.sourceEntries,
    created: comments.length,
    skipped: reconciliation.skipped,
  };
}

const formData = (data: unknown) => {
  if (!(data instanceof FormData)) throw new Error("Expected form data");
  return data;
};

export const previewReviewSheet = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; sheets: SheetPreview[] } | { ok: false; error: UploadErrorCode }> => {
      await requireUser();
      const upload = await readUpload(data);
      if (upload.error !== null) return { ok: false, error: upload.error };
      try {
        return { ok: true, sheets: await previewSheets(upload.bytes) };
      } catch (error) {
        if (error instanceof ImportError) return { ok: false, error: error.code };
        throw error;
      }
    },
  );

export const importComments = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }): Promise<CommentImportResult> => {
    const { supabase } = await requireUser();
    const source = commentSourceSchema.parse(JSON.parse(String(data.get("source") ?? "{}")));
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false, error: upload.error };
    return importCommentFile(
      supabase,
      upload.projectId,
      { name: upload.file.name, type: upload.file.type, bytes: upload.bytes },
      source,
    );
  });

export const listCommentSources = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const result = await supabase
      .from("document")
      .select(
        "id, type, file_name, imported_at, source_entry_count, skipped_entries, comment(count)",
      )
      .eq("project_id", data.projectId)
      .neq("type", "specification")
      .order("imported_at");
    if (result.error) throw new Error(result.error.message);
    return result.data.map((document) => ({
      id: document.id,
      type: document.type,
      fileName: document.file_name,
      sourceEntries: document.source_entry_count ?? 0,
      created: document.comment[0]?.count ?? 0,
      skipped: document.skipped_entries as SkippedEntry[],
    }));
  });
