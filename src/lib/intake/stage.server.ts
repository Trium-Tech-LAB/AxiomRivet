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
import { matchPattern, type NamingPattern } from "./patterns";
import { buildClassifyPrompt, CLASSIFY_PROMPT_VERSION, type ClassifyExample } from "./prompt";
import { type Reading, readSample } from "./sample.server";

export { SHEET_PREVIEW, type SheetRows } from "./sample.server";

type Client = SupabaseClient<Database>;

/**
 * A drop can be confirmed this long after it was staged (R8's 24 hours, raised to an upload
 * batch's 72 hours by R126); its unconfirmed bytes go after that.
 */
export const INTAKE_TTL_HOURS = 72;
/** Files sent to the model per drop, so that one drop never runs unbounded calls. */
export const MAX_MODEL_FILES = 20;
const MODEL_CONCURRENCY = 4;

/** Errors after which nothing can be imported: the bytes are not kept. */
const BLOCKING = new Set(["unsupportedFormat", "legacyWordFormat", "fileTooLarge"]);

type Staged = {
  path: string;
  bytes: Uint8Array;
  sha256: string;
  byteSize: number;
  reading: Reading;
  proposal: Proposal;
  origin: "rule" | "pattern" | "model" | null;
  model: string | null;
  patternId: string | null;
};

/** The deployment's naming patterns (R133), in force or withdrawn, in the order they apply. */
export async function patternsOf(supabase: Client): Promise<NamingPattern[]> {
  const { data, error } = await supabase.rpc("classification_patterns");
  if (error) throw new Error(error.message);
  return (data ?? []).map((p) => ({
    id: p.id,
    position: p.position,
    token: p.token,
    kind: p.kind,
    inForce: p.in_force,
  }));
}

/** Confirmed pieces closest to a file, among those the person reads (R132). */
export type ExampleSource = (name: string, text: string) => Promise<ClassifyExample[]>;

/** The examples of R132, read under the caller's session: row-level security decides. */
export const examplesOf =
  (supabase: Client): ExampleSource =>
  async (name, text) => {
    const { data, error } = await supabase.rpc("classification_examples", {
      p_name: name,
      p_text: text,
    });
    // Without examples the file is still classified, as before R132.
    if (error) {
      console.warn(`intake: examples not read: ${error.code}`);
      return [];
    }
    return (data ?? []).map((e) => ({
      fileName: e.file_name,
      firstLines: e.first_lines,
      kind: e.kind,
    }));
  };

/** The model fills what the rules left open, for the first MAX_MODEL_FILES files with text. */
async function proposeWithModel(
  model: ClassificationModel,
  staged: Staged[],
  workPackages: WorkPackageRef[],
  examples: ExampleSource | null,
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
    const name = file.path.replace(/^.*\//, "");
    try {
      answer = await model.classifyPiece(
        buildClassifyPrompt({
          name,
          workPackageCodes: workPackages.map((wp) => wp.code),
          text: file.reading.text,
          examples: examples ? await examples(name, file.reading.text) : [],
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

/** One file to stage: its bytes, or only its declared digest and size when they were not kept. */
export type StageItem = {
  path: string;
  bytes: Uint8Array;
  error: string | null;
  sha256?: string;
  byteSize?: number;
};

/** The work packages of a project, for the rules and the model's proposals. */
export async function workPackagesOf(supabase: Client, projectId: string) {
  const packages = await supabase
    .from("work_package")
    .select("id, code")
    .eq("project_id", projectId)
    .order("code");
  if (packages.error) throw new Error(packages.error.message);
  return (packages.data ?? []) as WorkPackageRef[];
}

/**
 * Reads and classifies files as R8 does: the rules first, then the model for at most
 * MAX_MODEL_FILES of them. Answers the rows `stage_intake` takes, in order, and the bytes to keep
 * under their digest. `model` is null when no provider is configured.
 */
export async function classifyForStaging(
  model: ClassificationModel | null,
  workPackages: WorkPackageRef[],
  files: StageItem[],
  examples: ExampleSource | null = null,
  patterns: NamingPattern[] = [],
) {
  const staged: Staged[] = [];
  for (const file of files) {
    let reading = file.error
      ? { error: file.error, text: "", sheets: null }
      : await readSample(file.path, file.bytes);
    const proposal = classifyByRules(file.path, reading.text, workPackages);
    // A standard goes to the references screen; its words never reach the model (R17).
    if (proposal.kind === null && !reading.error && looksLikeStandard(file.path, reading.text))
      reading = { error: "referenceText", text: "", sheets: null };
    // R133: after the built-in rules, a pattern the administrator validated, on the name alone.
    const pattern =
      proposal.kind === null && reading.error !== "referenceText"
        ? matchPattern(file.path, patterns)
        : null;
    if (pattern) proposal.kind = pattern.kind as Proposal["kind"];
    staged.push({
      path: file.path,
      bytes: file.bytes,
      sha256: file.sha256 ?? sha256(file.bytes),
      byteSize: file.byteSize ?? file.bytes.length,
      reading,
      proposal,
      origin: pattern ? "pattern" : proposal.kind ? "rule" : null,
      model: null,
      patternId: pattern?.id ?? null,
    });
  }
  if (model) await proposeWithModel(model, staged, workPackages, examples);
  const rows = staged.map((s, ordinal) => ({
    ordinal,
    // An archive's entry path comes after the archive's own (each up to 1000 characters).
    path: s.path.slice(0, 1000),
    file_name: (s.path.replace(/^.*\//, "").trim() || "file").slice(0, 255),
    sha256: s.sha256,
    byte_size: s.byteSize,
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
    pattern_id: s.patternId,
  }));
  // The bytes wait under the import's own path; an object already there has the same content.
  // A file that came without its bytes (refused, too large, not received) keeps none.
  const kept = new Map(
    staged
      .filter((s, i) => !files[i]?.error && !BLOCKING.has(s.reading.error ?? ""))
      .map((s) => [s.sha256, s.bytes]),
  );
  return { rows, kept };
}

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

  const { rows, kept } = await classifyForStaging(
    model,
    await workPackagesOf(supabase, projectId),
    files,
    examplesOf(supabase),
    await patternsOf(supabase),
  );
  const batchId = randomUUID();
  const { error } = await supabase.rpc("stage_intake", {
    p_project_id: projectId,
    p_batch_id: batchId,
    p_files: rows,
  });
  if (error?.code === "42501") return { ok: false, error: "forbidden" };
  if (error) throw new Error(error.message);
  for (const [digest, bytes] of kept)
    await importer.store(digest, bytes, "application/octet-stream");
  return { ok: true, batchId, files: rows.length };
}

/**
 * Removes from storage the bytes of staged files nobody confirmed within the confirmation
 * window. The rows stay (insert-only): a model proposal remains open to feedback and audit.
 */
export async function purgeExpiredIntake(service: Client, olderThan = `${INTAKE_TTL_HOURS} hours`) {
  const expired = await service.rpc("intake_expired_objects", { p_older_than: olderThan });
  if (expired.error) throw new Error(expired.error.message);
  const names = expired.data ?? [];
  for (let i = 0; i < names.length; i += 500) {
    const removed = await service.storage.from("documents").remove(names.slice(i, i + 500));
    if (removed.error) throw new Error(removed.error.message);
  }
  return names.length;
}
