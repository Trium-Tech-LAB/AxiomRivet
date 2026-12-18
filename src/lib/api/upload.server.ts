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
import {
  type BatchFile,
  type BatchReport,
  type ManifestFile,
  PART_BYTES,
  type UploadTarget,
} from "../upload/limits";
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
 *
 * R137 and R138 add two more families of the same transport (migration 20270211103200): files for
 * the tender file (scope `tender_upload`, a switch of its own), and a design office's deposits
 * (scope `upload`), each file named with its entry and index. Neither is classified nor read: the
 * files wait on the tender screen or the office screen, where the person who sent them confirms
 * or deposits each one. Their sessions read no tender table and no intake row.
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

/** R137, R138: the transport alone, for the targets nothing classifies on the server. */
const TRANSPORT: Allowlist = {
  tables: new Set([
    "project",
    "upload_batch",
    "upload_file",
    "upload_part",
    "upload_file_end",
    "upload_batch_purge",
  ]),
  rpcs: new Set([
    "open_upload_batch",
    "upload_batch_files",
    "upload_part_expected",
    "record_upload_part",
    "close_upload_file",
    "upload_batch_open",
    "upload_person_limits",
  ]),
};

/**
 * The largest manifest the API reads, in bytes, cut off as it streams in (docs/API-GUIDE.md). A
 * batch of the default limit (3,000 files, `upload_limit`) fits within it with long paths and full
 * hints; a folder whose manifest is larger is sent as several batches. The deployment's own limit
 * of a batch is enforced when the batch opens.
 */
export const MANIFEST_BYTES = 4 * 1024 * 1024;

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

const declared = {
  path: z
    .string()
    .min(1)
    .max(1000)
    .describe("The file's path in the folder sent, `/` between folders."),
  // Fifteen digits at most, as the database reads a size.
  size: z.int().min(0).max(999_999_999_999_999),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
};

const filesOf = <T extends z.ZodType>(file: T) =>
  z
    .array(file)
    .min(1)
    // The range an administrator may set (upload_limit.max_files); the active limit is the
    // database's, checked when the batch opens.
    .max(100_000);

const manifest = z.object({ files: filesOf(z.object({ ...declared, hint: hint.optional() })) });

/** R137: a tender batch takes no hint: nothing on the server would read it. */
const tenderManifest = z.object({
  files: filesOf(
    z
      .strictObject(declared)
      .refine((f) => !/\.zip$/i.test(f.path), "no archive: send the files it holds"),
  ),
});

/** R138: what each file of a deposit batch is for. */
const deposit = z
  .strictObject({
    entry_id: z.uuid().describe("The register entry the file is an index of."),
    index: z
      .string()
      .trim()
      .min(1)
      .max(50)
      // As the office screen writes an index (NFC), whatever form the caller's system sends; the
      // database checks the label again.
      .transform((v) => v.normalize("NFC"))
      .describe("The index the file is, as it will be deposited (for example `B`)."),
    hours: z
      .number()
      .min(0)
      .max(10000)
      .multipleOf(0.1)
      .nullish()
      .describe(
        "Hours spent on this index, to a tenth: only where the entry's order carries the declared-hours clause and the office accepted it; refused at deposit otherwise.",
      ),
  })
  .describe("The deposit the file is for: one file per entry and index.");

const depositManifest = z.object({
  files: filesOf(
    z
      .strictObject({ ...declared, deposit })
      .refine((f) => !/\.zip$/i.test(f.path), "no archive: send the files it holds"),
  ),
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
  notAwaitingIndex: () => new ApiFailure(409, "not_awaiting_index"),
  invalid: () => new ApiFailure(400, "bad_request"),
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
 * The batch named in the path, when it is the person's own of kind `batch` and of the family's
 * target, in the project of the path: else it does not exist for this call.
 */
async function batchOf(call: ApiCall, target: UploadTarget = "intake"): Promise<string> {
  const id = call.params.batchId ?? "";
  const { data, error } = await call.db
    .from("upload_batch")
    .select("id, project_id, kind, target")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (
    !data ||
    data.project_id !== call.params.projectId ||
    data.kind !== "batch" ||
    data.target !== target
  )
    throw new ApiFailure(404, "not_found");
  return data.id;
}

const ordinal = (call: ApiCall) => Number(call.params.ordinal);

/** What a family of the transport is, for the endpoints it shares with the others. */
type Family = {
  target: Exclude<UploadTarget, "intake">;
  /** The path segment under the project. */
  segment: string;
  scope: "upload" | "tender_upload";
  /** The operations' names, the typed client's methods. */
  names: { open: string; put: string; close: string; get: string };
  /** Where the files wait, said in each endpoint's description. */
  where: string;
  openSummary: string;
  openDescription: string;
  body: z.ZodObject;
};

/** R137, R138: open, part, close and report for a target nothing classifies on the server. */
function family(f: Family): Endpoint[] {
  const flags =
    f.target === "tender"
      ? { uploads: true as const, tenderUploads: true as const }
      : { uploads: true as const };
  const base = `/projects/{projectId}/${f.segment}`;
  return [
    endpoint({
      method: "POST",
      path: base,
      scope: f.scope,
      ...flags,
      allow: TRANSPORT,
      maxBody: MANIFEST_BYTES,
      operationId: f.names.open,
      summary: f.openSummary,
      description: f.openDescription,
      body: f.body,
      response: R.uploadOpened,
      handle: ({ db, params, b }) =>
        refusing(async () => {
          const files = (b as { files: ManifestFile[] }).files;
          const opened = await openBatch(db, params.projectId ?? "", "batch", files, f.target);
          return {
            batch_id: opened.batchId,
            resumed: opened.resumed,
            files: opened.files.map(fileOut),
          };
        }),
    }),
    endpoint({
      method: "PUT",
      path: `${base}/{batchId}/files/{ordinal}/parts/{part}`,
      scope: f.scope,
      ...flags,
      allow: TRANSPORT,
      maxBody: PART_BYTES,
      operationId: f.names.put,
      summary: "Sends one part of one file, as raw bytes (`application/octet-stream`).",
      description:
        "Part `n` holds the bytes from n × 8,388,608 of the file, 8,388,608 of them except in the last part (an empty file is one empty part). A part sent again replaces the same part. `unexpected`: no such part, the wrong size, or a file not to send.",
      response: R.uploadPart,
      handle: (call) =>
        onePart(call, () =>
          refusing(async () => {
            const batch = await batchOf(call, f.target);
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
      path: `${base}/{batchId}/files/{ordinal}/close`,
      scope: f.scope,
      ...flags,
      allow: TRANSPORT,
      operationId: f.names.close,
      summary: "Closes a file once every part is sent: the server recomputes its SHA-256.",
      description: `\`parts_missing\` (409) while a part is missing: send it, then close again. A file whose bytes do not have the declared SHA-256 is refused for good (\`hash_mismatch\`) and listed in the report; open a new batch to send it again. Closing again answers the same. A received file waits ${f.where}.`,
      response: R.uploadClosed,
      handle: (call) =>
        refusing(async () => {
          const batch = await batchOf(call, f.target);
          return { refusal: await closeFile(call.db, batch, ordinal(call)) };
        }),
    }),
    endpoint({
      method: "GET",
      path: `${base}/{batchId}`,
      scope: f.scope,
      ...flags,
      allow: TRANSPORT,
      operationId: f.names.get,
      summary: "The batch's report: received against declared, and every gap.",
      description: `Counts the declared, received, known and refused files, and lists every file that will not reach the screen. Nothing is classified or staged on the server: \`staged\`, \`intake_rows\` and \`unreadable\` stay 0, and \`complete\` means every file is received or skipped. Received files wait ${f.where} for 72 hours.`,
      response: R.uploadReport,
      handle: (call) =>
        refusing(async () => reportOut(await batchReport(call.db, await batchOf(call, f.target)))),
    }),
  ];
}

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
  // R137: tender pieces, confirmed on the tender screen by the person who sent them.
  ...family({
    target: "tender",
    segment: "tender-uploads",
    scope: "tender_upload",
    names: {
      open: "openTenderUpload",
      put: "putTenderUploadPart",
      close: "closeTenderUploadFile",
      get: "getTenderUpload",
    },
    where: "on the project's tender screen, where the person who sent it confirms it as a piece",
    openSummary:
      "Opens a batch of files for the project's tender file, or resumes the person's open batch of the same manifest.",
    openDescription:
      "For a person who writes the project's tender file (the owner, or an administrator, change manager or producer named as a tender reader), with a token of scope `tender_upload`, while uploads and tender uploads through the API are both on. The manifest lists each file once: its path, size and SHA-256, no hint. A file already a piece of this tender file is answered `known`; nothing else of the tender file is answered or read, by this endpoint or any other. Nothing is read of the files either: no text, no row, no model. Each file becomes a piece only once the person who sent it confirms it on the tender screen, with its kind and standing. At most 3,000 files and 10 GB by default, 50 MB per file; no archive.",
    body: tenderManifest,
  }),
  // R138: a design office's deposits, each deposited on the office screen by the person.
  ...family({
    target: "deposit",
    segment: "deposits",
    scope: "upload",
    names: {
      open: "openDeposit",
      put: "putDepositPart",
      close: "closeDepositFile",
      get: "getDeposit",
    },
    where: "on the office screen, under its entry, where the person who sent it deposits it",
    openSummary:
      "Opens a batch of a design office's index files, or resumes the person's open batch of the same manifest.",
    openDescription:
      "For an account of the design office that produces each entry named, with a token of scope `upload`. Each file names its register entry, its index and, where the order's clause allows it, the hours declared; one file per entry and index. An entry the person does not deposit on answers `forbidden` for the whole batch; one not awaiting an index `not_awaiting_index`. Nothing is deposited here: each file waits on the office screen, where the person deposits it as that index, with the checks of the screen. At most 3,000 files and 10 GB by default, 50 MB per file; no archive.",
    body: depositManifest,
  }),
];
