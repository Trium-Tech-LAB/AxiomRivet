import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import mammoth from "mammoth";
import { getDocumentProxy } from "unpdf";
import { cellText, loadWorkbook } from "../comments/xlsx";
import type { Database } from "../database.types";
import {
  ImportError,
  type ImportErrorCode,
  requireZipWithinLimits,
  startsWith,
} from "../import-error";
import { type ClassificationModel, LlmError } from "../llm";
import { sha256, type UploadErrorCode } from "../specification/import.server";
import { cleanText } from "../text";
import { INTAKE_LIMITS, isJunk, unpackZip } from "./archive";
import {
  classifyByRules,
  looksLikeStandard,
  type Proposal,
  TEXT_SAMPLE_CHARS,
  validDate,
  type WorkPackageRef,
} from "./classify";
import { buildClassifyPrompt, CLASSIFY_PROMPT_VERSION } from "./prompt";

type Client = SupabaseClient<Database>;

/** A drop can be confirmed this long after it was staged; its unconfirmed bytes go after twice. */
export const INTAKE_TTL_HOURS = 24;
/** Files sent to the model per drop, so that one drop never runs unbounded calls. */
export const MAX_MODEL_FILES = 20;
const MODEL_CONCURRENCY = 4;
/**
 * First rows and columns kept of each sheet, for the DPGF header row and columns, within `bytes` of
 * JSON: the column takes 200000 octets of jsonb text, which adds a space after each separator.
 */
export const SHEET_PREVIEW = { sheets: 10, rows: 20, columns: 12, chars: 100, bytes: 150_000 };

export type SheetRows = { name: string; rows: string[][] };

type Reading = { error: string | null; text: string; sheets: SheetRows[] | null };

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];
const OLE2 = [0xd0, 0xcf, 0x11, 0xe0];
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const extension = (path: string) => /\.([^./]{1,5})$/.exec(path)?.[1]?.toLowerCase() ?? "";

/** The text the rules and the model read; never stored. */
async function readSample(path: string, bytes: Uint8Array): Promise<Reading> {
  const failed = (error: ImportErrorCode) => ({ error, text: "", sheets: null });
  try {
    if (startsWith(bytes, PDF)) {
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      const content = await (await pdf.getPage(1)).getTextContent();
      const text = cleanText(
        content.items.map((item) => ("str" in item ? item.str : "")).join(" "),
      ).slice(0, TEXT_SAMPLE_CHARS);
      return {
        error: text.replace(/\s/g, "").length < 20 ? "pdfWithoutText" : null,
        text,
        sheets: null,
      };
    }
    if (startsWith(bytes, OLE2)) return failed("legacyWordFormat");
    if (!startsWith(bytes, ZIP)) return failed("unsupportedFormat");
    const ext = extension(path);
    if (ext === "docx") {
      requireZipWithinLimits(bytes);
      const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
      return { error: null, text: cleanText(value).slice(0, TEXT_SAMPLE_CHARS), sheets: null };
    }
    if (ext === "xlsx") {
      const workbook = await loadWorkbook(bytes);
      const sheets = workbook.worksheets.slice(0, SHEET_PREVIEW.sheets).map((sheet) => ({
        name: sheet.name,
        rows: Array.from({ length: Math.min(sheet.rowCount, SHEET_PREVIEW.rows) }, (_, r) =>
          Array.from({ length: SHEET_PREVIEW.columns }, (_, c) =>
            (cellText(sheet.getCell(r + 1, c + 1)) ?? "").slice(0, SHEET_PREVIEW.chars),
          ),
        ),
      }));
      const text = sheets
        .flatMap((s) => [s.name, ...s.rows.map((row) => row.filter(Boolean).join(" "))])
        .join("\n")
        .slice(0, TEXT_SAMPLE_CHARS);
      // Escaped or multi-byte cells can outgrow the column: the last rows go, then the last sheets.
      while (Buffer.byteLength(JSON.stringify(sheets)) > SHEET_PREVIEW.bytes) {
        const last = sheets[sheets.length - 1] as SheetRows;
        if (last.rows.length > 1) last.rows.pop();
        else sheets.pop();
      }
      return { error: null, text, sheets };
    }
    return failed("unsupportedFormat");
  } catch (error) {
    if (error instanceof ImportError) return failed(error.code);
    return failed("unsupportedFormat");
  }
}

/** Errors after which nothing can be imported: the bytes are not kept. */
const BLOCKING = new Set(["unsupportedFormat", "legacyWordFormat", "fileTooLarge"]);

type Staged = {
  path: string;
  bytes: Uint8Array;
  sha256: string;
  reading: Reading;
  proposal: Proposal;
  origin: "rule" | "model" | null;
  model: string | null;
};

/** The model fills what the rules left open, for the first MAX_MODEL_FILES files with text. */
async function proposeWithModel(
  model: ClassificationModel,
  staged: Staged[],
  workPackages: WorkPackageRef[],
) {
  const open = staged
    .filter(
      (s) =>
        s.proposal.kind === null && s.reading.text.trim() && !BLOCKING.has(s.reading.error ?? ""),
    )
    .slice(0, MAX_MODEL_FILES);
  let stopped = false;
  const ask = async (file: Staged) => {
    if (stopped) return;
    let answer: Awaited<ReturnType<ClassificationModel["classifyPiece"]>>;
    try {
      answer = await model.classifyPiece(
        buildClassifyPrompt({
          name: file.path.replace(/^.*\//, ""),
          workPackageCodes: workPackages.map((wp) => wp.code),
          text: file.reading.text,
        }),
      );
    } catch (error) {
      // A refused answer concerns this file; a cap, a provider or a network failure stops the
      // model for the rest of the drop. Either way the files stay listed, unclassified.
      if (!(error instanceof LlmError)) {
        stopped = true;
        console.warn(`intake: model stopped: ${(error as Error).message}`);
      }
      return;
    }
    if (answer.kind === "unknown") return;
    const p = file.proposal;
    p.kind = answer.kind;
    const code = answer.work_package.trim().toUpperCase();
    const wp = workPackages.find((w) => w.code.toUpperCase() === code);
    if (p.workPackageIds.length === 0 && wp) p.workPackageIds = [wp.id];
    const index = answer.index.trim().toUpperCase();
    if (!p.index && /^[A-Z0-9]{1,3}$/.test(index)) p.index = index;
    if (!p.datedOn && /^[12]\d{3}-\d{2}-\d{2}$/.test(answer.date))
      p.datedOn = validDate(...answer.date.split("-"));
    file.origin = "model";
    file.model = model.model;
  };
  for (let i = 0; i < open.length; i += MODEL_CONCURRENCY)
    await Promise.all(open.slice(i, i + MODEL_CONCURRENCY).map(ask));
}

export type StageResult =
  | { ok: true; batchId: string; files: number }
  | { ok: false; error: UploadErrorCode };

/**
 * Stages one drop: unpacks its archives, reads and classifies every file, records one intake row
 * per file and keeps the bytes of the readable ones under the path the import uses. Nothing enters
 * the baseline here. `model` is null when no provider is configured.
 */
export async function stageIntakeFiles(
  supabase: Client,
  model: ClassificationModel | null,
  projectId: string,
  dropped: { path: string; bytes: Uint8Array }[],
): Promise<StageResult> {
  // Only the project's owner may import a piece (document and storage policies): anyone else is
  // refused before a byte is unpacked or a model is called.
  const owner = await supabase.rpc("owns_project", { p_project_id: projectId });
  if (owner.error) throw new Error(owner.error.message);
  if (!owner.data) return { ok: false, error: "forbidden" };
  const files: { path: string; bytes: Uint8Array; error: string | null }[] = [];
  let total = 0;
  try {
    for (const item of dropped) {
      const path =
        cleanText(item.path).replace(/\\/g, "/").replace(/^\/+/, "").slice(0, 1000) || "file";
      if (isJunk(path)) continue;
      // An archive is unpacked within what is left of the drop's budget, never past it.
      const entries =
        extension(path) === "zip"
          ? unpackZip(path, item.bytes, {
              files: INTAKE_LIMITS.maxFiles - files.length,
              bytes: INTAKE_LIMITS.maxTotalBytes - total,
            })
          : [{ path, bytes: item.bytes }];
      for (const entry of entries) {
        total += entry.bytes.length;
        files.push({
          ...entry,
          error: entry.bytes.length > INTAKE_LIMITS.maxFileBytes ? "fileTooLarge" : null,
        });
      }
      if (files.length > INTAKE_LIMITS.maxFiles || total > INTAKE_LIMITS.maxTotalBytes)
        return { ok: false, error: "dropTooLarge" };
    }
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: error.code };
    throw error;
  }
  if (files.length === 0) return { ok: false, error: "missingFile" };

  const packages = await supabase
    .from("work_package")
    .select("id, code")
    .eq("project_id", projectId)
    .order("code");
  if (packages.error) throw new Error(packages.error.message);
  const workPackages = packages.data ?? [];

  const staged: Staged[] = [];
  for (const file of files) {
    let reading = file.error
      ? { error: file.error, text: "", sheets: null }
      : await readSample(file.path, file.bytes);
    const proposal = classifyByRules(file.path, reading.text, workPackages);
    // A standard goes to the references screen; its words never reach the model (R17).
    if (proposal.kind === null && !reading.error && looksLikeStandard(file.path, reading.text))
      reading = { error: "referenceText", text: "", sheets: null };
    staged.push({
      path: file.path,
      bytes: file.bytes,
      sha256: sha256(file.bytes),
      reading,
      proposal,
      origin: proposal.kind ? "rule" : null,
      model: null,
    });
  }
  if (model) await proposeWithModel(model, staged, workPackages);

  const batchId = randomUUID();
  const { error } = await supabase.rpc("stage_intake", {
    p_project_id: projectId,
    p_batch_id: batchId,
    p_files: staged.map((s, ordinal) => ({
      ordinal,
      // An archive's entry path comes after the archive's own (each up to 1000 characters).
      path: s.path.slice(0, 1000),
      file_name: (s.path.replace(/^.*\//, "").trim() || "file").slice(0, 255),
      sha256: s.sha256,
      byte_size: s.bytes.length,
      read_error: s.reading.error,
      kind: s.proposal.kind,
      kind_label: s.proposal.kind === "other" ? s.proposal.kindLabel : null,
      work_package_ids: s.proposal.workPackageIds,
      piece_index: s.proposal.index,
      dated_on: s.proposal.datedOn,
      origin: s.origin,
      model: s.model,
      prompt_version: s.origin === "model" ? CLASSIFY_PROMPT_VERSION : null,
      sheets: s.reading.sheets,
    })),
  });
  if (error?.code === "42501") return { ok: false, error: "forbidden" };
  if (error) throw new Error(error.message);

  // The bytes wait under the import's own path; an object already there has the same content.
  const kept = new Map(
    staged.filter((s) => !BLOCKING.has(s.reading.error ?? "")).map((s) => [s.sha256, s.bytes]),
  );
  for (const [digest, bytes] of kept) {
    const stored = await supabase.storage
      .from("documents")
      .upload(`${projectId}/${digest}`, bytes, { contentType: "application/octet-stream" });
    if (stored.error && !/exists/i.test(stored.error.message))
      throw new Error(stored.error.message);
  }
  return { ok: true, batchId, files: staged.length };
}

/**
 * Removes from storage the bytes of staged files nobody confirmed within twice the confirmation
 * window. The rows stay (insert-only): a model proposal remains open to feedback and audit.
 */
export async function purgeExpiredIntake(
  service: Client,
  olderThan = `${2 * INTAKE_TTL_HOURS} hours`,
) {
  const expired = await service.rpc("intake_expired_objects", { p_older_than: olderThan });
  if (expired.error) throw new Error(expired.error.message);
  const names = expired.data ?? [];
  for (let i = 0; i < names.length; i += 500) {
    const removed = await service.storage.from("documents").remove(names.slice(i, i + 500));
    if (removed.error) throw new Error(removed.error.message);
  }
  return names.length;
}
