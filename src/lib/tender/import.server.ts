// R86: the tender file enters apart from the contract baseline. A drop is examined in memory and
// nothing of it is kept; what a person confirms is sent again with their decisions, read, stored
// in the bucket `tender` and recorded by `import_tender_piece`.
//
// No session can write or read that bucket: the server stores and serves the bytes with its own
// key, and only through a `TenderStore`, which exists only once `writes_tender` or a row read
// under the caller's own policies answered for the caller's session. No model is called here.
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "../database.types";
import { ImportError, type ImportErrorCode, startsWith } from "../import-error";
import { type DroppedFile, expandDrop, INTAKE_LIMITS } from "../intake/archive";
import type { WorkPackageRef } from "../intake/classify";
import { readSample, type SheetRows } from "../intake/sample.server";
import { serviceClient } from "../service.server";
import { sha256 } from "../specification/import.server";
import { detectLanguage } from "../specification/language";
import { type FragmentDraft, readPdfLines, splitDocx, splitPdfLines } from "../specification/split";
import { cleanText } from "../text";
import { receivedBytes } from "../upload/batch.server";
import { classifyTenderFile, type TenderProposal } from "./classify";
import { TENDER_KINDS, TENDER_PIECE_KINDS, TENDER_STANDINGS } from "./kinds";
import { parseTenderRows, previewCell, type TenderRowDraft } from "./rows";

type Client = SupabaseClient<Database>;

export const TENDER_BUCKET = "tender";

export type TenderErrorCode =
  | ImportErrorCode
  | "fileTooLarge"
  | "missingFile"
  | "forbidden"
  /** A workbook is read row by row: a person maps its designation column first. */
  | "mappingRequired"
  | "alreadyInTender"
  /** The storage refused the bytes: nothing of the file was recorded. */
  | "notStored"
  /** A decision names a file that is not in what was sent with it. */
  | "notInDrop"
  /** R137: two picked files sent through the API carry the same path; they go one at a time. */
  | "samePathTwice";

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];
const DIGEST = /^[0-9a-f]{64}$/;
const extension = (path: string) => /\.([^./]{1,5})$/.exec(path)?.[1]?.toLowerCase() ?? "";
const nameOf = (path: string) =>
  (cleanText(path).replace(/^.*\//, "").trim() || "file").slice(0, 255);

/** Refusals after which a file cannot enter the tender file. */
const BLOCKING = new Set(["unsupportedFormat", "legacyWordFormat", "fileTooLarge"]);

/** Whether the caller's own session writes the tender file of the project. */
async function writesTender(supabase: Client, projectId: string) {
  // The object's folder is the project id as the database writes it.
  if (projectId !== projectId.toLowerCase()) return false;
  const allowed = await supabase.rpc("writes_tender", { p_project_id: projectId });
  if (allowed.error) throw new Error(`writes_tender: ${allowed.error.code}`);
  return allowed.data === true;
}

/** Stores the bytes under their digest. `created` is false when the object was already there. */
async function store(projectId: string, digest: string, bytes: Uint8Array) {
  if (!DIGEST.test(digest)) throw new Error("a tender object is named by its digest");
  const stored = await serviceClient()
    .storage.from(TENDER_BUCKET)
    .upload(`${projectId}/${digest}`, bytes, { contentType: "application/octet-stream" });
  if (!stored.error) return { ok: true as const, created: true };
  // An object already there has the same digest, hence the same content.
  if (/exists/i.test(stored.error.message)) return { ok: true as const, created: false };
  return { ok: false as const, created: false };
}

/**
 * The bytes of a tender piece, for the caller's session: the row is read under the caller's own
 * policies first, on every request, and the bytes are returned, never a link to them.
 */
export async function readTenderPieceFile(supabase: Client, pieceId: string) {
  const piece = await supabase
    .from("tender_piece")
    .select("file_name, storage_path")
    .eq("id", pieceId)
    .maybeSingle();
  if (piece.error) throw new Error(`tender_piece: ${piece.error.code}`);
  if (!piece.data) return null;
  const object = await serviceClient()
    .storage.from(TENDER_BUCKET)
    .download(piece.data.storage_path);
  if (object.error) return null;
  return { fileName: piece.data.file_name, bytes: new Uint8Array(await object.data.arrayBuffer()) };
}

function expand(dropped: DroppedFile[]) {
  try {
    const files = expandDrop(dropped);
    return files.length === 0
      ? { ok: false as const, error: "missingFile" as const }
      : { ok: true as const, files };
  } catch (error) {
    if (error instanceof ImportError) return { ok: false as const, error: error.code };
    throw error;
  }
}

export type ExaminedFile = {
  path: string;
  sha256: string;
  /** Why the file cannot be imported, or what of it will not be read. */
  readError: string | null;
  blocked: boolean;
  proposal: TenderProposal;
  /** First rows of a workbook, digits masked, to map its columns from. Not stored. */
  sheets: SheetRows[] | null;
  /** Already a piece of this tender file. */
  inTender: boolean;
  /** The same bytes are a piece of the contract baseline. */
  inBaseline: boolean;
  /** The path of an earlier file of this drop holding the same bytes. */
  duplicateOf: string | null;
};

export type ExamineResult =
  | { ok: true; files: ExaminedFile[] }
  | { ok: false; error: TenderErrorCode };

/**
 * Reads a drop and proposes, by rules only, what each file is. Nothing is stored: neither a
 * byte nor a row. The answer goes to the person who sent the files, and to nobody else.
 */
export async function examineTenderDrop(
  supabase: Client,
  projectId: string,
  dropped: DroppedFile[],
): Promise<ExamineResult> {
  // Refused before a byte is unpacked.
  if (!(await writesTender(supabase, projectId))) return { ok: false, error: "forbidden" };
  const expanded = expand(dropped);
  if (!expanded.ok) return expanded;

  const packages = await supabase
    .from("work_package")
    .select("id, code")
    .eq("project_id", projectId)
    .order("code");
  if (packages.error) throw new Error(`work_package: ${packages.error.code}`);
  const workPackages: WorkPackageRef[] = packages.data ?? [];

  const digests = expanded.files.map((f) => sha256(f.bytes));
  const unique = [...new Set(digests)];
  const [tender, baseline] = await Promise.all([
    supabase.from("tender_piece").select("sha256").eq("project_id", projectId).in("sha256", unique),
    supabase
      .from("document")
      .select("sha256")
      .eq("project_id", projectId)
      .in("phase", ["contract", "change_order"])
      .in("sha256", unique),
  ]);
  if (tender.error) throw new Error(`tender_piece: ${tender.error.code}`);
  if (baseline.error) throw new Error(`document: ${baseline.error.code}`);
  const inTender = new Set(tender.data.map((p) => p.sha256));
  const inBaseline = new Set(baseline.data.map((d) => d.sha256));

  const first = new Map<string, string>();
  const files: ExaminedFile[] = [];
  for (const [i, file] of expanded.files.entries()) {
    const digest = digests[i] as string;
    const reading = file.error
      ? { error: file.error, text: "", sheets: null }
      : await readSample(file.path, file.bytes);
    files.push({
      path: file.path,
      sha256: digest,
      readError: reading.error,
      blocked: BLOCKING.has(reading.error ?? ""),
      proposal: classifyTenderFile(file.path, reading.text, workPackages),
      sheets:
        reading.sheets?.map((s) => ({
          name: s.name,
          rows: s.rows.map((r) => r.map(previewCell)),
        })) ?? null,
      inTender: inTender.has(digest),
      inBaseline: inBaseline.has(digest),
      duplicateOf: first.get(digest) ?? null,
    });
    if (!first.has(digest)) first.set(digest, file.path);
  }
  return { ok: true, files };
}

const column = z.string().regex(/^[A-Z]{1,3}$/);

/** What a person decided for one file of the drop, named by the digest of its bytes. */
export const tenderDecisionSchema = z
  .object({
    sha256: z.string().regex(DIGEST),
    kind: z.enum(TENDER_KINDS),
    kindLabel: z
      .string()
      .transform((label) => cleanText(label).trim())
      .pipe(z.string().min(1).max(200))
      .nullish(),
    // Recorded by a person for each piece, never proposed.
    standing: z.enum(TENDER_STANDINGS),
    pieceKind: z.enum(TENDER_PIECE_KINDS).nullish(),
    index: z
      .string()
      .regex(/^[A-Z0-9]{1,3}$/)
      .nullish(),
    datedOn: z.iso.date().nullish(),
    workPackageIds: z.array(z.uuid()).max(50).default([]),
    // A workbook, read row by row from the mapped columns.
    rows: z
      .object({
        sheet: z.string().min(1).max(31),
        headerRow: z.number().int().min(1).max(1_048_576).nullish(),
        mapping: z.object({
          designation: column,
          article: column.nullish(),
          unit: column.nullish(),
          quantity: column.nullish(),
          // Read only to tell what each cell holds, never its value.
          price: column.nullish(),
        }),
      })
      .nullish(),
  })
  .refine((d) => (d.kind === "other") === Boolean(d.kindLabel))
  .refine((d) => (d.kind === "tender_document") === Boolean(d.pieceKind))
  // The price column is no other column: mapped twice, its values would be read as text.
  .refine((d) => {
    const m = d.rows?.mapping;
    return !m?.price || ![m.designation, m.article, m.unit, m.quantity].includes(m.price);
  });
export type TenderDecision = z.input<typeof tenderDecisionSchema>;

type Read = {
  fragments: (FragmentDraft | TenderRowDraft)[];
  sourceEntries: number | null;
  skipped: unknown[];
  pageCount: number | null;
  pagesWithoutText: number[];
};

/** The fragments of one piece. A drawing is stored and not read; so is a page without text. */
async function readPiece(
  path: string,
  bytes: Uint8Array,
  decision: z.output<typeof tenderDecisionSchema>,
): Promise<Read> {
  const none = { sourceEntries: null, skipped: [], pageCount: null, pagesWithoutText: [] };
  if (startsWith(bytes, PDF)) {
    if (decision.pieceKind === "drawing") return { ...none, fragments: [] };
    const pdf = await readPdfLines(bytes, { allowNoText: true });
    return {
      ...none,
      fragments: splitPdfLines(pdf.lines),
      pageCount: pdf.pageCount,
      pagesWithoutText: pdf.pagesWithoutText,
    };
  }
  if (decision.pieceKind === "drawing") throw new ImportError("unsupportedFormat");
  if (extension(path) === "xlsx") {
    if (!decision.rows) throw new TenderRefusal("mappingRequired");
    const reading = await parseTenderRows(
      bytes,
      decision.rows.sheet,
      decision.rows.mapping,
      decision.rows.headerRow,
    );
    return {
      ...none,
      fragments: reading.fragments,
      sourceEntries: reading.sourceEntries,
      skipped: reading.skipped,
    };
  }
  if (extension(path) !== "docx") throw new ImportError("unsupportedFormat");
  const fragments = await splitDocx(bytes);
  if (fragments.length === 0) throw new ImportError("emptyDocument");
  return { ...none, fragments };
}

class TenderRefusal extends Error {
  constructor(readonly code: TenderErrorCode) {
    super(code);
  }
}

export type TenderOutcome = { sha256: string; path: string | null } & (
  | {
      ok: true;
      pieceId: string;
      fragments: number;
      skipped: number;
      pagesWithoutText: number;
    }
  | { ok: false; error: TenderErrorCode }
);

export type ImportTenderResult =
  | { ok: true; outcomes: TenderOutcome[] }
  | { ok: false; error: TenderErrorCode };

/**
 * Imports the files of a drop a person decided on. Each piece is read, its bytes stored, then
 * recorded with its fragments in one transaction; a file that fails leaves the others alone and
 * nothing of it behind. A refusal is a code: no message of a reader or of the database, which
 * could quote a cell, reaches the answer or the log.
 */
export async function importTenderDrop(
  supabase: Client,
  projectId: string,
  dropped: DroppedFile[],
  decisions: TenderDecision[],
): Promise<ImportTenderResult> {
  if (!(await writesTender(supabase, projectId))) return { ok: false, error: "forbidden" };
  const parsed = z.array(tenderDecisionSchema).max(300).parse(decisions);
  const expanded = expand(dropped);
  if (!expanded.ok) return expanded;
  const byDigest = new Map<string, (typeof expanded.files)[number]>();
  for (const file of expanded.files) {
    const digest = sha256(file.bytes);
    if (!byDigest.has(digest)) byDigest.set(digest, file);
  }

  const outcomes: TenderOutcome[] = [];
  const seen = new Set<string>();
  for (const decision of parsed) {
    if (seen.has(decision.sha256)) continue;
    seen.add(decision.sha256);
    const file = byDigest.get(decision.sha256);
    const refused = (error: TenderErrorCode): TenderOutcome => ({
      sha256: decision.sha256,
      path: file?.path ?? null,
      ok: false,
      error,
    });
    if (!file) {
      outcomes.push(refused("notInDrop"));
      continue;
    }
    if (file.error) {
      outcomes.push(refused(file.error));
      continue;
    }
    // The right is asked again for each file: an import lasts, and an account withdrawn
    // meanwhile stores nothing more.
    if (!(await writesTender(supabase, projectId))) {
      outcomes.push(refused("forbidden"));
      continue;
    }
    const existing = await supabase
      .from("tender_piece")
      .select("id")
      .eq("project_id", projectId)
      .eq("sha256", decision.sha256)
      .maybeSingle();
    if (existing.error) throw new Error(`tender_piece: ${existing.error.code}`);
    if (existing.data) {
      // The same bytes, stored again if an earlier attempt left the piece without them.
      await store(projectId, decision.sha256, file.bytes);
      outcomes.push(refused("alreadyInTender"));
      continue;
    }

    let read: Read;
    try {
      read = await readPiece(file.path, file.bytes, decision);
    } catch (error) {
      if (error instanceof ImportError || error instanceof TenderRefusal) {
        outcomes.push(refused(error.code));
        continue;
      }
      // A reader's own message may quote what it was reading.
      console.warn("tender: a piece could not be read");
      outcomes.push(refused("unsupportedFormat"));
      continue;
    }

    const stored = await store(projectId, decision.sha256, file.bytes);
    if (!stored.ok) {
      outcomes.push(refused("notStored"));
      continue;
    }
    const imported = await supabase.rpc("import_tender_piece", {
      p_project_id: projectId,
      p_file_name: nameOf(file.path),
      p_sha256: decision.sha256,
      p_kind: decision.kind,
      p_standing: decision.standing,
      p_fragments: read.fragments.map((f) => ({
        ordinal: f.ordinal,
        section_path: f.sectionPath,
        article: f.article,
        page: f.page,
        text: f.text,
        sheet: f.sheet ?? null,
        row_number: f.rowNumber ?? null,
        cell: f.cell ?? null,
        unit: "unit" in f ? f.unit : null,
        quantity: "quantity" in f ? f.quantity : null,
        price_state: "priceState" in f ? f.priceState : null,
        price_mention: "priceMention" in f ? f.priceMention : null,
      })),
      p_kind_label: decision.kind === "other" ? (decision.kindLabel ?? undefined) : undefined,
      p_piece_kind: decision.pieceKind ?? undefined,
      p_piece_index:
        decision.kind === "tender_document" ? (decision.index ?? undefined) : undefined,
      p_dated_on: decision.datedOn ?? undefined,
      p_work_package_ids: decision.workPackageIds,
      p_source_entry_count: read.sourceEntries ?? undefined,
      p_skipped_entries: read.skipped as never,
      p_page_count: read.pageCount ?? undefined,
      p_pages_without_text: read.pagesWithoutText,
      p_language: detectLanguage(read.fragments.map((f) => f.text)),
    });
    if (imported.error) {
      // Bytes this very call created, for a piece that was not recorded, do not stay behind.
      // Bytes that were already there are another piece's, or another import's under way: they
      // are never removed, whatever the refusal (an account withdrawn meanwhile reads no piece,
      // and would otherwise take an existing one for a new one).
      if (stored.created && !["23505", "42501"].includes(imported.error.code))
        await serviceClient()
          .storage.from(TENDER_BUCKET)
          .remove([`${projectId}/${decision.sha256}`]);
      console.warn(`tender: a piece was not recorded (${imported.error.code})`);
      outcomes.push(
        refused(
          imported.error.code === "23505"
            ? "alreadyInTender"
            : imported.error.code === "42501"
              ? "forbidden"
              : "unsupportedFormat",
        ),
      );
      continue;
    }
    outcomes.push({
      sha256: decision.sha256,
      path: file.path,
      ok: true,
      pieceId: imported.data,
      fragments: read.fragments.length,
      skipped: read.skipped.length,
      pagesWithoutText: read.pagesWithoutText.length,
    });
  }
  return { ok: true, outcomes };
}

/** R137: a file the caller sent through the API for this tender file, waiting for them. */
export type TenderUpload = {
  batchId: string;
  ordinal: number;
  path: string;
  size: number;
  sha256: string;
  tokenName: string | null;
  sentAt: string;
  expiresAt: string;
};

/** Files of the API examined or imported at once: R86's screen examines a drop as one request. */
export const TENDER_UPLOADS_AT_ONCE = 20;

/**
 * R137: the files the caller sent through the API for the project's tender file and that are not
 * pieces yet, or null for an account that does not write it. Never another person's files.
 */
export async function tenderUploadsWaiting(
  supabase: Client,
  projectId: string,
): Promise<TenderUpload[] | null> {
  if (!(await writesTender(supabase, projectId))) return null;
  const out: TenderUpload[] = [];
  // PostgREST answers at most 1000 rows per request: a batch of 3,000 files is read in pages.
  for (let from = 0; ; from += 1000) {
    const rows = await supabase
      .rpc("tender_uploads_waiting", { p_project_id: projectId })
      .range(from, from + 999);
    if (rows.error) {
      if (rows.error.code === "42501") return null;
      throw new Error(`tender_uploads_waiting: ${rows.error.code}`);
    }
    for (const r of rows.data ?? [])
      out.push({
        batchId: r.batch_id,
        ordinal: r.ordinal,
        path: r.path,
        size: Number(r.byte_size),
        sha256: r.sha256,
        tokenName: r.token_name,
        sentAt: r.sent_at,
        expiresAt: r.expires_at,
      });
    if ((rows.data ?? []).length < 1000) return out;
  }
}

export type PickedUpload = { batchId: string; ordinal: number };

/**
 * The bytes of the files picked among those waiting for the caller, as a drop of R86. A file no
 * longer waiting (imported, purged, another person's) is not in it: its decision answers
 * `notInDrop`, as a file missing from a drop does. Two picked files of the same path are refused:
 * the screen keys its decisions by path, so they would share one; they are examined one at a time.
 */
async function uploadsAsDrop(
  supabase: Client,
  projectId: string,
  picked: PickedUpload[],
): Promise<{ ok: true; dropped: DroppedFile[] } | { ok: false; error: TenderErrorCode }> {
  if (picked.length === 0) return { ok: false, error: "missingFile" };
  if (picked.length > TENDER_UPLOADS_AT_ONCE) return { ok: false, error: "dropTooLarge" };
  const waiting = await tenderUploadsWaiting(supabase, projectId);
  if (waiting === null) return { ok: false, error: "forbidden" };
  const byKey = new Map(waiting.map((w) => [`${w.batchId}/${w.ordinal}`, w]));
  const dropped: DroppedFile[] = [];
  const paths = new Set<string>();
  let total = 0;
  for (const p of picked) {
    const file = byKey.get(`${p.batchId.toLowerCase()}/${p.ordinal}`);
    if (!file) continue;
    if (paths.has(file.path)) return { ok: false, error: "samePathTwice" };
    paths.add(file.path);
    total += file.size;
    if (total > INTAKE_LIMITS.maxTotalBytes) return { ok: false, error: "dropTooLarge" };
    const bytes = await receivedBytes(file.batchId, file.ordinal, file.sha256);
    if (bytes) dropped.push({ path: file.path, bytes });
  }
  if (dropped.length === 0) return { ok: false, error: "missingFile" };
  return { ok: true, dropped };
}

/** R137: what each picked file sent through the API is, by rules only. Nothing is stored. */
export async function examineTenderUploads(
  supabase: Client,
  projectId: string,
  picked: PickedUpload[],
): Promise<ExamineResult> {
  const drop = await uploadsAsDrop(supabase, projectId, picked);
  if (!drop.ok) return drop;
  return examineTenderDrop(supabase, projectId, drop.dropped);
}

/** R137: imports the picked files sent through the API with the person's decisions, as R86 does. */
export async function importTenderUploads(
  supabase: Client,
  projectId: string,
  picked: PickedUpload[],
  decisions: TenderDecision[],
): Promise<ImportTenderResult> {
  const drop = await uploadsAsDrop(supabase, projectId, picked);
  if (!drop.ok) return drop;
  return importTenderDrop(supabase, projectId, drop.dropped, decisions);
}
