import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { importSpecificationFile } from "@/lib/specification/import.server";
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
});
