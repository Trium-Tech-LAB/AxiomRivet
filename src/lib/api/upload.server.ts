import { z } from "zod";
import { NoProviderError } from "../llm";
import {
  advanceBatch,
  batchReport,
  closeFile,
  openBatch,
  putPart,
  UploadRefused,
} from "../upload/batch.server";
import { type BatchFile, type BatchReport, PART_BYTES } from "../upload/limits";
import { type ApiCall, ApiFailure, type Endpoint, endpoint } from "./endpoint";
import type { Allowlist } from "./guard";
import { DailyModelCapReached } from "./log.server";
import * as R from "./responses";

/**
 * R127: the upload endpoints. A token of scope `upload`, while a deployment administrator keeps
 * uploads on, opens a batch with its manifest, sends each file in parts of 8 MiB, closes it, and
 * advances the classification: R126's own code, on the token's session, under R8's importer role.
 * What it stages waits on the import screen, where a person confirms it; nothing here confirms,
 * and the database refuses an API session any other write (migration 20270211102200). A batch
 * takes no archive, and reaches no tender table.
 */

const UPLOAD: Allowlist = {
  tables: new Set([
    "project",
    "upload_batch",
    "upload_file",
    "upload_part",
    "upload_file_end",
    "upload_batch_purge",
    "intake_file",
    // `known` files are read among the documents the person reads; the classification reads the
    // project's work packages.
    "document",
    "work_package",
  ]),
  rpcs: new Set([
    "open_upload_batch",
    "upload_batch_files",
    "upload_part_expected",
    "record_upload_part",
    "close_upload_file",
    "stage_upload_slice",
    "may_import",
    "upload_batch_open",
    "upload_person_limits",
    // The classification of a slice: confirmed examples among what the person reads (R132) and
    // the deployment's naming patterns (R133).
    "classification_examples",
    "classification_patterns",
  ]),
};

/**
 * A manifest of the largest batch a deployment may allow (100,000 files, `upload_limit`) with
 * ordinary paths fits within it; the deployment's own limit is enforced when the batch opens.
 */
const MANIFEST_BYTES = 32 * 1024 * 1024;

/**
 * The bytes of a hint as the database measures it, `octet_length(hint::text)`: jsonb's text puts
 * a space after each `:` and `,`, where JSON.stringify puts none.
 */
export const hintBytes = (h: Record<string, string>) =>
  Buffer.byteLength(
    `{${Object.entries(h)
      .map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`)
      .join(", ")}}`,
  );

const hint = z
  .record(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), z.string().max(200))
  .refine((h) => Object.keys(h).length <= 8, "eight keys at most")
  // The database keeps a hint to 1,000 bytes of its JSON text.
  .refine((h) => hintBytes(h) <= 1000, "1,000 bytes at most")
  .describe(
    "What the caller suggests about the file (for example a piece kind or a work package). Untrusted: the server classifies by its own rules and model, and a person confirms.",
  );

const manifest = z.object({
  files: z
    .array(
      z.object({
        path: z
          .string()
          .min(1)
          .max(1000)
          .describe("The file's path in the folder sent, `/` between folders."),
        // Fifteen digits at most, as the database reads a size.
        size: z.int().min(0).max(999_999_999_999_999),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        hint: hint.optional(),
      }),
    )
    .min(1)
    // The range an administrator may set (upload_limit.max_files); the active limit is the
    // database's, checked when the batch opens.
    .max(100_000),
});

/** Seconds until the next UTC midnight, when the person's day of uploads starts again. */
const untilMidnight = () => {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
};

const REFUSED: Record<UploadRefused["code"], () => ApiFailure> = {
  forbidden: () => new ApiFailure(403, "forbidden"),
  overLimits: () => new ApiFailure(413, "over_limits"),
  closed: () => new ApiFailure(410, "closed"),
  unexpected: () => new ApiFailure(409, "unexpected"),
  partsMissing: () => new ApiFailure(409, "parts_missing"),
  busy: () => new ApiFailure(409, "busy"),
  // R129: the person's files or bytes of the day.
  dailyCap: () => new ApiFailure(429, "daily_upload_cap_reached", untilMidnight()),
};

/** The code of an upload, its refusals answered with their own status and code. */
async function refusing<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (failure) {
    if (failure instanceof UploadRefused) throw REFUSED[failure.code]();
    throw failure;
  }
}

/**
 * R129: the parts each token is sending at once, in this server's process (one application
 * process serves a deployment). Past the deployment's limit a part answers 429 at once.
 */
const inFlight = new Map<string, number>();
async function onePart<T>(call: ApiCall, run: () => Promise<T>): Promise<T> {
  const { data, error } = await call.db.rpc("upload_person_limits");
  if (error) throw error;
  const limit = (data as { parts_in_flight: number } | null)?.parts_in_flight ?? 1;
  const token = call.session.tokenId;
  const now = inFlight.get(token) ?? 0;
  if (now >= limit) throw new ApiFailure(429, "rate_limited", 1);
  inFlight.set(token, now + 1);
  try {
    return await run();
  } finally {
    const left = (inFlight.get(token) ?? 1) - 1;
    if (left > 0) inFlight.set(token, left);
    else inFlight.delete(token);
  }
}

const snake = (value: string) => value.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

const fileOut = (f: BatchFile) => ({
  ordinal: f.ordinal,
  path: f.path,
  size: f.size,
  sha256: f.sha256,
  skip: f.skip,
  parts: f.parts,
  received: f.received,
  ended: f.ended,
  refusal: f.refusal,
  staged: f.staged,
});

const reportOut = (r: BatchReport) => ({
  batch_id: r.batchId,
  declared_files: r.declaredFiles,
  declared_bytes: r.declaredBytes,
  known: r.known,
  too_large: r.tooLarge,
  received: r.received,
  hash_mismatch: r.hashMismatch,
  parts_missing: r.partsMissing,
  not_received: r.notReceived,
  repeated: r.repeated,
  staged: r.staged,
  intake_rows: r.intakeRows,
  unreadable: r.unreadable,
  created_at: r.createdAt,
  expires_at: r.expiresAt,
  purged: r.purged,
  complete: r.complete,
  gaps: r.gaps.map((g) => ({
    ordinal: g.ordinal,
    path: g.path,
    reason: snake(g.reason) as
      | "not_received"
      | "hash_mismatch"
      | "parts_missing"
      | "too_large"
      | "nothing_inside",
  })),
});

/**
 * The batch named in the path, when it is the person's own of kind `batch` in the project of the
 * path: else it does not exist for this call.
 */
async function batchOf(call: ApiCall): Promise<string> {
  const id = call.params.batchId ?? "";
  const { data, error } = await call.db
    .from("upload_batch")
    .select("id, project_id, kind")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data || data.project_id !== call.params.projectId || data.kind !== "batch")
    throw new ApiFailure(404, "not_found");
  return data.id;
}

const ordinal = (call: ApiCall) => Number(call.params.ordinal);

export const UPLOAD_ENDPOINTS: Endpoint[] = [
  endpoint({
    method: "POST",
    path: "/projects/{projectId}/uploads",
    scope: "upload",
    uploads: true,
    allow: UPLOAD,
    maxBody: MANIFEST_BYTES,
    operationId: "openUpload",
    summary: "Opens a batch with its manifest, or resumes the person's open batch of the same one.",
    description:
      "The manifest lists each file once: its path, size and SHA-256, and optionally an untrusted hint. At most 3,000 files and 10 GB by default (the deployment's limits; `over_limits` beyond). Files the project already holds are answered `known` and are not sent; a file over 50 MB is answered `too_large`. Archives are not taken: a `.zip` is listed as unreadable. The same manifest opened again within 72 hours resumes the batch: `received` lists the parts already there. Nothing is confirmed: a person confirms the files on the import screen.",
    body: manifest,
    response: R.uploadOpened,
    handle: ({ db, params, b }) =>
      refusing(async () => {
        const opened = await openBatch(db, params.projectId ?? "", "batch", b.files);
        return {
          batch_id: opened.batchId,
          resumed: opened.resumed,
          files: opened.files.map(fileOut),
        };
      }),
  }),
  endpoint({
    method: "PUT",
    path: "/projects/{projectId}/uploads/{batchId}/files/{ordinal}/parts/{part}",
    scope: "upload",
    uploads: true,
    allow: UPLOAD,
    maxBody: PART_BYTES,
    operationId: "putUploadPart",
    summary: "Sends one part of one file, as raw bytes (`application/octet-stream`).",
    description:
      "Part `n` holds the bytes from n × 8,388,608 of the file, 8,388,608 of them except in the last part (an empty file is one empty part). A part sent again replaces the same part. `unexpected`: no such part, the wrong size, or a file not to send.",
    response: R.uploadPart,
    handle: (call) =>
      onePart(call, () =>
        refusing(async () => {
          const batch = await batchOf(call);
          await putPart(
            call.db,
            batch,
            ordinal(call),
            Number(call.params.part),
            call.bytes ?? new Uint8Array(),
          );
          return { received: true as const };
        }),
      ),
  }),
  endpoint({
    method: "POST",
    path: "/projects/{projectId}/uploads/{batchId}/files/{ordinal}/close",
    scope: "upload",
    uploads: true,
    allow: UPLOAD,
    operationId: "closeUploadFile",
    summary: "Closes a file once every part is sent: the server recomputes its SHA-256.",
    description:
      "`parts_missing` (409) while a part is missing: send it, then close again. A file whose bytes do not have the declared SHA-256 is refused for good (`hash_mismatch`) and listed in the report; open a new batch to send it again. Closing again answers the same.",
    response: R.uploadClosed,
    handle: (call) =>
      refusing(async () => {
        const batch = await batchOf(call);
        return { refusal: await closeFile(call.db, batch, ordinal(call)) };
      }),
  }),
  endpoint({
    method: "POST",
    path: "/projects/{projectId}/uploads/{batchId}/advance",
    scope: "upload",
    uploads: true,
    allow: UPLOAD,
    operationId: "advanceUpload",
    summary:
      "Classifies and stages the next files received, at most 20 per call; answers the report.",
    description:
      "Runs the import screen's own classification (rules, then the deployment's model for some files, counted against the person's analyses of the day) and stages the files for a person to confirm on the import screen. Call it until `complete`. `busy` (409): another call is staging this batch; retry.",
    response: R.uploadReport,
    handle: (call) =>
      refusing(async () => {
        const batch = await batchOf(call);
        let model = null;
        try {
          model = await call.model("piece_classification");
        } catch (failure) {
          // No model, or past the person's day: the rules alone classify, as on a screen
          // without a model.
          if (!(failure instanceof NoProviderError || failure instanceof DailyModelCapReached))
            throw failure;
        }
        return reportOut(await advanceBatch(call.db, model, batch));
      }),
  }),
  endpoint({
    method: "GET",
    path: "/projects/{projectId}/uploads/{batchId}",
    scope: "upload",
    uploads: true,
    allow: UPLOAD,
    operationId: "getUpload",
    summary: "The batch's report: received against declared, and every gap.",
    description:
      "Counts the declared, received, known, refused, staged and unreadable files, and lists every file that will not reach the import screen. The batch stays open 72 hours.",
    response: R.uploadReport,
    handle: (call) =>
      refusing(async () => reportOut(await batchReport(call.db, await batchOf(call)))),
  }),
];
