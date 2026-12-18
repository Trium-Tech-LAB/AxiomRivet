// R125-R126: what the browser, the push client and the server agree on. Client-safe: no server
// import here.

/** Every part of a file but the last is this size (the database checks it: `part_bytes`). */
export const PART_BYTES = 8 * 1024 * 1024;

/** A file above this size is listed, never sent (R8's cap, MAX_UPLOAD_BYTES). */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** A screen drop keeps R8's limits (INTAKE_LIMITS), checked against its declaration. */
export const DROP_LIMITS = { maxFiles: 300, maxTotalBytes: 250 * 1024 * 1024 };

/**
 * The largest manifest the API reads, in bytes (docs/API-GUIDE.md). A file takes about 100 bytes
 * of it besides its path and its hint: 3,000 files fit with paths of up to 1,000 one-byte
 * characters and no hint, or with hints of 1,000 bytes and paths of up to about 280; with paths of
 * 60 characters and no hint, one manifest holds about 25,000 files, so a batch never reaches an
 * `upload_limit.max_files` set above that. The push client sends a folder whose manifest is
 * larger as several batches (`manifestGroups`).
 */
export const MANIFEST_BYTES = 4 * 1024 * 1024;

/** Parts sent at once by the screen. */
export const PARTS_IN_FLIGHT = 3;

/** Files classified per call at most (R8's code); the bytes read per call stay under this. */
export const SLICE_FILES = 20;
export const SLICE_BYTES = 100 * 1024 * 1024;

/** The number of parts of a file: an empty file is one empty part. */
export const partCount = (size: number) => Math.max(1, Math.ceil(size / PART_BYTES));

/** The bounds of a part in its file. */
export const partRange = (size: number, partNo: number) => ({
  start: partNo * PART_BYTES,
  end: Math.min(size, (partNo + 1) * PART_BYTES),
});

/**
 * Where a batch's files go once a person confirms them (R137, R138): R8's import screen, the
 * tender file's screen, or a design office's deposits on the office screen.
 */
export type UploadTarget = "intake" | "tender" | "deposit";

/** R138: what a file of a deposit batch is for: an entry, its index, the hours declared. */
export type DepositName = { entry_id: string; index: string; hours?: number | null };

export type ManifestFile = {
  path: string;
  size: number;
  sha256: string;
  hint?: Record<string, string> | null;
  deposit?: DepositName;
};

/** Where a declared file stands on the server (`upload_batch_files`). */
export type BatchFile = {
  ordinal: number;
  path: string;
  size: number;
  sha256: string;
  skip: "known" | "too_large" | null;
  parts: number;
  received: number[];
  ended: boolean;
  refusal: "hash_mismatch" | "parts_missing" | null;
  staged: boolean;
  /** Rows of R8's intake it gave once staged (an archive gives its entries). */
  intakeRows: number;
};

/** Received, refused or skipped: nothing more to send for it. */
export const settled = (f: BatchFile) => f.skip !== null || f.ended;

/** What a batch reports, received against declared (invariant 5). */
export type BatchReport = {
  batchId: string;
  kind: "drop" | "batch";
  declaredFiles: number;
  declaredBytes: number;
  known: number;
  tooLarge: number;
  received: number;
  hashMismatch: number;
  partsMissing: number;
  notReceived: number;
  repeated: number;
  staged: number;
  intakeRows: number;
  unreadable: number;
  createdAt: string;
  expiresAt: string;
  purged: boolean;
  /**
   * Every staged or skipped file: nothing left to send or classify. For a tender or deposit
   * batch, every received or skipped file: its files wait on their screen.
   */
  complete: boolean;
  gaps: {
    ordinal: number;
    path: string;
    reason: "notReceived" | "hashMismatch" | "partsMissing" | "tooLarge" | "nothingInside";
  }[];
};
