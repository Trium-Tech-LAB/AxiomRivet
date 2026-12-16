// R15 (step 44 of docs/PLAN-v3.md): execution documents of the register and site meeting minutes,
// read into fragments and stored under their phase. A calculation note goes through R19's reader;
// a drawing is read only around its annotations (CLAUDE.md); any other document as a
// specification is. A PDF without a text layer (a scan) is refused, as for the specification.

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { readCalculationNote } from "../calc-note/read";
import { parseAnnotatedPdf } from "../comments/pdf";
import type { Reconciliation } from "../comments/types";
import type { Database } from "../database.types";
import { type Importer, importerOf } from "../imports/importer.server";
import { readPointsList } from "../points/sheet";
import { sha256, type UploadErrorCode } from "../specification/import.server";
import { detectLanguage } from "../specification/language";
import {
  type FragmentDraft,
  ImportError,
  readPdfLines,
  splitSpecification,
} from "../specification/split";
import { cleanText } from "../text";

type Client = SupabaseClient<Database>;
type RegisterKind = Database["public"]["Enums"]["register_kind"];

export const executionSchema = z.object({
  entryId: z.uuid(),
  index: z.string().trim().min(1).max(50),
});

export const minutesSchema = z.object({
  meetingNumber: z.string().trim().min(1).max(50),
  // Null when the person did not confirm a meeting date: the minutes then count for no date.
  meetingOn: z.iso.date().nullish(),
  workPackageIds: z.array(z.uuid()).max(50).default([]),
});

export type PhaseImportResult =
  | {
      ok: true;
      documentId: string;
      duplicate: boolean;
      fragmentCount: number;
      // What the reader counted in the source and could not read, when it counts them.
      sourceEntries: number | null;
      notRead: number;
    }
  | { ok: false; error: UploadErrorCode | "unknownEntry" | "indexClosed" };

type Reading = {
  fragments: FragmentDraft[];
  sourceEntries: number | null;
  notRead: unknown[];
};

/** A drawing: the text of each annotation and the text layer around it, nothing else. */
export async function readDrawing(bytes: Uint8Array): Promise<Reading> {
  const annotations: Reconciliation = await parseAnnotatedPdf(bytes);
  // A scanned drawing has no text layer to read around its annotations.
  await readPdfLines(bytes);
  const fragments = annotations.comments.map((c, ordinal) => ({
    ordinal,
    sectionPath: [],
    article: null,
    page: c.anchor.kind === "pdf" ? c.anchor.page : null,
    text: [c.originalText, c.anchor.kind === "pdf" ? c.anchor.quote : null]
      .filter(Boolean)
      .join("\n")
      .normalize("NFC"),
  }));
  return { fragments, sourceEntries: annotations.sourceEntries, notRead: annotations.skipped };
}

export async function readExecution(bytes: Uint8Array, kind: RegisterKind): Promise<Reading> {
  if (kind === "drawing") return readDrawing(bytes);
  if (kind === "calculation_note") {
    const note = await readCalculationNote(bytes);
    return { fragments: note.fragments, sourceEntries: null, notRead: note.unreadable };
  }
  // R100, part 2: an .xlsx only, one fragment per row; its tag column is mapped afterwards.
  if (kind === "points_list") {
    const list = await readPointsList(bytes);
    if (list.fragments.length === 0) throw new ImportError("emptyDocument");
    return { fragments: list.fragments, sourceEntries: null, notRead: list.notRead };
  }
  return { fragments: await splitSpecification(bytes), sourceEntries: null, notRead: [] };
}

export const fragmentRows = (fragments: FragmentDraft[]) =>
  fragments.map((f) => ({
    ordinal: f.ordinal,
    section_path: f.sectionPath,
    article: f.article,
    page: f.page,
    text: f.text,
    sheet: f.sheet ?? null,
    row_number: f.rowNumber ?? null,
    cell: f.cell ?? null,
  }));

/** Reads, stores the bytes and calls `insert`; an earlier import of the same bytes is returned. */
async function importFile(
  supabase: Client,
  importer: Importer,
  projectId: string,
  file: { name: string; type: string; bytes: Uint8Array },
  read: () => Promise<Reading>,
  insert: (row: {
    fileName: string;
    digest: string;
    path: string;
    reading: Reading;
  }) => PromiseLike<{ data: string | null; error: { code: string; message: string } | null }>,
): Promise<PhaseImportResult> {
  const digest = sha256(file.bytes);
  const existing = await supabase
    .from("document")
    .select("id, source_entry_count, skipped_entries, fragment(count)")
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
      sourceEntries: existing.data.source_entry_count,
      notRead: (existing.data.skipped_entries as unknown[]).length,
    };
  let reading: Reading;
  try {
    reading = await read();
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: error.code };
    throw error;
  }
  const path = `${projectId}/${digest}`;
  await importer.store(digest, file.bytes, file.type || "application/octet-stream");
  const imported = await insert({
    fileName: cleanText(file.name).slice(0, 255),
    digest,
    path,
    reading,
  });
  // The database checks the right again (require_importer).
  if (imported.error?.code === "42501") return { ok: false, error: "forbidden" };
  // An index a design office deposited takes its own bytes only, and an in-house index takes a
  // producer's file only while it awaits verification.
  if (imported.error?.code === "AR005") return { ok: false, error: "indexClosed" };
  if (imported.error) throw new Error(imported.error.message);
  return {
    ok: true,
    documentId: imported.data as string,
    duplicate: false,
    fragmentCount: reading.fragments.length,
    sourceEntries: reading.sourceEntries,
    notRead: reading.notRead.length,
  };
}

/** An execution document of a register entry, at one of the indices recorded for it. */
export async function importExecutionFile(
  supabase: Client,
  projectId: string,
  file: { name: string; type: string; bytes: Uint8Array },
  options: z.input<typeof executionSchema>,
): Promise<PhaseImportResult> {
  const { entryId, index } = executionSchema.parse(options);
  const entry = await supabase
    .from("register_entry")
    .select("kind, register_index_event(index_label)")
    .eq("id", entryId)
    .eq("project_id", projectId)
    .eq("register_index_event.index_label", index)
    .maybeSingle();
  if (entry.error) throw new Error(entry.error.message);
  if (!entry.data || entry.data.register_index_event.length === 0)
    return { ok: false, error: "unknownEntry" };
  // Owner, change manager or producer, within the entry's work package for a limited account.
  const importer = await importerOf(supabase, projectId, "execution_document", entryId);
  if (!importer) return { ok: false, error: "forbidden" };
  const kind = entry.data.kind;
  return importFile(
    supabase,
    importer,
    projectId,
    file,
    () => readExecution(file.bytes, kind),
    insertExecution(supabase, projectId, entryId, index),
  );
}

const insertExecution =
  (supabase: Client, projectId: string, entryId: string, index: string) =>
  ({
    fileName,
    digest,
    path,
    reading,
  }: {
    fileName: string;
    digest: string;
    path: string;
    reading: Reading;
  }) =>
    supabase.rpc("import_execution_document", {
      p_project_id: projectId,
      p_file_name: fileName,
      p_sha256: digest,
      p_storage_path: path,
      p_fragments: fragmentRows(reading.fragments),
      p_entry_id: entryId,
      p_index: index,
      p_source_entry_count: reading.sourceEntries ?? undefined,
      p_skipped_entries: reading.notRead as never,
      p_language: detectLanguage(reading.fragments.map((f) => f.text)),
    });

/** The same bytes already in the project: this index's own document, or another one. */
async function sameIndexDocument(
  supabase: Client,
  documentId: string,
  entryId: string,
  index: string,
) {
  const earlier = await supabase
    .from("document")
    .select("register_entry_id, index_label, type")
    .eq("id", documentId)
    .single();
  if (earlier.error) throw new Error(earlier.error.message);
  return (
    earlier.data.type === "execution_document" &&
    earlier.data.register_entry_id === entryId &&
    earlier.data.index_label === index
  );
}

/**
 * An in-house design office records its index with its file (R12, R15; maintainer 2026-12-06:
 * internal or external, the same workflow). Everything that can refuse the file is checked
 * before the index is recorded: the right to import, bytes identical to another document of the
 * project, and the reading itself (a scan is refused). Only then is the index recorded and the
 * file imported as its execution document, so a refused file never leaves a recorded index
 * without it. What can still fail after the recording (storage) is reported; the index is then
 * as if recorded without its file, which the Imports screen can still attach.
 */
export async function recordIndexWithFile(
  supabase: Client,
  projectId: string,
  file: { name: string; type: string; bytes: Uint8Array },
  options: z.input<typeof executionSchema>,
  record: () => Promise<{ ok: true } | { ok: false; error: string }>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { entryId, index } = executionSchema.parse(options);
  const entry = await supabase
    .from("register_entry")
    .select("kind")
    .eq("id", entryId)
    .eq("project_id", projectId)
    .maybeSingle();
  if (entry.error) throw new Error(entry.error.message);
  if (!entry.data) return { ok: false, error: "forbidden" };
  // Who may not import this entry's file is refused before anything is recorded.
  const importer = await importerOf(supabase, projectId, "execution_document", entryId);
  if (!importer) return { ok: false, error: "forbidden" };
  const existing = await supabase
    .from("document")
    .select("id")
    .eq("project_id", projectId)
    .eq("sha256", sha256(file.bytes))
    .maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  if (existing.data && !(await sameIndexDocument(supabase, existing.data.id, entryId, index)))
    return { ok: false, error: "depositSameAsEarlier" };
  let reading: Reading;
  try {
    reading = await readExecution(file.bytes, entry.data.kind);
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: error.code };
    throw error;
  }
  const recorded = await record();
  if (!recorded.ok) return recorded;
  const imported = await importFile(
    supabase,
    importer,
    projectId,
    file,
    async () => reading,
    insertExecution(supabase, projectId, entryId, index),
  );
  return imported.ok ? { ok: true } : imported;
}

/** Site meeting minutes (PDF with native text or .docx), with the meeting a person confirmed. */
export async function importMinutesFile(
  supabase: Client,
  projectId: string,
  file: { name: string; type: string; bytes: Uint8Array },
  options: z.input<typeof minutesSchema>,
): Promise<PhaseImportResult> {
  const minutes = minutesSchema.parse(options);
  const importer = await importerOf(supabase, projectId, "site_minutes");
  if (!importer) return { ok: false, error: "forbidden" };
  return importFile(
    supabase,
    importer,
    projectId,
    file,
    async () => ({
      fragments: await splitSpecification(file.bytes),
      sourceEntries: null,
      notRead: [],
    }),
    ({ fileName, digest, path, reading }) =>
      supabase.rpc("import_site_minutes", {
        p_project_id: projectId,
        p_file_name: fileName,
        p_sha256: digest,
        p_storage_path: path,
        p_fragments: fragmentRows(reading.fragments),
        p_meeting_number: minutes.meetingNumber,
        p_meeting_on: minutes.meetingOn ?? undefined,
        p_work_package_ids: minutes.workPackageIds,
        p_language: detectLanguage(reading.fragments.map((f) => f.text)),
      }),
  );
}

const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/**
 * Reads a file the design office deposited (R12, `index_file`): its stored bytes, checked against
 * the digest recorded at the deposit, are imported as the execution document of that entry and
 * index, as if a person had uploaded them again (R15), with the caller's own rights. Independent
 * audit of 1.2, bug 2: the deposit was otherwise never read by the inventory (R19), the datasheet
 * comparison (R22) or the tag reading (R21).
 */
export async function readDepositFile(
  supabase: Client,
  fileId: string,
): Promise<PhaseImportResult | { ok: false; error: "depositSameAsEarlier" }> {
  const row = await supabase
    .from("index_file")
    .select("project_id, entry_id, index_label, file_name, sha256, storage_path")
    .eq("id", fileId)
    .maybeSingle();
  if (row.error) throw new Error(row.error.message);
  if (!row.data) return { ok: false, error: "forbidden" };
  // Who may not import this entry's file is refused before anything is read.
  if (!(await importerOf(supabase, row.data.project_id, "execution_document", row.data.entry_id)))
    return { ok: false, error: "forbidden" };
  const stored = await supabase.storage.from("documents").download(row.data.storage_path);
  if (stored.error) return { ok: false, error: "forbidden" };
  const bytes = new Uint8Array(await stored.data.arrayBuffer());
  // Bytes that are not the deposited ones are never read in their place.
  if (sha256(bytes) !== row.data.sha256) return { ok: false, error: "forbidden" };
  const extension = row.data.file_name.split(".").pop()?.toLowerCase() ?? "";
  const result = await importExecutionFile(
    supabase,
    row.data.project_id,
    { name: row.data.file_name, type: TYPES[extension] ?? "", bytes },
    { entryId: row.data.entry_id, index: row.data.index_label },
  );
  if (!result.ok || !result.duplicate) return result;
  // The same bytes already in the project as another document: they are not this index's read.
  const same = await sameIndexDocument(
    supabase,
    result.documentId,
    row.data.entry_id,
    row.data.index_label,
  );
  return same ? result : { ok: false, error: "depositSameAsEarlier" };
}
