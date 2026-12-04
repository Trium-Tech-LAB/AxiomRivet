import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "../database.types";
import { searchMode } from "../search/config";
import { indexDocument } from "../search/index.server";
import { cleanText } from "../text";
import { type FragmentDraft, ImportError, type ImportErrorCode, splitSpecification } from "./split";

/** Upload cap for any imported file. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export type UploadErrorCode = ImportErrorCode | "fileTooLarge" | "missingFile";

export type SpecificationImportResult =
  | { ok: true; documentId: string; duplicate: boolean; fragmentCount: number }
  | { ok: false; error: UploadErrorCode };

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Reads the project id and the file of an upload form, enforcing the size cap. */
export async function readUpload(form: FormData) {
  const projectId = z.uuid().parse(form.get("projectId"));
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0)
    return { projectId, error: "missingFile" as const };
  if (file.size > MAX_UPLOAD_BYTES) return { projectId, error: "fileTooLarge" as const };
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { projectId, file, bytes, error: null };
}

type Client = SupabaseClient<Database>;

/** Imports one specification file into a project as the given user. Testable without HTTP. */
export async function importSpecificationFile(
  supabase: Client,
  projectId: string,
  file: { name: string; type: string; bytes: Uint8Array },
): Promise<SpecificationImportResult> {
  const digest = sha256(file.bytes);
  const existing = await supabase
    .from("document")
    .select("id, fragment(count)")
    .eq("project_id", projectId)
    .eq("sha256", digest)
    .maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  if (existing.data) {
    const fragmentCount = existing.data.fragment[0]?.count ?? 0;
    return { ok: true, documentId: existing.data.id, duplicate: true, fragmentCount };
  }

  let fragments: FragmentDraft[];
  try {
    fragments = await splitSpecification(file.bytes);
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: error.code };
    throw error;
  }

  const storagePath = `${projectId}/${digest}`;
  const stored = await supabase.storage
    .from("documents")
    .upload(storagePath, file.bytes, { contentType: file.type || "application/octet-stream" });
  // An object left by an earlier failed attempt has the same digest, hence the same content.
  if (stored.error && !/exists/i.test(stored.error.message)) throw new Error(stored.error.message);

  const imported = await supabase.rpc("import_specification", {
    p_project_id: projectId,
    p_file_name: cleanText(file.name).slice(0, 255),
    p_sha256: digest,
    p_storage_path: storagePath,
    p_fragments: fragments.map((f) => ({
      ordinal: f.ordinal,
      section_path: f.sectionPath,
      article: f.article,
      page: f.page,
      text: f.text,
    })),
  });
  if (imported.error) throw new Error(imported.error.message);
  if (searchMode() === "hybrid") {
    // The vector index is derived: when it cannot be fed now, the hybrid search reports the
    // project's index as stale and falls back to full text until `pnpm search:reindex`.
    await indexDocument(supabase, imported.data).catch((error: Error) =>
      console.warn(`specification not indexed for the vector search: ${error.message}`),
    );
  }
  return { ok: true, documentId: imported.data, duplicate: false, fragmentCount: fragments.length };
}
