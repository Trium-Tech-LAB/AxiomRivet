import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { ImportError } from "../import-error";
import { importerOf } from "../imports/importer.server";
import { type ClassificationModel, LlmError } from "../llm";
import { sha256, type UploadErrorCode } from "../specification/import.server";
import { expandDrop } from "./archive";
import {
  classifyByRules,
  looksLikeStandard,
  type Proposal,
  validDate,
  type WorkPackageRef,
} from "./classify";
import { buildClassifyPrompt, CLASSIFY_PROMPT_VERSION } from "./prompt";
import { type Reading, readSample } from "./sample.server";

export { SHEET_PREVIEW, type SheetRows } from "./sample.server";

type Client = SupabaseClient<Database>;

/** A drop can be confirmed this long after it was staged; its unconfirmed bytes go after twice. */
export const INTAKE_TTL_HOURS = 24;
/** Files sent to the model per drop, so that one drop never runs unbounded calls. */
export const MAX_MODEL_FILES = 20;
const MODEL_CONCURRENCY = 4;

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
  // Who may not import a contract piece (may_import) is refused before a byte is unpacked or a
  // model is called.
  const importer = await importerOf(supabase, projectId, "contract_piece");
  if (!importer) return { ok: false, error: "forbidden" };
  let files: ReturnType<typeof expandDrop>;
  try {
    files = expandDrop(dropped);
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
  for (const [digest, bytes] of kept)
    await importer.store(digest, bytes, "application/octet-stream");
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
