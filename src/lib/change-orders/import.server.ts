import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "../database.types";
import { importerOf } from "../imports/importer.server";
import { searchMode } from "../search/config";
import { indexDocument } from "../search/index.server";
import { questionsAfterImport } from "../search/questions.server";
import {
  linkMissing,
  linkWorkPackages,
  mayLink,
  type SpecificationImportResult,
  sha256,
} from "../specification/import.server";
import { detectLanguage } from "../specification/language";
import { ImportError, splitSpecification } from "../specification/split";
import { cleanText } from "../text";

/** A change order at import: its number and the work packages it amends (none: common). */
export const changeOrderSchema = z.object({
  number: z.string().trim().min(1).max(100),
  workPackageIds: z.array(z.uuid()).max(50).default([]),
});
export type ChangeOrderOptions = z.input<typeof changeOrderSchema>;

export type ChangeOrderImportResult =
  | SpecificationImportResult
  | { ok: false; error: "duplicateNumber" | "notChangeOrder" }
  /** The same file imported before under another number: nothing is changed on that order. */
  | { ok: false; error: "otherNumber"; existing: string };

type Client = SupabaseClient<Database>;

/**
 * Imports a change order (R35): its text split into fragments like any piece, its number and
 * work packages. No status: a person records the first one on the change orders screen. Testable
 * without HTTP.
 */
export async function importChangeOrderFile(
  supabase: Client,
  projectId: string,
  file: { name: string; type: string; bytes: Uint8Array },
  options: ChangeOrderOptions,
): Promise<ChangeOrderImportResult> {
  const order = changeOrderSchema.parse(options);
  const importer = await importerOf(supabase, projectId, "change_order");
  if (!importer) return { ok: false, error: "forbidden" };
  const digest = sha256(file.bytes);
  const existing = await supabase
    .from("document")
    .select("id, phase, fragment(count)")
    .eq("project_id", projectId)
    .eq("sha256", digest)
    .maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  // Linking a work package needs the administrator or change manager role (as before).
  if (!(await mayLink(supabase, projectId, order.workPackageIds)))
    return { ok: false, error: "forbidden" };
  if (existing.data) {
    // The same bytes already imported as another kind of piece are not made a change order.
    if (existing.data.phase !== "change_order") return { ok: false, error: "notChangeOrder" };
    // Under another number, the file is that other order: neither its work packages nor its
    // statuses are touched on behalf of a number the person did not mean.
    const known = await supabase
      .from("change_order")
      .select("number")
      .eq("document_id", existing.data.id)
      .maybeSingle();
    if (known.error) throw new Error(known.error.message);
    if (known.data && known.data.number.trim() !== order.number)
      return { ok: false, error: "otherNumber", existing: known.data.number };
    const fragmentCount = existing.data.fragment[0]?.count ?? 0;
    return {
      ok: true,
      documentId: existing.data.id,
      duplicate: true,
      fragmentCount,
      unread: false,
      pendingLinks: await linkMissing(supabase, existing.data.id, order.workPackageIds),
    };
  }

  let fragments: Awaited<ReturnType<typeof splitSpecification>>;
  try {
    fragments = await splitSpecification(file.bytes);
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: error.code };
    throw error;
  }

  const storagePath = `${projectId}/${digest}`;
  const store = () => importer.store(digest, file.bytes, file.type || "application/octet-stream");
  await store();

  const imported = await supabase.rpc("import_change_order", {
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
      sheet: f.sheet ?? null,
      row_number: f.rowNumber ?? null,
      cell: f.cell ?? null,
    })),
    p_number: order.number,
    // Linked one by one below, a package an external party holds waiting for confirmation (R11).
    p_work_package_ids: [],
    p_language: detectLanguage(fragments.map((f) => f.text)),
  });
  if (imported.error?.code === "42501") return { ok: false, error: "forbidden" };
  if (imported.error?.code === "AR045") return { ok: false, error: "duplicateNumber" };
  if (imported.error) throw new Error(imported.error.message);
  await store();
  const pendingLinks = await linkWorkPackages(supabase, imported.data, order.workPackageIds);
  if (searchMode() === "hybrid") {
    await indexDocument(supabase, imported.data).catch((error: Error) =>
      console.warn(`change order not indexed for the vector search: ${error.message}`),
    );
  }
  // R116: the questions per passage, in the background, when the deployment switched them on.
  await questionsAfterImport(supabase, imported.data);
  return {
    ok: true,
    documentId: imported.data,
    duplicate: false,
    fragmentCount: fragments.length,
    unread: false,
    pendingLinks,
  };
}
