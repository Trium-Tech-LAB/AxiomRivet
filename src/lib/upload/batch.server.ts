// R125-R126: upload batches on the server. The screen (and the API of R127) open a batch with
// its manifest, send each file in parts, close it, then advance the classification in slices.
// The database decides every right on the person's own session (migration
// 20270211102000_upload_batches.sql); the server's own client only moves bytes in the private
// bucket `uploads`, under names the database answered, and into the project's documents through
// R8's importer.

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { ImportError } from "../import-error";
import { importerOf } from "../imports/importer.server";
import { INTAKE_LIMITS, unpackZip } from "../intake/archive";
import { isJunk } from "../intake/junk";
import {
  classifyForStaging,
  examplesOf,
  patternsOf,
  purgeExpiredIntake,
  type StageItem,
  workPackagesOf,
} from "../intake/stage.server";
import type { ClassificationModel } from "../llm";
import { serviceClient } from "../service.server";
import {
  type BatchFile,
  type BatchReport,
  DROP_LIMITS,
  MAX_FILE_BYTES,
  type ManifestFile,
  partCount,
  SLICE_BYTES,
  SLICE_FILES,
  type UploadTarget,
} from "./limits";
import { cleanPath } from "./paths";

type Client = SupabaseClient<Database>;

const BUCKET = "uploads";

export type UploadError =
  | "forbidden"
  | "overLimits"
  | "closed"
  | "unexpected"
  | "partsMissing"
  | "busy"
  | "dailyCap"
  /** R138: a deposit names an entry that is not awaiting an index. */
  | "notAwaitingIndex"
  /** A declaration the database refuses as malformed (a deposit's index, a repeated one). */
  | "invalid";

/** A refusal of the database, as the caller is told it; anything else is a fault. */
export class UploadRefused extends Error {
  constructor(readonly code: UploadError) {
    super(code);
  }
}

const CODES: Record<string, UploadError> = {
  "42501": "forbidden",
  AR250: "overLimits",
  AR251: "closed",
  AR252: "unexpected",
  AR253: "partsMissing",
  // R129: the person's files or bytes of the day (batches through the API only).
  AR255: "dailyCap",
  // Two slices of one batch at once: the second waits for the next call.
  "23505": "busy",
  AR005: "notAwaitingIndex",
  "22023": "invalid",
};

function check<T>(result: { data: T; error: { code?: string; message: string } | null }): T {
  if (result.error) {
    const code = CODES[result.error.code ?? ""];
    if (code) throw new UploadRefused(code);
    throw new Error(result.error.message);
  }
  return result.data;
}

const hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/**
 * Refused (closed, forbidden) before the server stores a byte or calls the model for the batch:
 * the same checks as the writes that follow.
 */
async function requireOpen(supabase: Client, batchId: string) {
  check(await supabase.rpc("upload_batch_open", { p_batch_id: batchId }));
}

/**
 * One close or slice of a batch at a time in this process: a file of 50 MiB is assembled in
 * memory, and the same call made many times at once would hold as many copies.
 */
const running = new Map<string, Promise<unknown>>();
async function oneAtATime<T>(batchId: string, run: () => Promise<T>): Promise<T> {
  const before = running.get(batchId) ?? Promise.resolve();
  const next = before.catch(() => undefined).then(run);
  running.set(batchId, next);
  try {
    return await next;
  } finally {
    if (running.get(batchId) === next) running.delete(batchId);
  }
}

/** Where each declared file stands, in order. */
export async function batchFiles(supabase: Client, batchId: string): Promise<BatchFile[]> {
  batchId = batchId.toLowerCase();
  const out: BatchFile[] = [];
  // PostgREST answers at most 1000 rows per request: a batch of 3,000 files is read in pages.
  for (let from = 0; ; from += 1000) {
    const rows = check(
      await supabase.rpc("upload_batch_files", { p_batch_id: batchId }).range(from, from + 999),
    );
    for (const r of rows ?? [])
      out.push({
        ordinal: r.ordinal,
        path: r.path,
        size: Number(r.byte_size),
        sha256: r.sha256,
        skip: r.skip,
        parts: r.parts,
        received: r.received ?? [],
        ended: r.ended,
        refusal: r.refusal,
        staged: r.staged,
        intakeRows: r.intake_rows ?? 0,
      });
    if ((rows ?? []).length < 1000) return out;
  }
}

/**
 * Removes the bytes of batches past their 72 hours and records each purge. The database answers
 * at most 1,000 names per call: a batch is recorded as purged only once it answers with no object
 * left, after a later round.
 */
export async function purgeExpiredUploads(service: Client, rounds = 20) {
  const purged = new Set<string>();
  for (let round = 0; round < rounds; round++) {
    const expired = check(await service.rpc("upload_expired_objects")) ?? [];
    if (expired.length === 0) break;
    const names = expired.flatMap((r) => (r.name ? [r.name] : []));
    for (let i = 0; i < names.length; i += 500) {
      const removed = await service.storage.from(BUCKET).remove(names.slice(i, i + 500));
      if (removed.error) throw new Error(removed.error.message);
    }
    const empty = expired.filter((r) => r.name === null).map((r) => r.batch_id);
    if (empty.length > 0) {
      check(await service.rpc("record_upload_purge", { p_batch_ids: empty }));
      for (const id of empty) purged.add(id);
    }
  }
  return purged.size;
}

/**
 * Opens a batch for a manifest, or resumes the caller's open batch with the same one. Paths are
 * cleaned and operating-system leftovers left out before the declaration, as R8 did on a drop.
 */
export async function openBatch(
  supabase: Client,
  projectId: string,
  kind: "drop" | "batch",
  manifest: ManifestFile[],
  target: UploadTarget = "intake",
) {
  await purgeExpiredUploads(serviceClient()).catch((error: Error) =>
    console.warn(`upload: expired batches not purged: ${error.message}`),
  );
  // R8's staged bytes nobody confirmed go at the same moment, as each drop did before.
  await purgeExpiredIntake(serviceClient()).catch((error: Error) =>
    console.warn(`intake: expired files not purged: ${error.message}`),
  );
  const files = manifest
    .map((f) => ({ ...f, path: cleanPath(f.path) }))
    .filter((f) => !isJunk(f.path));
  if (files.length === 0) throw new UploadRefused("unexpected");
  const opened = check(
    await supabase.rpc("open_upload_batch", {
      p_project_id: projectId,
      p_kind: kind,
      p_target: target,
      p_files: files.map((f) => ({
        path: f.path,
        size: f.size,
        sha256: f.sha256,
        ...(f.hint ? { hint: f.hint } : {}),
        ...(f.deposit ? { deposit: f.deposit } : {}),
      })),
    }),
  );
  const row = opened?.[0];
  if (!row) throw new Error("open_upload_batch answered nothing");
  return {
    batchId: row.batch_id,
    resumed: row.resumed,
    files: await batchFiles(supabase, row.batch_id),
  };
}

/** Stores one part under the name the database answered for the caller's session, then records it. */
export async function putPart(
  supabase: Client,
  batchId: string,
  ordinal: number,
  partNo: number,
  bytes: Uint8Array,
) {
  batchId = batchId.toLowerCase();
  const args = {
    p_batch_id: batchId,
    p_ordinal: ordinal,
    p_part_no: partNo,
    p_byte_size: bytes.length,
  };
  const name = check(await supabase.rpc("upload_part_expected", args));
  if (typeof name !== "string" || !name.startsWith(`${batchId}/`))
    throw new Error("upload_part_expected answered no name");
  const stored = await serviceClient().storage.from(BUCKET).upload(name, bytes, {
    contentType: "application/octet-stream",
    upsert: true,
  });
  if (stored.error) throw new Error(stored.error.message);
  check(await supabase.rpc("record_upload_part", args));
}

/**
 * Closes a file: assembles its parts, computes the SHA-256 of the bytes and records it. Received,
 * the assembled file waits for its slice under `<batch>/<ordinal>/file`; refused, its parts go.
 * Answers the refusal, or null.
 */
export async function closeFile(supabase: Client, batchId: string, ordinal: number) {
  batchId = batchId.toLowerCase();
  return oneAtATime(batchId, () => closeOne(supabase, batchId, ordinal));
}

async function closeOne(supabase: Client, batchId: string, ordinal: number) {
  await requireOpen(supabase, batchId);
  const file = check(
    await supabase
      .from("upload_file")
      .select("byte_size, sha256, skip")
      .eq("batch_id", batchId)
      .eq("ordinal", ordinal)
      .maybeSingle(),
  );
  if (!file || file.skip) throw new UploadRefused("unexpected");
  const ended = check(
    await supabase
      .from("upload_file_end")
      .select("refusal")
      .eq("batch_id", batchId)
      .eq("ordinal", ordinal)
      .maybeSingle(),
  );
  if (ended) return ended.refusal;
  const service = serviceClient();
  const count = partCount(Number(file.byte_size));
  const names = Array.from({ length: count }, (_, n) => `${batchId}/${ordinal}/${n}`);
  // Refused before a byte is read when a part is not recorded (AR253).
  const recorded = check(
    await supabase
      .from("upload_part")
      .select("part_no")
      .eq("batch_id", batchId)
      .eq("ordinal", ordinal),
  );
  if ((recorded ?? []).length < count) throw new UploadRefused("partsMissing");
  let digest: string | null = null;
  let assembled: Uint8Array | null = null;
  if (Number(file.byte_size) <= MAX_FILE_BYTES) {
    const parts: Uint8Array[] = [];
    for (const name of names) {
      // A recorded part has its object (stored before it was recorded): a failed read is the
      // storage's, and is thrown, so that closing again can succeed.
      const got = await service.storage.from(BUCKET).download(name);
      if (got.error) throw new Error(`upload: a part could not be read: ${got.error.message}`);
      parts.push(new Uint8Array(await got.data.arrayBuffer()));
    }
    if (parts.length === count) {
      assembled = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) {
        assembled.set(p, at);
        at += p.length;
      }
      digest = assembled.length === Number(file.byte_size) ? hex(assembled) : null;
    }
  }
  // The assembled file is stored before the end is recorded: a received file always has its bytes.
  if (assembled && digest === file.sha256) {
    const stored = await service.storage
      .from(BUCKET)
      .upload(`${batchId}/${ordinal}/file`, assembled, {
        contentType: "application/octet-stream",
        upsert: true,
      });
    if (stored.error) throw new Error(stored.error.message);
  }
  const refusal = check(
    await supabase.rpc("close_upload_file", {
      p_batch_id: batchId,
      p_ordinal: ordinal,
      // The generated type does not say the argument is nullable; the function takes null.
      p_received_sha256: digest as string,
    }),
  );
  const removed = await service.storage.from(BUCKET).remove(names);
  if (removed.error) console.warn(`upload: parts not removed: ${removed.error.message}`);
  return refusal ?? null;
}

/** The bytes of a file of the slice, or the read error that stands for them. */
async function bytesOf(
  supabase: Client,
  projectId: string,
  batchId: string,
  file: BatchFile,
): Promise<{ bytes: Uint8Array; error: string | null }> {
  const none = (error: string) => ({ bytes: new Uint8Array(), error });
  if (file.skip === "too_large") return none("fileTooLarge");
  const service = serviceClient();
  let name: string | null = `${batchId}/${file.ordinal}/file`;
  let bucket = BUCKET;
  if (file.skip === "known") {
    // Read only among the documents the person reads: the database answered `known` from them.
    const document = check(
      await supabase
        .from("document")
        .select("storage_path")
        .eq("project_id", projectId)
        .eq("sha256", file.sha256)
        .limit(1)
        .maybeSingle(),
    );
    name = document?.storage_path ?? null;
    bucket = "documents";
  }
  if (!name) return none("notReceived");
  const got = await service.storage.from(bucket).download(name);
  // A received file has its object (stored before its end was recorded): a failed read is the
  // storage's and is thrown, so that the next call stages it.
  if (got.error) throw new Error(`upload: a received file could not be read: ${got.error.message}`);
  const bytes = new Uint8Array(await got.data.arrayBuffer());
  return hex(bytes) === file.sha256 ? { bytes, error: null } : none("notReceived");
}

/**
 * Classifies the next slice of a batch (at most SLICE_FILES files and about SLICE_BYTES read)
 * through R8's own code and stages it. Answers the batch's report; `complete` once every file is
 * staged or refused.
 */
export async function advanceBatch(
  supabase: Client,
  model: ClassificationModel | null,
  batchId: string,
) {
  batchId = batchId.toLowerCase();
  return oneAtATime(batchId, () => advanceOne(supabase, model, batchId));
}

async function advanceOne(supabase: Client, model: ClassificationModel | null, batchId: string) {
  const batch = check(
    await supabase
      .from("upload_batch")
      .select("project_id, kind, declared_files, declared_bytes, target")
      .eq("id", batchId)
      .maybeSingle(),
  );
  if (!batch) throw new UploadRefused("forbidden");
  // R137, R138: a tender or deposit batch is never classified nor staged into R8's intake.
  if (batch.target !== "intake") throw new UploadRefused("unexpected");
  const files = await batchFiles(supabase, batchId);
  const ready = files.filter((f) => !f.staged && (f.skip !== null || (f.ended && !f.refusal)));
  const slice: BatchFile[] = [];
  let bytes = 0;
  for (const f of ready) {
    if (slice.length === SLICE_FILES || (slice.length > 0 && bytes + f.size > SLICE_BYTES)) break;
    slice.push(f);
    bytes += f.skip === "too_large" ? 0 : f.size;
  }
  if (slice.length > 0) {
    await requireOpen(supabase, batchId);
    const importer = await importerOf(supabase, batch.project_id, "contract_piece");
    if (!importer) throw new UploadRefused("forbidden");
    // What a drop's archives may unpack to: R8's budget less the rows already staged, the items
    // of this slice so far and every other declared file still to stage (one row each).
    const staged = batch.kind === "drop" ? await dropStaged(supabase, batchId) : null;
    const items: (StageItem & { ordinal: number })[] = [];
    const budgetFor = (archive: BatchFile) => {
      const others = files.filter(
        (o) =>
          !o.staged && o.ordinal !== archive.ordinal && !items.some((i) => i.ordinal === o.ordinal),
      );
      return {
        files: DROP_LIMITS.maxFiles - (staged?.files ?? 0) - items.length - others.length,
        bytes:
          DROP_LIMITS.maxTotalBytes -
          (staged?.bytes ?? 0) -
          items.reduce((n, i) => n + (i.byteSize ?? i.bytes.length), 0) -
          others.reduce((n, o) => n + o.size, 0),
      };
    };
    for (const f of slice) {
      const { bytes: content, error } = await bytesOf(supabase, batch.project_id, batchId, f);
      const own = { path: f.path, sha256: f.sha256, byteSize: f.size, ordinal: f.ordinal };
      if (error || !/\.zip$/i.test(f.path)) {
        items.push({ ...own, bytes: content, error });
        continue;
      }
      // The API takes no archive (R127); a screen drop's archive is unpacked as R8 did.
      if (batch.kind === "batch") {
        items.push({ ...own, bytes: content, error: "unsupportedFormat" });
        continue;
      }
      try {
        const entries = unpackZip(f.path, content, budgetFor(f));
        // A file of the archive keeps "<archive>/" in front of its path, as stage_upload_slice
        // checks: an archive whose path leaves no room for it is listed as one unreadable file.
        if (entries.length > 0 && f.path.length + 2 > 1000)
          throw new ImportError("archivePathTooLong");
        for (const entry of entries) {
          items.push({
            path: entry.path.slice(0, 1000),
            bytes: entry.bytes,
            error: entry.bytes.length > INTAKE_LIMITS.maxFileBytes ? "fileTooLarge" : null,
            ordinal: f.ordinal,
          });
        }
      } catch (error) {
        if (!(error instanceof ImportError)) throw error;
        // An archive refused as a whole is listed as one unreadable file (invariant 5).
        items.push({ ...own, bytes: new Uint8Array(), error: error.code });
      }
    }
    const { rows, kept } = await classifyForStaging(
      model,
      await workPackagesOf(supabase, batch.project_id),
      items,
      examplesOf(supabase),
      await patternsOf(supabase),
    );
    // The bytes first: a staged row always has them. Stored without a row (the slice refused),
    // they are the same bytes a retried slice stores again.
    for (const [digest, content] of kept)
      await importer.store(digest, content, "application/octet-stream");
    check(
      await supabase.rpc("stage_upload_slice", {
        p_batch_id: batchId,
        p_ordinals: slice.map((f) => f.ordinal),
        p_files: rows.map((row, i) => ({ ...row, upload_ordinal: items[i]?.ordinal })),
      }),
    );
    const done = slice.filter((f) => f.skip === null).map((f) => `${batchId}/${f.ordinal}/file`);
    if (done.length > 0) {
      const removed = await serviceClient().storage.from(BUCKET).remove(done);
      if (removed.error) console.warn(`upload: staged files not removed: ${removed.error.message}`);
    }
  }
  return batchReport(supabase, batchId);
}

/** The rows a drop already staged, and their bytes. */
async function dropStaged(supabase: Client, batchId: string) {
  const rows = check(
    await supabase.from("intake_file").select("byte_size").eq("batch_id", batchId).limit(1000),
  );
  return {
    files: (rows ?? []).length,
    bytes: (rows ?? []).reduce((n, r) => n + Number(r.byte_size), 0),
  };
}

/** The batch's report: declared, received, staged, duplicates, unreadable, refused, every gap. */
export async function batchReport(supabase: Client, batchId: string): Promise<BatchReport> {
  batchId = batchId.toLowerCase();
  const batch = check(
    await supabase
      .from("upload_batch")
      .select("id, kind, declared_files, declared_bytes, created_at, target")
      .eq("id", batchId)
      .maybeSingle(),
  );
  if (!batch) throw new UploadRefused("forbidden");
  const intake = batch.target === "intake";
  const [files, purge, unreadable] = await Promise.all([
    batchFiles(supabase, batchId),
    supabase.from("upload_batch_purge").select("batch_id").eq("batch_id", batchId).maybeSingle(),
    // R137, R138: a tender or deposit batch has no row in R8's intake, and its session may not
    // read that table.
    intake
      ? supabase
          .from("intake_file")
          .select("id", { count: "exact", head: true })
          .eq("batch_id", batchId)
          .not("read_error", "is", null)
      : Promise.resolve({ data: null, count: 0, error: null }),
  ]);
  const purged = Boolean(check(purge));
  check(unreadable);
  const seen = new Set<string>();
  let repeated = 0;
  for (const f of files) {
    if (seen.has(f.sha256)) repeated++;
    seen.add(f.sha256);
  }
  const gaps: BatchReport["gaps"] = [];
  for (const f of files) {
    if (f.skip === "too_large") gaps.push({ ordinal: f.ordinal, path: f.path, reason: "tooLarge" });
    else if (f.refusal === "hash_mismatch")
      gaps.push({ ordinal: f.ordinal, path: f.path, reason: "hashMismatch" });
    else if (f.refusal === "parts_missing")
      gaps.push({ ordinal: f.ordinal, path: f.path, reason: "partsMissing" });
    else if (f.skip === null && !f.ended)
      gaps.push({ ordinal: f.ordinal, path: f.path, reason: "notReceived" });
    else if (f.staged && f.intakeRows === 0)
      gaps.push({ ordinal: f.ordinal, path: f.path, reason: "nothingInside" });
  }
  const created = Date.parse(batch.created_at);
  return {
    batchId,
    kind: batch.kind,
    declaredFiles: batch.declared_files,
    declaredBytes: Number(batch.declared_bytes),
    known: files.filter((f) => f.skip === "known").length,
    tooLarge: files.filter((f) => f.skip === "too_large").length,
    received: files.filter((f) => f.ended && !f.refusal).length,
    hashMismatch: files.filter((f) => f.refusal === "hash_mismatch").length,
    partsMissing: files.filter((f) => f.refusal === "parts_missing").length,
    notReceived: files.filter((f) => f.skip === null && !f.ended).length,
    repeated,
    staged: files.filter((f) => f.staged).length,
    intakeRows: files.reduce((n, f) => n + f.intakeRows, 0),
    unreadable: unreadable.count ?? 0,
    createdAt: batch.created_at,
    expiresAt: new Date(created + 72 * 3600_000).toISOString(),
    purged,
    complete: intake
      ? files.every((f) => f.staged || f.refusal !== null)
      : files.every((f) => f.skip !== null || f.ended),
    gaps,
  };
}

/**
 * The person's latest drop of the project still open and not finished (being sent or
 * classified), with its report and files, so that the screen offers to resume it; else null.
 */
export async function openDropOf(supabase: Client, userId: string, projectId: string) {
  const latest = check(
    await supabase
      .from("upload_batch")
      .select("id")
      .eq("project_id", projectId)
      .eq("created_by", userId)
      .eq("kind", "drop")
      .gte("created_at", new Date(Date.now() - 72 * 3600_000).toISOString())
      .order("seq", { ascending: false })
      .limit(1)
      .maybeSingle(),
  );
  if (!latest) return null;
  const report = await batchReport(supabase, latest.id);
  if (report.complete || report.purged) return null;
  return { report, files: await batchFiles(supabase, latest.id) };
}

/**
 * R137, R138: the bytes of a file received in a tender or deposit batch, read with the server's
 * own key once the database answered that the file waits for the caller (`tender_uploads_waiting`,
 * `deposits_waiting`), and checked against the hash it was declared and closed with. Null when the
 * bytes are gone (purged) or do not match.
 */
export async function receivedBytes(batchId: string, ordinal: number, sha256: string) {
  const got = await serviceClient()
    .storage.from(BUCKET)
    .download(`${batchId.toLowerCase()}/${ordinal}/file`);
  if (got.error) return null;
  const bytes = new Uint8Array(await got.data.arrayBuffer());
  return hex(bytes) === sha256 ? bytes : null;
}
