// R45: the reads of the as-built index, its export and its archive. Every read goes through the
// caller's client, under row-level security: the index lists only what the caller reads.

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import { zipSync } from "fflate";
import { type Locale, translate } from "@/i18n";
import type { Database } from "../database.types";
import type { Status } from "../register/rank";
import { all } from "../tags/tags.server";
import {
  type ApartLine,
  type AsBuiltIndex,
  archivePaths,
  buildIndex,
  type Dates,
  type EntryIn,
  type IndexLine,
  revisionKey,
  type StoredFile,
} from "./build";

type Db = SupabaseClient<Database>;

/** The archive is built in memory: past this many bytes of files, it is refused. */
export const ARCHIVE_MAX_BYTES = 200 * 1024 * 1024;

export async function readAsBuilt(db: Db, projectId: string): Promise<AsBuiltIndex> {
  const [states, submissions, deposits, documents, indexFiles] = await Promise.all([
    all((from, to) =>
      db
        .from("register_entry_state")
        .select(
          "entry_id, work_package_id, code, title, derived_status, derived_reason, recorded_status, recorded_reason, latest_revision, latest_code, index_label",
        )
        .eq("project_id", projectId)
        .order("code")
        .order("entry_id")
        .range(from, to),
    ),
    all((from, to) =>
      db
        .from("submission")
        .select("id, document_code, revision, review_return(id, returned_on, created_at)")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      db
        .from("register_index_event")
        .select("entry_id, index_label, occurred_on, seq")
        .eq("project_id", projectId)
        .eq("kind", "deposited")
        .order("seq")
        .range(from, to),
    ),
    all((from, to) =>
      db
        .from("document")
        .select("id, register_entry_id, index_label, file_name, sha256, storage_path, imported_at")
        .eq("project_id", projectId)
        .eq("phase", "execution")
        .order("imported_at")
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      db
        .from("index_file")
        .select("id, entry_id, index_label, file_name, sha256, storage_path, created_at")
        .eq("project_id", projectId)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
  ]);

  const entries: EntryIn[] = states.map((s) => ({
    entryId: s.entry_id as string,
    workPackageId: s.work_package_id,
    code: s.code as string,
    title: s.title as string,
    derivedStatus: (s.derived_status ?? "to_do") as Status,
    derivedReason: s.derived_reason ?? "no_submission",
    recordedStatus: s.recorded_status as Status | null,
    recordedReason: s.recorded_reason,
    latestRevision: s.latest_revision,
    latestCode: s.latest_code,
    currentIndex: s.index_label,
  }));
  const entryOfCode = new Map(entries.map((e) => [e.code, e.entryId]));

  // The latest deposit date of each index (later rows win), and the return date of each revision.
  const dates = new Map<string, Dates>();
  const at = (entryId: string, revision: string) => {
    const k = revisionKey(entryId, revision);
    const d = dates.get(k) ?? { depositedOn: null, returnedOn: null };
    dates.set(k, d);
    return d;
  };
  for (const d of deposits) at(d.entry_id, d.index_label).depositedOn = d.occurred_on;
  for (const s of submissions) {
    const entryId = entryOfCode.get(s.document_code);
    // An index may be returned by several files: the one received last decides, as in the
    // register (its date, else the day it was imported), and the index takes that file's own
    // date, none when it has none, never another reviewer's.
    const returned =
      (s.review_return as
        | { id: string; returned_on: string | null; created_at: string }[]
        | null) ?? [];
    const deciding = returned.reduce<(typeof returned)[number] | null>(
      (best, r) => (best === null || receivedAfter(r, best) ? r : best),
      null,
    );
    if (entryId && deciding) at(entryId, s.revision).returnedOn = deciding.returned_on;
  }

  // The file of each revision as stored: the execution document we imported, else the design
  // office's deposit of that index; the latest of each, never a generated one.
  const files = new Map<string, StoredFile>();
  for (const f of indexFiles)
    files.set(revisionKey(f.entry_id, f.index_label), {
      documentId: f.id,
      fileName: f.file_name,
      sha256: f.sha256,
      storagePath: f.storage_path,
    });
  for (const d of documents)
    if (d.register_entry_id && d.index_label && d.storage_path)
      files.set(revisionKey(d.register_entry_id, d.index_label), {
        documentId: d.id,
        fileName: d.file_name,
        sha256: d.sha256,
        storagePath: d.storage_path,
      });

  return buildIndex(entries, dates, files);
}

type Received = { id: string; returned_on: string | null; created_at: string };
const receivedOn = (r: Received) =>
  r.returned_on ?? new Date(r.created_at).toISOString().slice(0, 10);
/** The order of `register_entry_state`: date received, then imported at, then id. */
function receivedAfter(a: Received, b: Received) {
  const [da, db] = [receivedOn(a), receivedOn(b)];
  if (da !== db) return da > db;
  const [ta, tb] = [Date.parse(a.created_at), Date.parse(b.created_at)];
  if (ta !== tb) return ta > tb;
  return a.id > b.id;
}

/** The index as an `.xlsx`, in the locale active at export time: the two lists of the screen. */
export async function exportAsBuilt(
  index: AsBuiltIndex,
  packageCode: (id: string | null) => string,
  locale: Locale,
) {
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(t("asBuilt.export.sheet"));
  sheet.addRow(
    (
      [
        "workPackage",
        "code",
        "title",
        "revision",
        "depositedOn",
        "returnedOn",
        "reviewCode",
        "basis",
        "file",
        "sha256",
      ] as const
    ).map((c) => t(`asBuilt.columns.${c}`)),
  ).font = { bold: true };
  for (const l of index.lines)
    sheet.addRow([
      packageCode(l.workPackageId),
      l.code,
      l.title,
      l.revision ?? "",
      l.depositedOn ?? "",
      l.returnedOn ?? "",
      l.reviewCode ?? "",
      t(`asBuilt.basis.${l.basis}`),
      l.file?.fileName ?? t("asBuilt.noFile"),
      l.file?.sha256 ?? "",
    ]);
  sheet.columns.forEach((column, i) => {
    column.width = [12, 18, 40, 10, 14, 14, 12, 26, 40, 66][i];
  });
  const apart = workbook.addWorksheet(t("asBuilt.export.apartSheet"));
  apart.addRow(
    (["workPackage", "code", "title", "revision", "status", "reason"] as const).map((c) =>
      t(`asBuilt.columns.${c}`),
    ),
  ).font = { bold: true };
  for (const l of index.apart)
    apart.addRow([
      packageCode(l.workPackageId),
      l.code,
      l.title,
      l.revision ?? "",
      t(`register.statuses.${l.status}`),
      reasonText(l, t),
    ]);
  apart.columns.forEach((column, i) => {
    column.width = [12, 18, 40, 10, 14, 40][i];
  });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

/** The reason of a line apart: a person's words as written, else the register's own label. */
export function reasonText(
  l: ApartLine,
  t: (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) => string,
) {
  if ("recorded" in l.reason) return l.reason.recorded;
  const key = `register.reasons.${l.reason.derived}` as Parameters<typeof translate>[1];
  return t(key, { code: l.reason.code ?? "" });
}

export type ArchiveResult =
  | {
      ok: true;
      bytes: Uint8Array;
      included: number;
      /** Files whose stored bytes no longer match their recorded SHA-256: left out. */
      mismatched: string[];
      /** Files the caller could not read from storage: left out. */
      missing: string[];
    }
  | { ok: false; error: "tooLarge" | "empty" };

/**
 * The files of the index as stored, each checked against its recorded SHA-256, in one archive
 * with a `SHA256SUMS.txt` manifest. A file that does not match or cannot be read is left out and
 * named, never replaced.
 */
export async function archiveAsBuilt(
  db: Db,
  lines: IndexLine[],
  packageCode: (id: string | null) => string,
): Promise<ArchiveResult> {
  const paths = archivePaths(lines, (id) => packageCode(id) || "common");
  const entries: Record<string, Uint8Array> = {};
  const sums: string[] = [];
  const mismatched: string[] = [];
  const missing: string[] = [];
  let total = 0;
  for (const l of lines) {
    const path = paths.get(l.entryId);
    if (!l.file || !path) continue;
    const download = await db.storage.from("documents").download(l.file.storagePath);
    if (download.error || !download.data) {
      missing.push(path);
      continue;
    }
    const bytes = new Uint8Array(await download.data.arrayBuffer());
    total += bytes.byteLength;
    if (total > ARCHIVE_MAX_BYTES) return { ok: false, error: "tooLarge" };
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest !== l.file.sha256) {
      mismatched.push(path);
      continue;
    }
    entries[path] = bytes;
    sums.push(`${digest}  ${path}`);
  }
  if (sums.length === 0) return { ok: false, error: "empty" };
  entries["SHA256SUMS.txt"] = new TextEncoder().encode(`${sums.join("\n")}\n`);
  // Stored files are kept as they are: no compression that could be mistaken for a change.
  return {
    ok: true,
    bytes: zipSync(entries, { level: 0 }),
    included: sums.length,
    mismatched,
    missing,
  };
}
