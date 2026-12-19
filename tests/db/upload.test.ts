import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import type { PieceKind } from "@/lib/contract/kinds";
import { planIntake } from "@/lib/intake/classify";
import { confirmIntake } from "@/lib/intake/confirm.server";
import { stageIntakeFiles } from "@/lib/intake/stage.server";
import { SimulatedModel } from "@/lib/llm";
import {
  advanceBatch,
  batchReport,
  closeFile,
  openBatch,
  purgeExpiredUploads,
  putPart,
} from "@/lib/upload/batch.server";
import { PART_BYTES } from "@/lib/upload/limits";
import { type SourceFile, sendBatch, sha256Hex, type Transport } from "@/lib/upload/sender";
import { CCAP_DOCX } from "../fixtures/baseline";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";
import { dropZip, fixture, newProject, pdf, stagedRows } from "./intake-fixtures";

// R125 and R126 (Done when): a drop sent file by file in parts is staged through R8's own code
// with the same rows and counts; an interrupted drop resumes and sends only the missing parts; a
// file whose bytes do not match its declared hash is refused; every gap between declared and
// received files is listed with its count; the known-hash answer leaks nothing outside the
// person's project; a batch above the screen's 300 files is staged and confirmed in pages; nothing
// enters the contract baseline before confirmation. Every file is fabricated.

const asBytes = async (data: Blob | Uint8Array) =>
  data instanceof Uint8Array ? data : new Uint8Array(await data.arrayBuffer());

/** The server's functions called in process, as the screen's server functions call them. */
function transport(db: Db, projectId: string, kind: "drop" | "batch" = "drop") {
  const counts = { put: 0, close: 0, advance: 0 };
  const t: Transport = {
    open: (files) => openBatch(db, projectId, kind, files),
    put: async (batchId, ordinal, partNo, data) => {
      counts.put++;
      await putPart(db, batchId, ordinal, partNo, await asBytes(data));
    },
    close: (batchId, ordinal) => {
      counts.close++;
      return closeFile(db, batchId, ordinal);
    },
    advance: (batchId) => {
      counts.advance++;
      return advanceBatch(db, new SimulatedModel(), batchId);
    },
  };
  return { t, counts };
}

async function source(path: string, bytes: Uint8Array, sha256?: string): Promise<SourceFile> {
  return {
    path,
    size: bytes.length,
    sha256: sha256 ?? (await sha256Hex(bytes)),
    read: async (start, end) => bytes.subarray(start, end),
  };
}

/** Bytes no reader opens: a fabricated drawing file of `size` bytes, distinct per seed. */
function blob(size: number, seed: number) {
  const bytes = new Uint8Array(size);
  let x = seed * 2654435761;
  for (let i = 0; i < size; i += 4096) {
    x = (x * 1103515245 + 12345) >>> 0;
    bytes[i] = x & 0xff;
  }
  bytes.set(new TextEncoder().encode(`AC1027 fabricated ${seed}`));
  return bytes;
}

const comparable = (rows: Awaited<ReturnType<typeof stagedRows>>) =>
  rows.map((r) => ({
    path: r.path,
    sha256: r.sha256,
    byte_size: r.byte_size,
    read_error: r.read_error,
    kind: r.kind,
    kind_label: r.kind_label,
    piece_index: r.piece_index,
    dated_on: r.dated_on,
    origin: r.origin,
  }));

const counts = (rows: Awaited<ReturnType<typeof stagedRows>>) => {
  const states = planIntake(
    rows.map((r) => ({
      id: r.id,
      path: r.path,
      sha256: r.sha256,
      readError: r.read_error,
      kind: r.kind as PieceKind | null,
      index: r.piece_index,
      datedOn: r.dated_on,
    })),
  );
  const all = [...states.values()];
  return {
    files: rows.length,
    duplicates: all.filter((s) => s.duplicateOf).length,
    superseded: all.filter((s) => s.supersededBy).length,
    unreadable: all.filter((s) => s.problem === "unreadable").length,
    unclassified: all.filter((s) => s.problem === "unclassified").length,
  };
};

async function baselineCount(projectId: string) {
  const service = serviceClient();
  const [documents, entries] = await Promise.all([
    service
      .from("document")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId),
    service
      .from("baseline_entry")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId),
  ]);
  return { documents: documents.count, entries: entries.count };
}

describe("upload batches", () => {
  it("stages a drop sent in parts with the same rows and counts as R8's single request", async () => {
    const { db } = await newUser();
    const zip = await dropZip();
    const one = await newProject(db);
    await stageIntakeFiles(db, new SimulatedModel(), one.projectId, [
      { path: "marche.zip", bytes: zip },
    ]);
    const two = await newProject(db);
    const { t, counts: calls } = transport(db, two.projectId);
    const report = await sendBatch([await source("marche.zip", zip)], t);

    expect(report).toMatchObject({
      declaredFiles: 1,
      received: 1,
      staged: 1,
      intakeRows: 17,
      complete: true,
      gaps: [],
    });
    expect(calls.put).toBe(1);
    const viaRequest = await stagedRows(db, one.projectId);
    const viaBatch = await stagedRows(db, two.projectId);
    expect(comparable(viaBatch)).toEqual(comparable(viaRequest));
    expect(counts(viaBatch)).toEqual(counts(viaRequest));
    expect(counts(viaBatch)).toEqual({
      files: 17,
      duplicates: 1,
      superseded: 1,
      unreadable: 2,
      unclassified: 2,
    });
    // Nothing is in the baseline before a person confirms.
    expect(await baselineCount(two.projectId)).toEqual({ documents: 0, entries: 0 });
  });

  it("resumes an interrupted drop and sends only the parts the server lacks", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const files = await Promise.all(
      [0, 1, 2].map((i) =>
        source(`Plans/PLN-${i}.dwg`, blob(PART_BYTES * 2 + 1 + 1000 * i, i + 1)),
      ),
    );
    const total = 9; // three parts each
    const broken = transport(db, projectId);
    const failing: Transport = {
      ...broken.t,
      put: async (...args) => {
        if (broken.counts.put >= 4) throw new Error("network down");
        await broken.t.put(...args);
      },
    };
    await expect(sendBatch(files, failing, () => {}, 1)).rejects.toThrow("network down");
    expect(broken.counts.put).toBe(4);

    const healthy = transport(db, projectId);
    const report = await sendBatch(files, healthy.t);
    expect(healthy.counts.put).toBe(total - 4);
    expect(report).toMatchObject({ declaredFiles: 3, received: 3, staged: 3, complete: true });
    const rows = await stagedRows(db, projectId);
    expect(rows.map((r) => r.sha256).sort()).toEqual(files.map((f) => f.sha256).sort());

    // The same files again, once staged, open a new drop as a new drop did.
    const again = transport(db, projectId);
    await sendBatch(files, again.t);
    expect(again.counts.put).toBe(total);
  });

  it("refuses a file whose bytes do not match its declared hash and drops its parts", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const real = blob(PART_BYTES + 10, 7);
    const declared = await sha256Hex(blob(PART_BYTES + 10, 8));
    const { t } = transport(db, projectId);
    const report = await sendBatch([await source("Plans/faux.dwg", real, declared)], t);
    expect(report).toMatchObject({
      received: 0,
      hashMismatch: 1,
      staged: 0,
      complete: true,
      gaps: [{ ordinal: 0, path: "Plans/faux.dwg", reason: "hashMismatch" }],
    });
    const left = await serviceClient().storage.from("uploads").list(report.batchId);
    expect(left.data ?? []).toEqual([]);
    expect(await stagedRows(db, projectId)).toEqual([]);
  });

  it("lists every difference between declared and received files with its count", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const ccap = fixture(CCAP_DOCX.file);
    const drawing = blob(1000, 3);
    const opened = await openBatch(db, projectId, "drop", [
      { path: "DCE/CCAP.docx", size: ccap.length, sha256: await sha256Hex(ccap) },
      { path: "DCE/Copie de CCAP.docx", size: ccap.length, sha256: await sha256Hex(ccap) },
      { path: "DCE/huge.pdf", size: 60 * 1024 * 1024, sha256: "a".repeat(64) },
      { path: "DCE/absent.pdf", size: 2000, sha256: "b".repeat(64) },
      { path: "DCE/dessin.dwg", size: drawing.length, sha256: await sha256Hex(drawing) },
      { path: "DCE/.DS_Store", size: 10, sha256: "c".repeat(64) },
    ]);
    // Operating-system leftovers are not declared; a file above 50 MiB is not accepted.
    expect(opened.files.map((f) => [f.path, f.skip])).toEqual([
      ["DCE/CCAP.docx", null],
      ["DCE/Copie de CCAP.docx", null],
      ["DCE/huge.pdf", "too_large"],
      ["DCE/absent.pdf", null],
      ["DCE/dessin.dwg", null],
    ]);
    for (const [ordinal, bytes] of [
      [0, ccap],
      [1, ccap],
      [4, drawing],
    ] as const) {
      await putPart(db, opened.batchId, ordinal, 0, bytes);
      expect(await closeFile(db, opened.batchId, ordinal)).toBeNull();
    }
    let report = await advanceBatch(db, null, opened.batchId);
    expect(report).toMatchObject({
      declaredFiles: 5,
      received: 3,
      tooLarge: 1,
      notReceived: 1,
      repeated: 1,
      staged: 4,
      unreadable: 2,
      complete: false,
      gaps: [
        { ordinal: 2, path: "DCE/huge.pdf", reason: "tooLarge" },
        { ordinal: 3, path: "DCE/absent.pdf", reason: "notReceived" },
      ],
    });
    // A part that is not the expected size, or of a file already closed, is refused.
    await expect(putPart(db, opened.batchId, 3, 0, new Uint8Array(10))).rejects.toThrow(
      "unexpected",
    );
    await expect(putPart(db, opened.batchId, 0, 0, ccap)).rejects.toThrow("unexpected");
    await expect(closeFile(db, opened.batchId, 3)).rejects.toThrow("partsMissing");
    report = await batchReport(db, opened.batchId);
    expect(report.notReceived).toBe(1);
    const rows = await stagedRows(db, projectId);
    expect(rows.map((r) => [r.path, r.read_error])).toEqual([
      ["DCE/CCAP.docx", null],
      ["DCE/Copie de CCAP.docx", null],
      ["DCE/huge.pdf", "fileTooLarge"],
      ["DCE/dessin.dwg", "unsupportedFormat"],
    ]);
  });

  it("refuses a drop over R8's limits before any byte, and an archive in a batch", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const many = Array.from({ length: 301 }, (_, i) => ({
      path: `f${i}.pdf`,
      size: 10,
      sha256: i.toString(16).padStart(64, "0"),
    }));
    await expect(openBatch(db, projectId, "drop", many)).rejects.toThrow("overLimits");
    await expect(
      openBatch(db, projectId, "drop", [
        { path: "a.pdf", size: 200 * 1024 * 1024, sha256: "1".repeat(64) },
        { path: "b.pdf", size: 60 * 1024 * 1024, sha256: "2".repeat(64) },
      ]),
    ).rejects.toThrow("overLimits");
    const zip = await dropZip();
    const { t } = transport(db, projectId, "batch");
    const report = await sendBatch([await source("marche.zip", zip)], t);
    expect(report).toMatchObject({ staged: 1, intakeRows: 1, unreadable: 1 });
    const [row] = await stagedRows(db, projectId);
    expect(row?.read_error).toBe("unsupportedFormat");
  });

  it("answers known files only among the documents the person reads in that project", async () => {
    const owner = await newUser();
    const other = await newUser();
    const ccap = fixture(CCAP_DOCX.file);
    const sha256 = await sha256Hex(ccap);
    const held = await newProject(owner.db);
    const { t } = transport(owner.db, held.projectId);
    await sendBatch([await source("CCAP.docx", ccap)], t);
    const [row] = await stagedRows(owner.db, held.projectId);
    const confirmed = await confirmIntake(owner.db, {
      projectId: held.projectId,
      items: [{ id: row?.id as string, kind: "ccap" }],
    });
    expect(confirmed).toMatchObject([{ ok: true }]);

    const declare = [{ path: "CCAP.docx", size: ccap.length, sha256 }];
    // The project that holds it: known, and its bytes are not sent again.
    const again = transport(owner.db, held.projectId);
    const report = await sendBatch([await source("CCAP.docx", ccap)], again.t);
    expect(again.counts.put).toBe(0);
    expect(report).toMatchObject({ known: 1, staged: 1, complete: true });
    // Another project of the same person, and another person's project: not known.
    const elsewhere = await newProject(owner.db);
    expect((await openBatch(owner.db, elsewhere.projectId, "drop", declare)).files[0]?.skip).toBe(
      null,
    );
    const theirs = await newProject(other.db);
    expect((await openBatch(other.db, theirs.projectId, "drop", declare)).files[0]?.skip).toBe(
      null,
    );
    // A stranger cannot open a batch in the project that holds it.
    await expect(openBatch(other.db, held.projectId, "drop", declare)).rejects.toThrow("forbidden");
  });

  it("keeps a batch to the person who opened it, and writes only through its functions", async () => {
    const owner = await newUser();
    const stranger = await newUser();
    const { projectId } = await newProject(owner.db);
    const ccap = fixture(CCAP_DOCX.file);
    const opened = await openBatch(owner.db, projectId, "drop", [
      { path: "CCAP.docx", size: ccap.length, sha256: await sha256Hex(ccap) },
    ]);
    await expect(putPart(stranger.db, opened.batchId, 0, 0, ccap)).rejects.toThrow("forbidden");
    expect(
      (await stranger.db.from("upload_batch").select("id").eq("id", opened.batchId)).data,
    ).toEqual([]);
    const forged = await owner.db.from("upload_part").insert({
      project_id: projectId,
      batch_id: opened.batchId,
      ordinal: 0,
      part_no: 0,
      byte_size: ccap.length,
    });
    expect(forged.error).not.toBeNull();
    const rewrite = await owner.db
      .from("upload_file")
      .update({ sha256: "0".repeat(64) })
      .eq("batch_id", opened.batchId);
    expect(rewrite.error).not.toBeNull();
    // The bucket is the server's own: a person reads and writes nothing there.
    const listed = await owner.db.storage.from("uploads").list(opened.batchId);
    expect(listed.data ?? []).toEqual([]);
    const written = await owner.db.storage.from("uploads").upload(`${opened.batchId}/0/0`, ccap);
    expect(written.error).not.toBeNull();
  });

  it("stages a batch above the screen's 300 files and confirms it in pages", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const files = await Promise.all(
      Array.from({ length: 305 }, async (_, i) =>
        source(
          `Plans/PLN-CVC-${String(i).padStart(3, "0")}-ind A.pdf`,
          await pdf([`PLN CVC ${i} (fictif)`, "Indice A", "Echelle 1/100"]),
        ),
      ),
    );
    const { t, counts: calls } = transport(db, projectId, "batch");
    const report = await sendBatch(files, t);
    expect(report).toMatchObject({ declaredFiles: 305, staged: 305, complete: true, gaps: [] });
    expect(calls.advance).toBeGreaterThanOrEqual(Math.ceil(305 / 20));
    expect(await baselineCount(projectId)).toEqual({ documents: 0, entries: 0 });

    const rows: Awaited<ReturnType<typeof stagedRows>> = [];
    for (let from = 0; ; from += 1000) {
      const page = await db
        .from("intake_file")
        .select("*")
        .eq("batch_id", report.batchId)
        .order("ordinal")
        .range(from, from + 999);
      rows.push(...(page.data ?? []));
      if ((page.data ?? []).length < 1000) break;
    }
    expect(rows).toHaveLength(305);
    expect(rows.every((r) => r.kind === "drawing")).toBe(true);
    for (let i = 0; i < rows.length; i += 300) {
      const outcomes = await confirmIntake(db, {
        projectId,
        items: rows.slice(i, i + 300).map((r) => ({ id: r.id, kind: "drawing" as const })),
      });
      expect(outcomes.filter((o) => !o.ok)).toEqual([]);
    }
    expect(await baselineCount(projectId)).toEqual({ documents: 305, entries: 305 });
  }, 300_000);

  it("removes a batch's bytes after 72 hours, records it and refuses it afterwards", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const bytes = blob(PART_BYTES + 5, 11);
    const opened = await openBatch(db, projectId, "drop", [
      { path: "a.dwg", size: bytes.length, sha256: await sha256Hex(bytes) },
    ]);
    await putPart(db, opened.batchId, 0, 0, bytes.subarray(0, PART_BYTES));
    const stored = await serviceClient().storage.from("uploads").list(`${opened.batchId}/0`);
    expect(stored.data?.map((o) => o.name)).toEqual(["0"]);
    // Age the batch as the owner, past the insert-only trigger.
    ownerSql(
      `set session_replication_role = replica; update public.upload_batch set created_at = now() - interval '73 hours' where id = '${opened.batchId}'`,
    );
    expect(await purgeExpiredUploads(serviceClient())).toBeGreaterThanOrEqual(1);
    const left = await serviceClient().storage.from("uploads").list(`${opened.batchId}/0`);
    expect(left.data ?? []).toEqual([]);
    await expect(putPart(db, opened.batchId, 0, 1, bytes.subarray(PART_BYTES))).rejects.toThrow(
      "closed",
    );
    expect(await batchReport(db, opened.batchId)).toMatchObject({ purged: true, notReceived: 1 });
  });

  it("purges a batch of more than 1,000 objects before recording it as purged", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const bytes = blob(100, 21);
    const opened = await openBatch(db, projectId, "drop", [
      { path: "a.dwg", size: bytes.length, sha256: await sha256Hex(bytes) },
    ]);
    const service = serviceClient();
    // Objects under the batch's folder, as many parts of large files would leave. Sent 25 at a
    // time: 1,050 at once took every connection of Storage's pool for 15 s, so that most of them
    // failed unnoticed, and another test file's upload in that window failed with "The
    // connection to the database timed out".
    for (let start = 0; start < 1050; start += 25) {
      const sent = await Promise.all(
        Array.from({ length: 25 }, (_, i) =>
          service.storage
            .from("uploads")
            .upload(`${opened.batchId}/0/${start + i}`, new Uint8Array(1)),
        ),
      );
      expect(sent.filter((r) => r.error)).toEqual([]);
    }
    ownerSql(
      `set session_replication_role = replica; update public.upload_batch set created_at = now() - interval '73 hours' where id = '${opened.batchId}'`,
    );
    await purgeExpiredUploads(service);
    const left = await service.storage.from("uploads").list(`${opened.batchId}/0`, { limit: 10 });
    expect(left.data ?? []).toEqual([]);
    expect(await batchReport(db, opened.batchId)).toMatchObject({ purged: true });
  }, 120_000);

  it("lists an archive that would unpack past a drop's 300 files instead of stalling", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const entries: Record<string, Uint8Array> = {};
    for (let i = 0; i < 290; i++) entries[`DCE/note-${i}.txt`] = strToU8(`fabricated ${i}`);
    const zip = zipSync(entries);
    const files = [await source("marche.zip", zip)];
    for (let i = 0; i < 19; i++) files.push(await source(`Plans/p${i}.dwg`, blob(100, 100 + i)));
    const { t } = transport(db, projectId);
    const report = await sendBatch(files, t);
    expect(report).toMatchObject({ declaredFiles: 20, staged: 20, intakeRows: 20, complete: true });
    const rows = await stagedRows(db, projectId);
    expect(rows.find((r) => r.path === "marche.zip")?.read_error).toBe("dropTooLarge");
  });

  it("lists an archive whose path leaves no room for its files' names instead of stalling", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const zip = zipSync({ "note.txt": strToU8("fabricated note") });
    const long = `${"d".repeat(994)}/m.zip`;
    expect(long).toHaveLength(1000);
    const { t } = transport(db, projectId);
    const report = await sendBatch([await source(long, zip)], t);
    expect(report).toMatchObject({ declaredFiles: 1, staged: 1, intakeRows: 1, complete: true });
    const rows = await stagedRows(db, projectId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ path: long, read_error: "archivePathTooLong" });
  });

  it("lists a received archive with nothing to import inside", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const zip = zipSync({ "__MACOSX/._a": strToU8("x"), ".DS_Store": strToU8("y") });
    const { t } = transport(db, projectId);
    const report = await sendBatch([await source("vide.zip", zip)], t);
    expect(report).toMatchObject({
      staged: 1,
      intakeRows: 0,
      gaps: [{ ordinal: 0, path: "vide.zip", reason: "nothingInside" }],
    });
  });

  it("never stores bytes in the project under a digest they do not have", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const claimed = await sha256Hex(fixture(CCAP_DOCX.file));
    const opened = await openBatch(db, projectId, "drop", [
      { path: "CCAP.docx", size: 0, sha256: claimed },
    ]);
    // Called directly, as a person could through the database's API: the hash is the caller's.
    const args = { p_batch_id: opened.batchId, p_ordinal: 0, p_part_no: 0, p_byte_size: 0 };
    expect((await db.rpc("record_upload_part", args)).error).toBeNull();
    const closed = await db.rpc("close_upload_file", {
      p_batch_id: opened.batchId,
      p_ordinal: 0,
      p_received_sha256: claimed,
    });
    expect(closed.error).toBeNull();
    // No assembled object exists: staging the file fails, it never stores an empty object.
    await expect(advanceBatch(db, null, opened.batchId)).rejects.toThrow();
    const stored = await serviceClient().storage.from("documents").list(projectId);
    expect((stored.data ?? []).map((o) => o.name)).not.toContain(claimed);
  });
});
