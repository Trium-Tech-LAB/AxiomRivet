import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  importSpecificationFile,
  MAX_UPLOAD_BYTES,
  readUpload,
} from "@/lib/specification/import.server";
import { CCTP_NUMBERED, CCTP_STYLES_DOCX, SCAN_PDF } from "../fixtures/expected";
import { type Db, newUser } from "./helpers";

const load = (name: string): Uint8Array =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  );

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function newProject(db: Db): Promise<string> {
  const project = await db.from("project").insert({ name: "Import test" }).select().single();
  if (project.error) throw project.error;
  return project.data.id;
}

async function fragmentsOf(db: Db, documentId: string) {
  const result = await db
    .from("fragment")
    .select("ordinal, page, article, text")
    .eq("document_id", documentId)
    .order("ordinal");
  if (result.error) throw result.error;
  return result.data;
}

const pdfFile = (name: string) => ({ name, type: "application/pdf", bytes: load(name) });
const docxType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

describe("specification import", () => {
  const expectedPairs = CCTP_NUMBERED.sections.flatMap((section) =>
    section.segments.map((segment) => ({ article: section.number, page: segment.page })),
  );

  it("stores the fragments, the file, and recognises the same file imported again", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const file = pdfFile(CCTP_NUMBERED.file);

    const first = await importSpecificationFile(db, projectId, file);
    expect(first).toMatchObject({
      ok: true,
      duplicate: false,
      fragmentCount: expectedPairs.length,
    });
    if (!first.ok) throw new Error("import failed");

    const rows = await fragmentsOf(db, first.documentId);
    expect(rows).toHaveLength(expectedPairs.length);
    expect(rows.map((r) => ({ article: r.article, page: r.page }))).toEqual(expectedPairs);
    expect(rows.map((r) => r.ordinal)).toEqual(rows.map((_, i) => i));

    const stored = await db.storage
      .from("documents")
      .download(`${projectId}/${sha256(file.bytes)}`);
    expect(stored.error).toBeNull();
    expect(new Uint8Array(await (stored.data as Blob).arrayBuffer())).toEqual(file.bytes);

    const again = await importSpecificationFile(db, projectId, file);
    expect(again).toEqual({
      ok: true,
      documentId: first.documentId,
      duplicate: true,
      fragmentCount: expectedPairs.length,
      pendingLinks: [],
      unread: false,
    });
    expect(await fragmentsOf(db, first.documentId)).toHaveLength(expectedPairs.length);
    const documents = await db.from("document").select("id").eq("project_id", projectId);
    expect(documents.data).toHaveLength(1);
  });

  it("refuses a PDF without a text layer and creates no document", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);

    const result = await importSpecificationFile(db, projectId, pdfFile(SCAN_PDF.file));
    expect(result).toEqual({ ok: false, error: "pdfWithoutText" });

    const documents = await db.from("document").select("id").eq("project_id", projectId);
    expect(documents.error).toBeNull();
    expect(documents.data).toEqual([]);
  });

  it("receives a PDF without a text layer unread only when a person asks for it (audit J2)", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    // A scanned piece that is not a drawing: received, in the baseline, with no fragment to cite.
    const result = await importSpecificationFile(db, projectId, pdfFile(SCAN_PDF.file), {
      kind: "ccap",
      acceptUnread: true,
    });
    if (!result.ok) throw new Error(`import refused: ${result.error}`);
    expect(result).toMatchObject({ unread: true, fragmentCount: 0, duplicate: false });
    expect(await fragmentsOf(db, result.documentId)).toEqual([]);
    // Dropped again, the same file is a duplicate that still reads as received unread.
    const again = await importSpecificationFile(db, projectId, pdfFile(SCAN_PDF.file), {
      kind: "ccap",
      acceptUnread: true,
    });
    expect(again).toMatchObject({ ok: true, duplicate: true, unread: true, fragmentCount: 0 });
    const inForce = await db.rpc("baseline_in_force", {
      p_project_id: projectId,
      p_effective_on: "9999-12-31",
    });
    expect(inForce.data?.map((r) => r.document_id)).toEqual([result.documentId]);
    // Asked for a file that reads: it is read as usual, and not marked unread.
    const read = await importSpecificationFile(db, projectId, pdfFile(CCTP_NUMBERED.file), {
      acceptUnread: true,
    });
    expect(read).toMatchObject({ ok: true, unread: false });
    // A price schedule that came as a scan has no workbook to map: received unread the same way.
    const scannedDpgf = await importSpecificationFile(
      db,
      await newProject(db),
      pdfFile(SCAN_PDF.file),
      { kind: "dpgf", acceptUnread: true },
    );
    expect(scannedDpgf).toMatchObject({ ok: true, unread: true, fragmentCount: 0 });
  });

  it("imports a .docx with null pages", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const bytes = load(CCTP_STYLES_DOCX.file);

    const result = await importSpecificationFile(db, projectId, {
      name: CCTP_STYLES_DOCX.file,
      type: docxType,
      bytes,
    });
    expect(result).toMatchObject({
      ok: true,
      duplicate: false,
      fragmentCount: CCTP_STYLES_DOCX.sections.length,
    });
    if (!result.ok) throw new Error("import failed");

    const rows = await fragmentsOf(db, result.documentId);
    expect(rows).toHaveLength(CCTP_STYLES_DOCX.sections.length);
    expect(rows.every((r) => r.page === null)).toBe(true);
  });

  it("stores the file name without control characters", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const result = await importSpecificationFile(db, projectId, {
      ...pdfFile(CCTP_NUMBERED.file),
      name: "cc\u0000tp\u0007.pdf",
    });
    expect(result).toMatchObject({ ok: true });
    const stored = await db.from("document").select("file_name").eq("project_id", projectId);
    expect(stored.data).toEqual([{ file_name: "cctp.pdf" }]);
  });
});

describe("readUpload", () => {
  const form = (file?: File) => {
    const data = new FormData();
    data.set("projectId", "6f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f");
    if (file) data.set("file", file);
    return data;
  };

  it("refuses an oversized file by its declared size, without reading its bytes", async () => {
    const file = new File(["x"], "big.pdf");
    Object.defineProperty(file, "size", { value: MAX_UPLOAD_BYTES + 1 });
    const read = vi.spyOn(file, "arrayBuffer");
    const upload = await readUpload(form(file));
    expect(upload.error).toBe("fileTooLarge");
    expect(read).not.toHaveBeenCalled();
  });

  it("accepts a file at the cap", async () => {
    const file = new File(["x"], "ok.pdf");
    Object.defineProperty(file, "size", { value: MAX_UPLOAD_BYTES });
    expect((await readUpload(form(file))).error).toBeNull();
  });

  it("reports a missing or empty file", async () => {
    expect((await readUpload(form())).error).toBe("missingFile");
    expect((await readUpload(form(new File([], "empty.pdf")))).error).toBe("missingFile");
  });
});
