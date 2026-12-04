import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { translate } from "@/i18n";
import { importCommentFile } from "@/lib/comments/import.server";
import type { Anchor } from "@/lib/comments/types";
import { parseReviewSheet } from "@/lib/comments/xlsx";
import { fillReviewSheet } from "@/lib/reply-sheet/export.server";
import { buildTemplate, diffWorkbooks, TEMPLATE } from "../fixtures/reply-sheet";
import { type Db, digest, newUser } from "./helpers";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function must<T>(
  query: PromiseLike<{ data: T; error: { message: string } | null }>,
): Promise<NonNullable<T>> {
  const { data, error } = await query;
  if (error || data === null || data === undefined) throw new Error(error?.message ?? "no data");
  return data as NonNullable<T>;
}

const importSheet = async (db: Db, projectId: string, name: string, bytes: Uint8Array) => {
  const imported = await importCommentFile(
    db,
    projectId,
    { name, type: XLSX, bytes },
    { type: "review_sheet", sheet: TEMPLATE.sheet, mapping: { comment: TEMPLATE.commentColumn } },
  );
  if (!imported.ok) throw new Error(imported.error);
  return imported.documentId;
};

const saveTemplate = (db: Db, projectId: string, unvalidated: "empty" | "marked") =>
  db.rpc("save_reply_sheet_template", {
    p_project_id: projectId,
    p_columns: TEMPLATE.columns,
    p_unvalidated: unvalidated,
    p_author_name: "",
  });

const cellOf = async (bytes: Uint8Array, cell: string) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
  return workbook.getWorksheet(TEMPLATE.sheet)?.getCell(cell).value;
};

const REPLY_3 = "Le débit d'air neuf est porté à 1 200 m3/h.";
const REPLY_5 = "Les registres sont ajoutés à l'indice B.";

/** A project with the template imported as a review return and one decision per kind of row. */
async function setUp(options: Parameters<typeof buildTemplate>[0] = {}) {
  const { db } = await newUser();
  const project = await must(
    db.from("project").insert({ name: "Reply sheet" }).select("id").single(),
  );
  const original = await buildTemplate(options);
  const documentId = await importSheet(db, project.id, "visa-indA.xlsx", original);
  const spec = await must(
    db.rpc("import_specification", {
      p_project_id: project.id,
      p_file_name: "cctp.pdf",
      p_sha256: digest(),
      p_storage_path: `${project.id}/cctp-${randomUUID()}`,
      p_fragments: [
        { ordinal: 0, article: "4.2", page: 3, text: "Débit d'air neuf de 1 200 m3/h." },
      ],
    }),
  );
  const fragment = await must(db.from("fragment").select("id").eq("document_id", spec).single());
  const comments = await must(
    db.from("comment").select("id, anchor").eq("document_id", documentId).order("ordinal"),
  );
  const atRow = (row: number) => {
    const found = comments.find((c) => (c.anchor as Anchor & { cell: string }).cell === `C${row}`);
    if (!found) throw new Error(`no remark on row ${row}`);
    return found.id;
  };
  const record = async (
    row: number,
    reply: string,
    status: "validated" | "proposed",
    citations: { fragment_id: string; passage: string }[] = [],
  ) => {
    const recorded = await db.rpc("record_assessment", {
      p_comment_id: atRow(row),
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: reply,
      p_origin: "human",
      p_status: status,
      p_citations: citations,
    });
    if (recorded.error) throw new Error(recorded.error.message);
  };
  await record(3, REPLY_3, "validated", [{ fragment_id: fragment.id, passage: "1 200 m3/h" }]);
  // A validated reply holding a banned verdict word is never written (invariant 1).
  await record(4, "La gaine est conforme au CCTP.", "validated");
  // Its date cell holds a formula: the reply is written, the date is not.
  await record(5, REPLY_5, "validated");
  // A proposal not validated; row 8 has no assessment at all.
  await record(7, "Niveau sonore de 30 dB(A).", "proposed");
  return { db, projectId: project.id, documentId, original };
}

describe("replies written into the project manager's sheet", () => {
  it("fills only the mapped cells of validated rows, cell by cell, and reopens with the same counts", async () => {
    const { db, projectId, documentId, original } = await setUp();
    expect(await fillReviewSheet(db, documentId, "en")).toEqual({ ok: false, error: "noTemplate" });
    expect((await saveTemplate(db, projectId, "empty")).error).toBeNull();

    const filled = await fillReviewSheet(db, documentId, "en");
    if (!filled.ok) throw new Error(filled.error);
    expect(filled).toMatchObject({
      written: 2,
      unvalidated: 2,
      fileName: "visa-indA-replies.xlsx",
    });
    expect(filled.notWritten.sort()).toEqual(["D4", TEMPLATE.formulaCell].sort());
    expect((await diffWorkbooks(original, filled.bytes)).sort()).toEqual(
      ["D3", "E3", "F3", "G3", "D5", "E5"].map((c) => `Visa!${c}`).sort(),
    );
    expect(await cellOf(filled.bytes, "D3")).toBe(REPLY_3);
    expect(await cellOf(filled.bytes, "E3")).toBe(
      translate("en", "assessment.technicalMerit.justified"),
    );
    expect(await cellOf(filled.bytes, "F3")).toBe("4.2");
    expect(await cellOf(filled.bytes, "G3")).toMatch(/^\d{1,2}\/\d{1,2}\/\d{2}$/);
    expect(await cellOf(filled.bytes, "D5")).toBe(REPLY_5);

    const mapping = { comment: TEMPLATE.commentColumn };
    const [before, after] = await Promise.all([
      parseReviewSheet(original, TEMPLATE.sheet, mapping),
      parseReviewSheet(filled.bytes, TEMPLATE.sheet, mapping),
    ]);
    expect(after).toEqual(before);

    // Labels in the locale active at export time.
    const french = await fillReviewSheet(db, documentId, "fr");
    if (!french.ok) throw new Error(french.error);
    expect(await cellOf(french.bytes, "E3")).toBe(
      translate("fr", "assessment.technicalMerit.justified"),
    );
    expect(await cellOf(french.bytes, "G3")).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
  });

  it("writes the contract status in its own column, beside the technical merit", async () => {
    const { db, projectId, documentId } = await setUp();
    const { reply, status, reference } = TEMPLATE.columns;
    const saved = await db.rpc("save_reply_sheet_template", {
      p_project_id: projectId,
      // Two columns, two axes: merit where the reference was, contract status in the status one.
      p_columns: { reply, status: reference, contractStatus: status },
      p_unvalidated: "empty",
      p_author_name: "",
    });
    expect(saved.error).toBeNull();
    const filled = await fillReviewSheet(db, documentId, "fr");
    if (!filled.ok) throw new Error(filled.error);
    expect(await cellOf(filled.bytes, `${reference.column}3`)).toBe(
      translate("fr", "assessment.technicalMerit.justified"),
    );
    expect(await cellOf(filled.bytes, `${status.column}3`)).toBe(
      translate("fr", "assessment.contractStatus.in_scope"),
    );
  });

  it("marks the rows not validated when the project chooses so, and counts them", async () => {
    const { db, projectId, documentId, original } = await setUp();
    expect((await saveTemplate(db, projectId, "empty")).error).toBeNull();
    // Insert-only: the latest mapping is the one in force.
    expect((await saveTemplate(db, projectId, "marked")).error).toBeNull();
    const filled = await fillReviewSheet(db, documentId, "fr");
    if (!filled.ok) throw new Error(filled.error);
    expect(filled).toMatchObject({ written: 2, unvalidated: 2 });
    expect((await diffWorkbooks(original, filled.bytes)).sort()).toEqual(
      ["D3", "E3", "F3", "G3", "D5", "E5", "D7", "D8"].map((c) => `Visa!${c}`).sort(),
    );
    for (const cell of ["D7", "D8"])
      expect(await cellOf(filled.bytes, cell)).toBe(translate("fr", "export.status.notValidated"));
    const update = await db
      .from("reply_sheet_template")
      .update({ unvalidated: "empty" })
      .eq("project_id", projectId)
      .select();
    expect(update.data ?? []).toEqual([]);
  });

  it("refuses a return whose mapped header changed since the template", async () => {
    const { db, projectId, documentId } = await setUp();
    expect((await saveTemplate(db, projectId, "empty")).error).toBeNull();
    const changed = await importSheet(
      db,
      projectId,
      "visa-indB.xlsx",
      await buildTemplate({ statusHeader: "Avis" }),
    );
    expect(await fillReviewSheet(db, changed, "en")).toEqual({
      ok: false,
      error: "layoutChanged",
      column: "E",
    });
    // Mapped again for the new layout: both returns fill, each with the mapping its headers match.
    const remapped = await db.rpc("save_reply_sheet_template", {
      p_project_id: projectId,
      p_columns: {
        ...TEMPLATE.columns,
        status: { column: "E", header: "Réponse de l'entreprise / Avis" },
      },
      p_unvalidated: "empty",
      p_author_name: "",
    });
    expect(remapped.error).toBeNull();
    expect(await fillReviewSheet(db, changed, "en")).toMatchObject({ ok: true });
    expect(await fillReviewSheet(db, documentId, "en")).toMatchObject({ ok: true, written: 2 });
  });

  it("writes nothing on a row whose reply cell already holds text", async () => {
    const { db, projectId, documentId, original } = await setUp({ priorReply: "Vu en réunion." });
    expect((await saveTemplate(db, projectId, "empty")).error).toBeNull();
    const filled = await fillReviewSheet(db, documentId, "en");
    if (!filled.ok) throw new Error(filled.error);
    expect(filled).toMatchObject({ written: 1, unvalidated: 2 });
    expect(filled.notWritten.sort()).toEqual(["D3", "D4", TEMPLATE.formulaCell].sort());
    expect((await diffWorkbooks(original, filled.bytes)).sort()).toEqual(["Visa!D5", "Visa!E5"]);
  });

  it("keeps the mapping and the sheet within the project", async () => {
    const { db, projectId, documentId } = await setUp();
    expect((await saveTemplate(db, projectId, "empty")).error).toBeNull();
    const other = (await newUser()).db;
    expect((await saveTemplate(other, projectId, "marked")).error?.code).toBe("42501");
    expect((await other.from("reply_sheet_template").select("id")).data).toEqual([]);
    expect(await fillReviewSheet(other, documentId, "en")).toEqual({
      ok: false,
      error: "notReviewSheet",
    });
    // A malformed mapping is refused by the database itself.
    const malformed = await db.rpc("save_reply_sheet_template", {
      p_project_id: projectId,
      p_columns: {
        reply: { column: "D", header: "Réponse" },
        status: { column: "D", header: "x" },
      },
      p_unvalidated: "empty",
      p_author_name: "",
    });
    expect(malformed.error?.code).toBe("23514");
  });
});
