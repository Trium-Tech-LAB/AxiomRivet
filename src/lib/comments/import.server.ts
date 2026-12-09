import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "../database.types";
import { ImportError } from "../import-error";
import { importerOf } from "../imports/importer.server";
import { sha256, type UploadErrorCode } from "../specification/import.server";
import { cleanText } from "../text";
import { parseBcf } from "./bcf";
import { saveMapping } from "./mapping.server";
import { parseAnnotatedPdf } from "./pdf";
import type { Reconciliation, SkippedEntry } from "./types";
import { type ColumnMapping, parseReviewSheet, previewSheets, withHeaderRow } from "./xlsx";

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
      workPackage: column,
      dueDate: column,
    }),
    /** The header row a person chose in place of the detected one. */
    headerRow: z.number().int().min(1).max(1_048_576).nullish(),
    /** The cell holding the return's review code, saved with the mapping. */
    codeCell: z
      .string()
      .regex(/^[A-Z]{1,3}[1-9][0-9]{0,5}$/)
      .nullish(),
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
    return parseReviewSheet(bytes, source.sheet, source.mapping as ColumnMapping, source.headerRow);
  if (source.type === "annotated_pdf") return parseAnnotatedPdf(bytes);
  return parseBcf(bytes);
}

/** Thrown when the reviewer chosen for a returned file is no longer offered; nothing was written. */
export class ReviewerNotOfferedError extends Error {}

/** Thrown when a returned drawing cannot join its chain; the transaction wrote nothing. */
export class AlreadyInChainError extends Error {}

/** Thrown when the index takes no return: not deposited yet, or left for a later index. */
export class IndexNotOpenError extends Error {}

/** Imports one comment source as the given user and returns its reconciliation. */
export async function importCommentFile(
  supabase: Client,
  projectId: string,
  file: { name: string; type: string; bytes: Uint8Array },
  source: CommentSource,
  /** A returned drawing of a revision chain: imported and attached in one transaction. */
  chain?: {
    documentCode: string;
    revision: string;
    reviewCode: string | null;
    returnedOn: string | null;
    /** R99: the reviewer a person chose for the file, named in the same transaction. */
    reviewerId?: string | null;
  },
): Promise<CommentImportResult> {
  // Owner, administrator, change manager or producer reading every work package (may_import).
  const importer = await importerOf(supabase, projectId, "client_return");
  if (!importer) return { ok: false, error: "forbidden" };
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

  // A leftover of a failed attempt has the same digest, hence the same content.
  const storagePath = `${projectId}/${digest}`;
  await importer.store(digest, file.bytes, file.type || "application/octet-stream");

  const comments = [];
  for (const comment of reconciliation.comments) {
    let snapshotPath: string | null = null;
    const snapshot = comment.bcf?.snapshot;
    if (snapshot) {
      // The topic identifier comes from the archive: never trust it in a path.
      const extension = snapshot.contentType === "image/png" ? "png" : "jpg";
      const name = `${digest}-snapshot-${comment.ordinal}.${extension}`;
      snapshotPath = `${projectId}/${name}`;
      await importer.store(name, snapshot.bytes, snapshot.contentType);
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
      mapped_work_package: comment.mappedWorkPackage ?? null,
      mapped_due_text: comment.mappedDueText ?? null,
      mapped_due_on: comment.mappedDueOn ?? null,
    });
  }

  const args = {
    p_project_id: projectId,
    p_file_name: cleanText(file.name).slice(0, 255),
    p_sha256: digest,
    p_storage_path: storagePath,
    p_source_entry_count: reconciliation.sourceEntries,
    p_skipped_entries: reconciliation.skipped,
    p_comments: comments,
  };
  const imported = chain
    ? await supabase.rpc("import_review_return", {
        ...args,
        p_document_code: chain.documentCode,
        p_revision: chain.revision,
        p_review_code: chain.reviewCode ?? undefined,
        p_returned_on: chain.returnedOn ?? undefined,
        p_type: source.type,
        p_reviewer_id: chain.reviewerId ?? undefined,
      })
    : await supabase.rpc("import_comments", { ...args, p_type: source.type });
  // The file is already attached, or none of its remarks names the document: nothing was written.
  if (chain && imported.error?.code === "23505") throw new AlreadyInChainError();
  // The register does not hold this index open: nothing was written.
  if (chain && imported.error?.code === "AR005") throw new IndexNotOpenError();
  // R99: the reviewer chosen is withdrawn or not of this project: nothing was written.
  if (chain && imported.error?.code === "AR224") throw new ReviewerNotOfferedError();
  if (imported.error) throw new Error(imported.error.message);
  // The mapping is set once per project and reused for every later return whose headers match.
  if (source.type === "review_sheet") {
    const sheet = (await previewSheets(file.bytes)).find((s) => s.name === source.sheet);
    if (sheet)
      await saveMapping(supabase, projectId, withHeaderRow(sheet, source.headerRow), {
        sheet: source.sheet,
        mapping: source.mapping,
        codeCell: source.codeCell ?? null,
        reviewerId: chain?.reviewerId ?? null,
      });
  }
  return {
    ok: true,
    documentId: imported.data,
    duplicate: false,
    sourceEntries: reconciliation.sourceEntries,
    created: comments.length,
    skipped: reconciliation.skipped,
  };
}
