import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "../database.types";
import { startsWith } from "../import-error";
import { importerOf } from "../imports/importer.server";
import { searchMode } from "../search/config";
import { indexDocument } from "../search/index.server";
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
  // The name as it is stored decides the reader: a longer name cut to 255 characters would
  // otherwise be read as one format and shown as another.
  const fileName = cleanText(file.name).slice(0, 255);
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
    read = await readReferenceText(fileName, file.bytes);
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: error.code };
    throw error;
  }
  const settings = await readReferenceSettings(supabase);
  const stored = !isStandardKind(reference.kind) || settings.mode === "licensed_text";
  const fragments = stored ? read : [];
  const storagePath = stored ? `${projectId}/${digest}` : null;
  // Who may not import a reference (administrator or change manager reading every work package,
  // as import_reference_text checks) is refused before a row is written.
  const importer = await importerOf(supabase, projectId, "reference");
  if (!importer) return { ok: false, error: "forbidden" };
  const clauses = clausesOf(read);
  const imported = await supabase.rpc("import_reference_text", {
    p_project_id: projectId,
    p_file_name: fileName,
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
  if (storagePath) await importer.store(digest, file.bytes);
  if (fragments.length > 0 && searchMode() === "hybrid") {
    // The vector index is derived (maintainer, 2026-12-16): when it cannot be fed now, the search
    // screen reports the project's index as stale and falls back to full text until
    // `pnpm search:reindex --missing`.
    await indexDocument(supabase, imported.data).catch((error: Error) =>
      console.warn(`reference text not indexed for the vector search: ${error.message}`),
    );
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
