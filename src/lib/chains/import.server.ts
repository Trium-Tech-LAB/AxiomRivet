import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  AlreadyInChainError,
  IndexNotOpenError,
  importCommentFile,
  ReviewerNotOfferedError,
} from "../comments/import.server";
import type { SkippedEntry } from "../comments/types";
import type { Database } from "../database.types";
import type { UploadErrorCode } from "../specification/import.server";
import { all } from "../tags/tags.server";
import { compareRevisions } from "./pattern";

type Client = SupabaseClient<Database>;

const field = (max: number) =>
  z
    .string()
    .transform((s) => s.normalize("NFC").trim())
    .pipe(
      z
        .string()
        .min(1)
        .max(max)
        .regex(/^[^\p{Cc}]*$/u),
    );

export const returnFieldsSchema = z.object({
  documentCode: field(200),
  revision: field(50),
  reviewCode: field(50).nullable(),
  returnedOn: z.iso.date().nullable(),
  /** R99: the reviewer a person chose for the file (null or absent: not recorded). */
  reviewerId: z.uuid().nullish(),
});

export type ChainFileResult =
  | {
      ok: true;
      documentId: string;
      duplicate: boolean;
      sourceEntries: number;
      created: number;
      skipped: SkippedEntry[];
    }
  | {
      ok: false;
      error:
        | UploadErrorCode
        | "alreadyInChain"
        | "indexNotOpen"
        | "reviewerNotOffered"
        | "otherReviewer";
    };

/** SQLSTATE of a unique violation: the file is already attached, or no remark names the document. */
const UNIQUE_VIOLATION = "23505";
/** SQLSTATE of a check violation: the file is in the project as another kind of document. */
const CHECK_VIOLATION = "23514";
/** The index is not deposited yet, or its entry has left it for a later index. */
const INDEX_NOT_OPEN = "AR005";
/** The file is already the return of another index of this document (audit lot 4b). */
const OTHER_INDEX = "AR116";

/**
 * Imports one returned PDF as an annotated document (same parser and reconciliation as any
 * annotated PDF) and attaches it to its revision in the same transaction. A PDF imported earlier
 * outside a chain is attached as is: nothing is duplicated.
 */
export async function importChainFile(
  supabase: Client,
  projectId: string,
  file: { name: string; type: string; bytes: Uint8Array },
  fields: z.infer<typeof returnFieldsSchema>,
): Promise<ChainFileResult> {
  let imported: Awaited<ReturnType<typeof importCommentFile>>;
  try {
    imported = await importCommentFile(
      supabase,
      projectId,
      file,
      { type: "annotated_pdf" },
      fields,
    );
  } catch (error) {
    if (error instanceof AlreadyInChainError) return { ok: false, error: "alreadyInChain" };
    if (error instanceof IndexNotOpenError) return { ok: false, error: "indexNotOpen" };
    if (error instanceof ReviewerNotOfferedError) return { ok: false, error: "reviewerNotOffered" };
    throw error;
  }
  if (!imported.ok || !imported.duplicate) return imported;
  const attached = await supabase.rpc("attach_review_return", {
    p_document_id: imported.documentId,
    p_document_code: fields.documentCode,
    p_revision: fields.revision,
    p_review_code: fields.reviewCode ?? undefined,
    p_returned_on: fields.returnedOn ?? undefined,
    p_reviewer_id: fields.reviewerId ?? undefined,
  });
  if (attached.error?.code === "AR225") return { ok: false, error: "otherReviewer" };
  if (attached.error?.code === "AR224") return { ok: false, error: "reviewerNotOffered" };
  if (attached.error?.code === UNIQUE_VIOLATION || attached.error?.code === OTHER_INDEX)
    return { ok: false, error: "alreadyInChain" };
  if (attached.error?.code === INDEX_NOT_OPEN) return { ok: false, error: "indexNotOpen" };
  if (attached.error?.code === CHECK_VIOLATION) return { ok: false, error: "unsupportedFormat" };
  if (attached.error) throw new Error(attached.error.message);
  return imported;
}

export type ChainReturn = {
  id: string;
  submissionId: string;
  documentId: string;
  revision: string;
  reviewCode: string | null;
  returnedOn: string | null;
  comments: number;
};

export type Chain = { documentCode: string; returns: ChainReturn[] };

/** The chains of a project, each with its returns in revision order. */
export async function readChains(supabase: Client, projectId: string): Promise<Chain[]> {
  const result = await supabase
    .from("review_return")
    .select(
      "id, document_id, review_code, returned_on, submission(id, document_code, revision), review_return_code(code, seq)",
    )
    .eq("project_id", projectId)
    // The files returned for one index, in the order they came.
    .order("created_at")
    .order("id");
  if (result.error) throw new Error(result.error.message);
  // The remarks each return holds: its file may be the return of other documents too.
  const counts = await all((from, to) =>
    supabase
      .from("return_remark_count")
      .select("return_id, remarks")
      .eq("project_id", projectId)
      .order("return_id")
      .range(from, to),
  );
  const remarksOf = new Map(counts.map((r) => [r.return_id ?? "", r.remarks ?? 0]));
  const chains = new Map<string, ChainReturn[]>();
  for (const row of result.data) {
    if (!row.submission) continue;
    const list = chains.get(row.submission.document_code) ?? [];
    list.push({
      id: row.id,
      submissionId: row.submission.id,
      documentId: row.document_id,
      revision: row.submission.revision,
      // The latest code a person entered for it, else the import's (audit lot 4).
      reviewCode:
        [...row.review_return_code].sort((a, b) => b.seq - a.seq)[0]?.code ?? row.review_code,
      returnedOn: row.returned_on,
      comments: remarksOf.get(row.id) ?? 0,
    });
    chains.set(row.submission.document_code, list);
  }
  return [...chains]
    .map(([documentCode, returns]) => ({
      documentCode,
      returns: returns.sort((a, b) => compareRevisions(a.revision, b.revision)),
    }))
    .sort((a, b) => compareRevisions(a.documentCode, b.documentCode));
}
