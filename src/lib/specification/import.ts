import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Database } from "../database.types";
import { requireUser } from "../supabase.server";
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
    p_file_name: file.name.slice(0, 255),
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
  return { ok: true, documentId: imported.data, duplicate: false, fragmentCount: fragments.length };
}

export const importSpecification = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error("Expected form data");
    return data;
  })
  .handler(async ({ data }): Promise<SpecificationImportResult> => {
    const { supabase } = await requireUser();
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false, error: upload.error };
    return importSpecificationFile(supabase, upload.projectId, {
      name: upload.file.name,
      type: upload.file.type,
      bytes: upload.bytes,
    });
  });

export const listSpecifications = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const result = await supabase
      .from("document")
      .select(
        "id, file_name, imported_at, fragment(id, ordinal, section_path, article, page, text)",
      )
      .eq("project_id", data.projectId)
      .eq("type", "specification")
      .order("imported_at")
      .order("ordinal", { referencedTable: "fragment" });
    if (result.error) throw new Error(result.error.message);
    return result.data;
  });
