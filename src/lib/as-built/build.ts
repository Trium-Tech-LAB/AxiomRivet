// R45 (step 64 of docs/PLAN-v3.md): the index of the as-built file (DOE), built from the document
// register. Pure: the reads are in as-built.server.ts, under the caller's row-level security.
// Nothing is generated or rewritten: the index names the revisions the client validated and the
// files as they were stored.

import type { Status } from "../register/rank";

/** One register entry as the index reads it (register_entry_state and what it points at). */
export type EntryIn = {
  entryId: string;
  workPackageId: string | null;
  code: string;
  title: string;
  /** The status the register shows: the one a person recorded, else the derived one. */
  derivedStatus: Status;
  derivedReason: string;
  recordedStatus: Status | null;
  recordedReason: string | null;
  /** The latest revision submitted to the client, and the code of its return. */
  latestRevision: string | null;
  latestCode: string | null;
  /** The index being drafted now, when nothing was submitted yet. */
  currentIndex: string | null;
};

export type StoredFile = {
  documentId: string;
  fileName: string;
  sha256: string;
  storagePath: string;
};

export type Dates = { depositedOn: string | null; returnedOn: string | null };

/** How the revision is known to be validated: by the client's code, or by a person's record. */
export type Basis = "review_code" | "recorded";

export type IndexLine = {
  entryId: string;
  workPackageId: string | null;
  code: string;
  title: string;
  revision: string | null;
  depositedOn: string | null;
  returnedOn: string | null;
  reviewCode: string | null;
  basis: Basis;
  /** The file of that revision as stored, or null when none was imported. */
  file: StoredFile | null;
};

export type ApartLine = {
  entryId: string;
  workPackageId: string | null;
  code: string;
  title: string;
  revision: string | null;
  status: Status;
  /** A person's reason, as written, or the derived reason's key. */
  reason: { recorded: string } | { derived: string; code: string | null };
};

export type AsBuiltIndex = { lines: IndexLine[]; apart: ApartLine[] };

const key = (entryId: string, revision: string) => `${entryId}\u0000${revision}`;

/**
 * Each entry validated (the register's status) gives one line: its latest revision submitted
 * (or, when a person recorded it validated before any submission, its current index), the dates
 * of that revision's deposit and return, the review code that validated it, and its stored file.
 * Every other entry is listed apart, with its status and reason.
 */
export function buildIndex(
  entries: EntryIn[],
  dates: Map<string, Dates>,
  files: Map<string, StoredFile>,
): AsBuiltIndex {
  const lines: IndexLine[] = [];
  const apart: ApartLine[] = [];
  for (const e of entries) {
    const status = e.recordedStatus ?? e.derivedStatus;
    const revision = e.latestRevision ?? e.currentIndex;
    if (status !== "validated") {
      apart.push({
        entryId: e.entryId,
        workPackageId: e.workPackageId,
        code: e.code,
        title: e.title,
        revision: e.latestRevision,
        status,
        reason:
          e.recordedStatus !== null
            ? { recorded: e.recordedReason ?? "" }
            : { derived: e.derivedReason, code: e.latestCode },
      });
      continue;
    }
    // The client's code validated it only when the derived status says so; otherwise a person
    // recorded it, and the index shows no code as if the client had given one.
    const basis: Basis =
      e.derivedStatus === "validated" && e.latestRevision !== null ? "review_code" : "recorded";
    const at = revision ? dates.get(key(e.entryId, revision)) : undefined;
    lines.push({
      entryId: e.entryId,
      workPackageId: e.workPackageId,
      code: e.code,
      title: e.title,
      revision,
      depositedOn: at?.depositedOn ?? null,
      returnedOn: at?.returnedOn ?? null,
      reviewCode: basis === "review_code" ? e.latestCode : null,
      basis,
      file: revision ? (files.get(key(e.entryId, revision)) ?? null) : null,
    });
  }
  const order = (a: { code: string }, b: { code: string }) => a.code.localeCompare(b.code, "en");
  return { lines: lines.sort(order), apart: apart.sort(order) };
}

export const revisionKey = key;

/**
 * The path of each file in the archive: the package code (or `common`), then the file name; a
 * second file of the same name in one folder is prefixed with its entry code and revision.
 */
export function archivePaths(lines: IndexLine[], packageCode: (id: string | null) => string) {
  const taken = new Set<string>();
  const paths = new Map<string, string>();
  for (const l of lines) {
    if (!l.file) continue;
    const folder = safe(packageCode(l.workPackageId));
    let path = `${folder}/${safe(l.file.fileName)}`;
    if (taken.has(path))
      path = `${folder}/${safe(`${l.code}_${l.revision ?? ""}_${l.file.fileName}`)}`;
    taken.add(path);
    paths.set(l.entryId, path);
  }
  return paths;
}

/** A name usable as one path segment of an archive: no separator, no control character. */
const safe = (name: string) =>
  [...name]
    .map((c) => (c.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(c) ? "_" : c))
    .join("")
    .replace(/^\.+/, "_") || "_";
