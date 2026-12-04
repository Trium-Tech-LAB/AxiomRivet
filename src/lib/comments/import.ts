import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ImportError } from "../import-error";
import type { UploadErrorCode } from "../specification/import.server";
import { readUpload } from "../specification/import.server";
import { requireUser } from "../supabase.server";
import { type CommentImportResult, commentSourceSchema, importCommentFile } from "./import.server";
import { findSavedMapping, type SavedMapping } from "./mapping.server";
import type { SkippedEntry } from "./types";
import { previewSheets, type SheetPreview } from "./xlsx";

export type { CommentImportResult, CommentSource } from "./import.server";
export type { SavedMapping } from "./mapping.server";

const formData = (data: unknown) => {
  if (!(data instanceof FormData)) throw new Error("Expected form data");
  return data;
};

export const previewReviewSheet = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(
    async ({
      data,
    }): Promise<
      | { ok: true; sheets: SheetPreview[]; saved: SavedMapping | null }
      | { ok: false; error: UploadErrorCode }
    > => {
      const { supabase } = await requireUser();
      const upload = await readUpload(data);
      if (upload.error !== null) return { ok: false, error: upload.error };
      try {
        const sheets = await previewSheets(upload.bytes);
        return {
          ok: true,
          sheets,
          saved: await findSavedMapping(supabase, upload.projectId, sheets),
        };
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
      .in("type", ["review_sheet", "annotated_pdf", "bcf"])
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
