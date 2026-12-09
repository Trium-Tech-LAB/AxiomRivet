import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { type CommentSource, importCommentFile } from "@/lib/comments/import.server";
import { findSavedMapping } from "@/lib/comments/mapping.server";
import type { SkippedEntry } from "@/lib/comments/types";
import { previewSheets } from "@/lib/comments/xlsx";
import { ANNOTATED_PDF, BCF_21, BCF_30, BCF_TRAVERSAL, VISA_XLSX } from "../fixtures/expected";
import { type Db, newUser, storedAt } from "./helpers";

const load = (name: string): Uint8Array =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  );

async function newProject(db: Db): Promise<string> {
  const project = await db
    .from("project")
    .insert({ name: "Comment import test" })
    .select()
    .single();
  if (project.error) throw project.error;
  return project.data.id;
}

async function documentsOf(db: Db, projectId: string) {
  const result = await db
    .from("document")
    .select("id, source_entry_count, skipped_entries")
    .eq("project_id", projectId);
  if (result.error) throw result.error;
  return result.data;
}

async function commentsOf(db: Db, documentId: string) {
  const result = await db
    .from("comment")
    .select(
      "ordinal, anchor, original_text, bcf_status, bcf_type, snapshot_path, model_file, element_ids",
    )
    .eq("document_id", documentId)
    .order("ordinal");
  if (result.error) throw result.error;
  return result.data;
}

const xlsx = {
  name: VISA_XLSX.file,
  type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  bytes: load(VISA_XLSX.file),
};
const visaSource: CommentSource = {
  type: "review_sheet",
  sheet: VISA_XLSX.commentSheet,
  mapping: { comment: "C", reviewedDocument: "B", itemMark: "A", author: "D" },
};
const pdf = { name: ANNOTATED_PDF.file, type: "application/pdf", bytes: load(ANNOTATED_PDF.file) };
const pdfSource: CommentSource = { type: "annotated_pdf" };
const bcf = { name: BCF_21.file, type: "application/zip", bytes: load(BCF_21.file) };
const bcfSource: CommentSource = { type: "bcf" };

/** Imports once, then checks the returned and the persisted reconciliation against `counts`. */
async function importAndCheck(
  file: { name: string; type: string; bytes: Uint8Array },
  source: CommentSource,
  counts: { entries: number; comments: number; skipped: number },
) {
  const { db } = await newUser();
  const projectId = await newProject(db);
  const result = await importCommentFile(db, projectId, file, source);
  if (!result.ok) throw new Error(`import refused: ${result.error}`);

  expect(result).toMatchObject({
    duplicate: false,
    sourceEntries: counts.entries,
    created: counts.comments,
  });
  expect(result.skipped).toHaveLength(counts.skipped);

  const documents = await documentsOf(db, projectId);
  expect(documents).toHaveLength(1);
  expect(documents[0]?.source_entry_count).toBe(counts.entries);
  expect(documents[0]?.skipped_entries).toEqual(result.skipped);
  const comments = await commentsOf(db, result.documentId);
  expect(comments).toHaveLength(counts.comments);
  expect(comments.map((c) => c.ordinal)).toEqual(comments.map((_, i) => i));
  return { db, projectId, result, comments };
}

describe("comment import", () => {
  it("stores the review sheet with its reconciliation (12 entries, 9 comments, 3 skipped)", async () => {
    const { comments } = await importAndCheck(xlsx, visaSource, {
      entries: VISA_XLSX.sourceEntries,
      comments: VISA_XLSX.commentCount,
      skipped: 3,
    });
    expect(comments.map((c) => c.original_text)).toEqual(VISA_XLSX.comments.map((c) => c.text));
  });

  it("stores the annotated PDF with its reconciliation (5 entries, 3 comments, 2 skipped)", async () => {
    const { result } = await importAndCheck(pdf, pdfSource, {
      entries: ANNOTATED_PDF.sourceEntries,
      comments: ANNOTATED_PDF.commentCount,
      skipped: 2,
    });
    expect(result.skipped.map((s) => s.reason)).toEqual([
      "annotationWithoutText",
      "unsupportedAnnotation",
    ]);
  });

  it("stores the BCF topics with their metadata and snapshots (6 entries, 5 comments, 1 skipped)", async () => {
    const { db, projectId, result, comments } = await importAndCheck(bcf, bcfSource, {
      entries: BCF_21.sourceEntries,
      comments: BCF_21.commentCount,
      skipped: 1,
    });
    expect(result.skipped).toEqual([
      { anchor: { kind: "bcf", topic: BCF_21.skipped[0]?.guid ?? "" }, reason: "topicWithoutText" },
    ] satisfies SkippedEntry[]);

    for (const expected of BCF_21.kept) {
      const comment = comments.find(
        (c) => (c.anchor as { topic?: string }).topic === expected.guid,
      );
      if (!comment) throw new Error(`topic ${expected.guid} not stored`);
      expect(comment.bcf_status).toBe(expected.status);
      expect(comment.bcf_type).toBe(expected.type);
      expect(comment.model_file).toBe(expected.modelFile);
      expect(comment.element_ids).toEqual(expected.ifcGuids);

      if (!expected.hasValidSnapshot) {
        expect(comment.snapshot_path).toBeNull();
        continue;
      }
      expect(comment.snapshot_path).toMatch(new RegExp(`^${projectId}/`));
      const stored = await db.storage.from("documents").download(comment.snapshot_path ?? "");
      expect(stored.error).toBeNull();
      const bytes = new Uint8Array(await (stored.data as Blob).arrayBuffer());
      expect([...bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    }
    expect(comments.filter((c) => c.snapshot_path !== null)).toHaveLength(
      BCF_21.kept.filter((t) => t.hasValidSnapshot).length,
    );
  });

  it.each([
    { label: "review sheet", file: xlsx, source: visaSource, entries: 12, comments: 9 },
    { label: "annotated PDF", file: pdf, source: pdfSource, entries: 5, comments: 3 },
    { label: "BCF archive", file: bcf, source: bcfSource, entries: 6, comments: 5 },
  ])("recognises the $label imported again and creates nothing", async (c) => {
    const { db, projectId, result } = await importAndCheck(c.file, c.source, {
      entries: c.entries,
      comments: c.comments,
      skipped: c.entries - c.comments,
    });

    const again = await importCommentFile(db, projectId, c.file, c.source);
    expect(again).toEqual({ ...result, duplicate: true });
    expect(await documentsOf(db, projectId)).toHaveLength(1);
    expect(await commentsOf(db, result.documentId)).toHaveLength(c.comments);
  });

  it.each([
    { label: "BCF 3.0", file: BCF_30.file, error: "bcfVersion" },
    { label: "path traversal", file: BCF_TRAVERSAL.file, error: "unsafeArchive" },
  ])("refuses the $label archive and creates no document", async (c) => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const result = await importCommentFile(
      db,
      projectId,
      { name: c.file, type: "application/zip", bytes: load(c.file) },
      bcfSource,
    );
    expect(result).toEqual({ ok: false, error: c.error });
    expect(await documentsOf(db, projectId)).toEqual([]);
  });

  it("rejects a reconciliation that does not add up and creates no document", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const result = await db.rpc("import_comments", {
      p_project_id: projectId,
      p_type: "review_sheet",
      p_file_name: "mismatch.xlsx",
      ...storedAt(projectId),
      p_source_entry_count: 3,
      p_skipped_entries: [],
      p_comments: [
        {
          ordinal: 0,
          anchor: { kind: "cell", sheet: "Visa", cell: "C2" },
          original_text: "One comment out of three entries.",
        },
      ],
    });
    expect(result.error?.code).toBe("23514");
    expect(await documentsOf(db, projectId)).toEqual([]);
  });

  it("stores the file name without control characters", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const result = await importCommentFile(
      db,
      projectId,
      { ...pdf, name: "pl\u0000an\u0007.pdf" },
      pdfSource,
    );
    expect(result.ok).toBe(true);
    const stored = await db.from("document").select("file_name").eq("project_id", projectId);
    expect(stored.data).toEqual([{ file_name: "plan.pdf" }]);
  });

  it("reads a sheet under the header row a person chose, and finds that row again on the next file", async () => {
    /** A title block of two lines above the headers; `remarks` rows under them. */
    const titled = async (remarks: string[]) => {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet("Visa");
      sheet.addRow(["Fiche d'observations"]);
      sheet.addRow(["Projet", "Tour fabriquée"]);
      sheet.addRow(["N°", "Document", "Observation du MOE"]);
      for (const [i, text] of remarks.entries()) sheet.addRow([i + 1, "CVC-PLN-001", text]);
      return {
        name: "visa.xlsx",
        type: xlsx.type,
        bytes: new Uint8Array(await workbook.xlsx.writeBuffer()),
      };
    };
    const { db } = await newUser();
    const projectId = await newProject(db);
    const first = await titled(["Débit à justifier.", "Trappe d'accès à prévoir."]);
    const sheets = await previewSheets(first.bytes);
    // Nothing saved yet, and the detected row is a line of the title block.
    expect(sheets[0]?.headerRow).toBe(1);
    expect(await findSavedMapping(db, projectId, sheets)).toBeNull();
    const imported = await importCommentFile(db, projectId, first, {
      type: "review_sheet",
      sheet: "Visa",
      mapping: { comment: "C", reviewedDocument: "B" },
      headerRow: 3,
    });
    expect(imported).toMatchObject({ ok: true, sourceEntries: 2, created: 2, skipped: [] });
    // The mapping is saved with the headers of the chosen row, and fits the next file on it.
    const next = await titled(["Calorifuge à compléter."]);
    expect(await findSavedMapping(db, projectId, await previewSheets(next.bytes))).toEqual({
      sheet: "Visa",
      headerRow: 3,
      mapping: {
        comment: "C",
        reviewedDocument: "B",
        itemMark: null,
        author: null,
        workPackage: null,
        dueDate: null,
      },
      codeCell: null,
    });
  });
});
