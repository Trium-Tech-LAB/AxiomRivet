// R125 (and R128): the sending side of an upload batch, shared by the import screen and the push
// client. It declares the files, sends only the parts the server does not hold, closes each file,
// then advances the classification until every file is staged or refused. Client-safe: the
// transport is given by the caller (server functions on the screen, HTTP for the push client).

import { isJunk } from "../intake/junk";
import {
  type BatchFile,
  type BatchReport,
  type ManifestFile,
  PARTS_IN_FLIGHT,
  partCount,
  partRange,
  settled,
} from "./limits";
import { cleanPath } from "./paths";

/** A file to send: its declaration and a way to read a range of its bytes. */
export type SourceFile = ManifestFile & {
  read: (start: number, end: number) => Promise<Blob | Uint8Array>;
};

export type Transport = {
  open(files: ManifestFile[]): Promise<{ batchId: string; files: BatchFile[] }>;
  put(batchId: string, ordinal: number, partNo: number, bytes: Blob | Uint8Array): Promise<void>;
  close(batchId: string, ordinal: number): Promise<"hash_mismatch" | "parts_missing" | null>;
  advance(batchId: string): Promise<BatchReport>;
};

export type Progress =
  | { stage: "sending"; sentBytes: number; totalBytes: number; files: number; done: number }
  | { stage: "classifying"; staged: number; files: number };

/** The SHA-256 of bytes in hexadecimal, by the platform's Web Crypto (browser or Node). */
export async function sha256Hex(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    bytes instanceof Uint8Array ? (bytes as Uint8Array<ArrayBuffer>) : bytes,
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Runs tasks with at most `limit` at once; the first failure stops the rest and is thrown. */
async function pool<T>(items: T[], limit: number, run: (item: T) => Promise<void>) {
  let next = 0;
  let failed: unknown = null;
  const worker = async () => {
    while (failed === null && next < items.length) {
      const item = items[next++] as T;
      try {
        await run(item);
      } catch (error) {
        failed ??= error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failed !== null) throw failed;
}

/**
 * Sends files through a batch and classifies them. Interrupted (network, closed tab), it is run
 * again with the same files: the server resumes the same batch and only missing parts are sent.
 * Answers the batch's last report.
 */
export async function sendBatch(
  files: SourceFile[],
  transport: Transport,
  onProgress: (progress: Progress) => void = () => {},
  inFlight = PARTS_IN_FLIGHT,
): Promise<BatchReport> {
  // Declared as the server keeps them: clean paths, operating-system leftovers left out. The
  // server's ordinals are then the positions in this list.
  const declared = files
    .map((f) => ({ ...f, path: cleanPath(f.path) }))
    .filter((f) => !isJunk(f.path));
  const opened = await transport.open(
    declared.map(({ path, size, sha256, hint, deposit }) => ({
      path,
      size,
      sha256,
      ...(hint ? { hint } : {}),
      ...(deposit ? { deposit } : {}),
    })),
  );
  const pending = opened.files.filter((f) => !settled(f));
  const tasks: { file: BatchFile; source: SourceFile; partNo: number }[] = [];
  for (const file of pending) {
    const source = declared[file.ordinal];
    if (!source || source.sha256 !== file.sha256) throw new Error("the batch is not this manifest");
    const received = new Set(file.received);
    for (let partNo = 0; partNo < partCount(file.size); partNo++)
      if (!received.has(partNo)) tasks.push({ file, source, partNo });
  }
  const remaining = new Map<number, number>();
  for (const t of tasks) remaining.set(t.file.ordinal, (remaining.get(t.file.ordinal) ?? 0) + 1);
  const totalBytes = tasks.reduce((n, t) => {
    const r = partRange(t.file.size, t.partNo);
    return n + r.end - r.start;
  }, 0);
  let sentBytes = 0;
  let done = 0;
  const report = () =>
    onProgress({ stage: "sending", sentBytes, totalBytes, files: pending.length, done });
  report();
  // A file whose parts were all received earlier is only closed.
  const toClose = pending.filter((f) => !remaining.has(f.ordinal));
  for (const file of toClose) {
    await transport.close(opened.batchId, file.ordinal);
    done++;
  }
  await pool(tasks, inFlight, async ({ file, source, partNo }) => {
    const range = partRange(file.size, partNo);
    await transport.put(
      opened.batchId,
      file.ordinal,
      partNo,
      await source.read(range.start, range.end),
    );
    sentBytes += range.end - range.start;
    const left = (remaining.get(file.ordinal) ?? 1) - 1;
    remaining.set(file.ordinal, left);
    if (left === 0) {
      await transport.close(opened.batchId, file.ordinal);
      done++;
    }
    report();
  });

  let last = await transport.advance(opened.batchId);
  onProgress({ stage: "classifying", staged: last.staged, files: last.declaredFiles });
  // Each call classifies one slice; a call that stages nothing more ends the loop (a file the
  // server still lacks is listed in the report's gaps).
  while (!last.complete) {
    const next = await transport.advance(opened.batchId);
    onProgress({ stage: "classifying", staged: next.staged, files: next.declaredFiles });
    if (next.staged === last.staged) return next;
    last = next;
  }
  return last;
}
