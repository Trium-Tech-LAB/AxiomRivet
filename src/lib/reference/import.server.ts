import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "../database.types";
import { startsWith } from "../import-error";
import { sha256, type UploadErrorCode } from "../specification/import.server";
import { detectLanguage } from "../specification/language";
import {
  type FragmentDraft,
  ImportError,
  readPdfLines,
  splitMarkdown,
  splitPdfLines,
} from "../specification/split";
import { cleanText } from "../text";
import { CLAUSE_PATTERN, isStandardKind, REFERENCE_KINDS } from "./kinds";
import { readReferenceSettings } from "./settings.server";

/** What a person enters or confirms for a reference text (R17). */
export const referenceSchema = z
  .object({
    kind: z.enum(REFERENCE_KINDS),
    reference: z.string().trim().min(1).max(100),
    title: z.string().trim().min(1).max(500).nullish(),
    editionOn: z.iso.date().nullish(),
    inForceOn: z.iso.date().nullish(),
    withdrawnOn: z.iso.date().nullish(),
  })
  .refine((r) => !r.inForceOn || !r.withdrawnOn || r.withdrawnOn >= r.inForceOn);
export type ReferenceOptions = z.input<typeof referenceSchema>;

export type ReferenceImportResult =
  | {
      ok: true;
      documentId: string;
      duplicate: boolean;
      fragmentCount: number;
      clauseCount: number;
      /** False for a standard in reference_only: neither its file nor its words were kept. */
      stored: boolean;
    }
  | { ok: false; error: UploadErrorCode | "referenceOnly" };

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];

/** A reference text comes as Markdown or as a PDF with native text; a scanned PDF is refused. */
async function readReferenceText(name: string, bytes: Uint8Array): Promise<FragmentDraft[]> {
  if (startsWith(bytes, PDF)) {
    const fragments = splitPdfLines((await readPdfLines(bytes)).lines);
    if (fragments.length === 0) throw new ImportError("emptyDocument");
    return fragments;
  }
  if (/\.(md|markdown)$/i.test(name)) return splitMarkdown(bytes);
  throw new ImportError("unsupportedFormat");
}

/** The clause numbers of the fragments, in order, each once. */
export function clausesOf(fragments: readonly FragmentDraft[]): string[] {
  return [
    ...new Set(
      fragments.map((f) => f.article ?? "").filter((article) => CLAUSE_PATTERN.test(article)),
    ),
  ];
}

/**
 * Imports one regulation or standard into a project as the given user. A standard in reference_only
 * keeps its reference, dates and clause numbers only: the file is read in memory for its clauses,
 * never stored, and no fragment is written (the database refuses one anyway). Testable without HTTP.
 */
export async function importReferenceFile(
  supabase: SupabaseClient<Database>,
  projectId: string,
  file: { name: string; type: string; bytes: Uint8Array },
  options: ReferenceOptions,
): Promise<ReferenceImportResult> {
  const reference = referenceSchema.parse(options);
  const digest = sha256(file.bytes);
  const existing = await supabase
    .from("document")
    .select("id, storage_path, fragment(count), reference_clause(count)")
    .eq("project_id", projectId)
    .eq("sha256", digest)
    .maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  if (existing.data)
    return {
      ok: true,
      documentId: existing.data.id,
      duplicate: true,
      fragmentCount: existing.data.fragment[0]?.count ?? 0,
      clauseCount: existing.data.reference_clause[0]?.count ?? 0,
      stored: existing.data.storage_path !== null,
    };

  let read: FragmentDraft[];
  try {
    read = await readReferenceText(file.name, file.bytes);
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: error.code };
    throw error;
  }
  const settings = await readReferenceSettings(supabase);
  const stored = !isStandardKind(reference.kind) || settings.mode === "licensed_text";
  const fragments = stored ? read : [];
  const storagePath = stored ? `${projectId}/${digest}` : null;
  if (storagePath) {
    // Only the project's owner stores a file (storage policy documents_insert): anyone else is
    // refused before a row is written.
    const owner = await supabase.rpc("owns_project", { p_project_id: projectId });
    if (owner.error) throw new Error(owner.error.message);
    if (!owner.data) return { ok: false, error: "forbidden" };
  }
  const clauses = clausesOf(read);
  const imported = await supabase.rpc("import_reference_text", {
    p_project_id: projectId,
    p_file_name: cleanText(file.name).slice(0, 255),
    p_sha256: digest,
    p_storage_path: storagePath as string,
    p_fragments: fragments.map((f) => ({
      ordinal: f.ordinal,
      section_path: f.sectionPath,
      article: f.article,
      page: f.page,
      text: f.text,
    })),
    p_clauses: clauses,
    p_piece_kind: reference.kind,
    p_reference_code: reference.reference,
    p_reference_title: reference.title ?? undefined,
    p_edition_on: reference.editionOn ?? undefined,
    p_in_force_on: reference.inForceOn ?? undefined,
    p_withdrawn_on: reference.withdrawnOn ?? undefined,
    p_language: detectLanguage(read.map((f) => f.text)),
  });
  if (imported.error?.code === "42501") return { ok: false, error: "forbidden" };
  // The operator went back to reference_only between the read of the mode and the write.
  if (imported.error?.code === "AR070") return { ok: false, error: "referenceOnly" };
  if (imported.error) throw new Error(imported.error.message);
  // The file after its row: a refused import leaves no file behind. A failed upload leaves a row
  // without its file, which the viewer reports as unreadable.
  if (storagePath) {
    const upload = await supabase.storage
      .from("documents")
      .upload(storagePath, file.bytes, { contentType: file.type || "application/octet-stream" });
    if (upload.error && !/exists/i.test(upload.error.message))
      throw new Error(upload.error.message);
  }
  return {
    ok: true,
    documentId: imported.data,
    duplicate: false,
    fragmentCount: fragments.length,
    clauseCount: clauses.length,
    stored,
  };
}
