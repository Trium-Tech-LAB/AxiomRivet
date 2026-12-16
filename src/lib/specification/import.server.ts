import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { PIECE_KINDS } from "../contract/kinds";
import type { Database } from "../database.types";
import { startsWith } from "../import-error";
import { importerOf } from "../imports/importer.server";
import { searchMode } from "../search/config";
import { indexDocument } from "../search/index.server";
import { questionsAfterImport } from "../search/questions.server";
import { cleanText } from "../text";
import { type DpgfMapping, parseDpgf } from "./dpgf";
import { detectLanguage } from "./language";
import { type FragmentDraft, ImportError, type ImportErrorCode, splitSpecification } from "./split";

/** Upload cap for any imported file. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export type UploadErrorCode =
  | ImportErrorCode
  | "fileTooLarge"
  | "missingFile"
  | "forbidden"
  | "sameAsDeposit";

/** How a piece enters the baseline. Change orders come with R35 and are refused here. */
export const pieceSchema = z
  .object({
    kind: z.enum(PIECE_KINDS).default("cctp"),
    kindLabel: z.string().trim().min(1).max(200).nullish(),
    effectiveOn: z.iso.date().nullish(),
    workPackageIds: z.array(z.uuid()).max(50).default([]),
    // A DPGF workbook, read row by row from the mapped columns.
    dpgf: z
      .object({
        sheet: z.string().min(1).max(31),
        // The row of the column titles; the first non-empty row when not given.
        headerRow: z.number().int().min(1).max(1_048_576).nullish(),
        mapping: z.object({
          designation: z.string().regex(/^[A-Z]{1,3}$/),
          unit: z
            .string()
            .regex(/^[A-Z]{1,3}$/)
            .nullish(),
          quantity: z
            .string()
            .regex(/^[A-Z]{1,3}$/)
            .nullish(),
        }),
      })
      .nullish(),
    // Bulk intake: an earlier index, kept out of the baseline and superseded by this document.
    supersededBy: z.uuid().nullish(),
    // A PDF without a text layer (a scan) is received without being read, when the person asked
    // for it: it holds no fragment, so nothing of it is searched, cited or checked.
    acceptUnread: z.boolean().default(false),
  })
  .refine((p) => (p.kind === "other") === Boolean(p.kindLabel))
  .refine((p) => !p.dpgf || p.kind === "dpgf");
export type PieceOptions = z.input<typeof pieceSchema>;

/** A work package the piece was not linked to: an external party holding it would read it. */
/** A package left unlinked, with the external parties that would read the piece once linked. */
export type PendingLink = { workPackageId: string; readers: { id: string; name: string }[] };

export type SpecificationImportResult =
  | {
      ok: true;
      documentId: string;
      duplicate: boolean;
      fragmentCount: number;
      /** Received without being read: a PDF without a text layer, other than a drawing. */
      unread: boolean;
      pendingLinks: PendingLink[];
    }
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

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];

/**
 * The fragments of a piece and, for a DPGF workbook, its reconciliation. A drawing is not read;
 * neither is a PDF without a text layer the person chose to receive as it is (`unread`).
 */
async function readPiece(bytes: Uint8Array, piece: z.output<typeof pieceSchema>) {
  if (piece.kind === "drawing") {
    if (!startsWith(bytes, PDF)) throw new ImportError("unsupportedFormat");
    return { fragments: [] as FragmentDraft[], reconciliation: null, unread: false };
  }
  if (piece.dpgf) {
    const reading = await parseDpgf(
      bytes,
      piece.dpgf.sheet,
      piece.dpgf.mapping as DpgfMapping,
      piece.dpgf.headerRow,
    );
    return { fragments: reading.fragments, reconciliation: reading, unread: false };
  }
  try {
    return { fragments: await splitSpecification(bytes), reconciliation: null, unread: false };
  } catch (error) {
    if (!(error instanceof ImportError && error.code === "pdfWithoutText" && piece.acceptUnread))
      throw error;
    return { fragments: [] as FragmentDraft[], reconciliation: null, unread: true };
  }
}

/**
 * Imports one contract piece into a project as the given user, with its kind, effective date and
 * work packages (a CCTP effective from today by default). Testable without HTTP.
 */
export async function importSpecificationFile(
  supabase: Client,
  projectId: string,
  file: { name: string; type: string; bytes: Uint8Array },
  options: PieceOptions = {},
): Promise<SpecificationImportResult> {
  const piece = pieceSchema.parse(options);
  // Owner, administrator or change manager reading every work package (may_import).
  const importer = await importerOf(supabase, projectId, "contract_piece");
  if (!importer) return { ok: false, error: "forbidden" };
  const digest = sha256(file.bytes);
  const existing = await supabase
    .from("document")
    .select("id, type, fragment(count)")
    .eq("project_id", projectId)
    .eq("sha256", digest)
    .maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  // R143: a design office's deposit is read on arrival as an execution document; the same bytes
  // dropped as a contract piece are said to be that deposit, never taken for the piece itself.
  if (existing.data?.type === "execution_document") return { ok: false, error: "sameAsDeposit" };
  // Linking a work package needs the administrator or change manager role: refused before
  // anything is stored, as when the import linked them itself.
  if (!(await mayLink(supabase, projectId, piece.workPackageIds)))
    return { ok: false, error: "forbidden" };
  if (existing.data) {
    const fragmentCount = existing.data.fragment[0]?.count ?? 0;
    return {
      ok: true,
      documentId: existing.data.id,
      duplicate: true,
      fragmentCount,
      // A piece received unread holds no fragment: the same file dropped again says so.
      unread: fragmentCount === 0 && piece.kind !== "drawing",
      pendingLinks: await linkMissing(supabase, existing.data.id, piece.workPackageIds),
    };
  }

  let read: Awaited<ReturnType<typeof readPiece>>;
  try {
    read = await readPiece(file.bytes, piece);
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: error.code };
    throw error;
  }

  const storagePath = `${projectId}/${digest}`;
  // An object left by an earlier attempt or a staged drop has the same digest, hence content.
  const store = () => importer.store(digest, file.bytes, file.type || "application/octet-stream");
  await store();

  const imported = await supabase.rpc("import_specification", {
    p_project_id: projectId,
    p_file_name: cleanText(file.name).slice(0, 255),
    p_sha256: digest,
    p_storage_path: storagePath,
    p_fragments: read.fragments.map((f) => ({
      ordinal: f.ordinal,
      section_path: f.sectionPath,
      article: f.article,
      page: f.page,
      text: f.text,
      sheet: f.sheet ?? null,
      row_number: f.rowNumber ?? null,
      cell: f.cell ?? null,
    })),
    p_piece_kind: piece.kind,
    p_piece_kind_label: piece.kind === "other" ? (piece.kindLabel ?? undefined) : undefined,
    p_effective_on: piece.effectiveOn ?? undefined,
    // Linked one by one below: a package an external party holds waits for the person's
    // confirmation of what that party will read (R11), instead of failing the whole import.
    p_work_package_ids: [],
    p_source_entry_count: read.reconciliation?.sourceEntries,
    p_skipped_entries: read.reconciliation?.skipped,
    p_superseded_by: piece.supersededBy ?? undefined,
    p_language: detectLanguage(read.fragments.map((f) => f.text)),
  });
  // Linking a work package needs the administrator or change manager role.
  if (imported.error?.code === "42501") return { ok: false, error: "forbidden" };
  if (imported.error) throw new Error(imported.error.message);
  // The intake purge may have listed these bytes as unconfirmed before the document existed and
  // removed them since: stored again, they stay, as no later purge lists a document's bytes.
  await store();
  const pendingLinks = await linkWorkPackages(supabase, imported.data, piece.workPackageIds);
  if (searchMode() === "hybrid") {
    // The vector index is derived: when it cannot be fed now, the hybrid search reports the
    // project's index as stale and falls back to full text until `pnpm search:reindex`.
    await indexDocument(supabase, imported.data).catch((error: Error) =>
      console.warn(`specification not indexed for the vector search: ${error.message}`),
    );
  }
  // R116: the questions per passage, in the background, when the deployment switched them on.
  await questionsAfterImport(supabase, imported.data);
  return {
    ok: true,
    documentId: imported.data,
    duplicate: false,
    fragmentCount: read.fragments.length,
    unread: read.unread,
    pendingLinks,
  };
}

/**
 * The same bytes imported again: the packages asked and not linked yet are linked, or asked
 * again, so that an import interrupted before its links is completed by importing it again.
 */
export async function linkMissing(supabase: Client, documentId: string, workPackageIds: string[]) {
  if (workPackageIds.length === 0) return [];
  const linked = await supabase
    .from("document_work_package")
    .select("work_package_id")
    .eq("document_id", documentId);
  if (linked.error) throw new Error(linked.error.message);
  const done = new Set(linked.data.map((l) => l.work_package_id));
  return linkWorkPackages(
    supabase,
    documentId,
    workPackageIds.filter((id) => !done.has(id)),
  );
}

/**
 * Whether the caller may link pieces of the project to these work packages: the administrator
 * or change manager role, and each package of the project and within the caller's scope (a
 * limited account sees every package, links only its own). Checked before anything is stored.
 */
export async function mayLink(supabase: Client, projectId: string, workPackageIds: string[]) {
  if (workPackageIds.length === 0) return true;
  const allowed = await supabase.rpc("has_role", {
    p_project_id: projectId,
    p_roles: ["administrator", "change_manager"],
  });
  if (allowed.error) throw new Error(allowed.error.message);
  if (!allowed.data) return false;
  const ids = [...new Set(workPackageIds)];
  const packages = await supabase
    .from("work_package")
    .select("id")
    .eq("project_id", projectId)
    .in("id", ids);
  if (packages.error) throw new Error(packages.error.message);
  if (packages.data.length !== ids.length) return false;
  for (const id of ids) {
    const scoped = await supabase.rpc("in_scope", {
      p_project_id: projectId,
      p_work_package_id: id,
    });
    if (scoped.error) throw new Error(scoped.error.message);
    if (!scoped.data) return false;
  }
  return true;
}

/**
 * Links a new piece to its work packages. A package an external party holds is not linked: it is
 * returned with the parties that would read the piece, and recorded as a pending link
 * (`link_request`), so the imports page asks for it until a person links it or leaves it
 * unlinked, even after a reload (`linkWorkPackageFn` with `confirmExternal`, as the contract
 * screen does).
 */
export async function linkWorkPackages(
  supabase: Client,
  documentId: string,
  workPackageIds: string[],
): Promise<PendingLink[]> {
  const pending: PendingLink[] = [];
  for (const workPackageId of workPackageIds) {
    const exposure = await supabase.rpc("link_exposure", {
      p_document_id: documentId,
      p_work_package_id: workPackageId,
    });
    if (exposure.error) {
      // The piece is stored: a package not linked is shown, never dropped nor thrown away.
      pending.push({ workPackageId, readers: [] });
      continue;
    }
    if (exposure.data.length > 0) {
      pending.push({
        workPackageId,
        readers: exposure.data.map((p) => ({ id: p.party_id, name: p.name })),
      });
      continue;
    }
    const linked = await supabase.rpc("link_document_work_package", {
      p_document_id: documentId,
      p_work_package_id: workPackageId,
    });
    // A party granted the package meanwhile, or any other refusal: asked on screen, where the
    // confirmation reads again who would read the piece.
    if (linked.error) pending.push({ workPackageId, readers: [] });
  }
  for (const { workPackageId } of pending) {
    const recorded = await supabase.rpc("record_link_request", {
      p_document_id: documentId,
      p_work_package_id: workPackageId,
      p_action: "requested",
    });
    if (recorded.error) throw new Error(recorded.error.message);
  }
  return pending;
}
