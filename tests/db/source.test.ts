import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readSource } from "@/lib/source/read.server";
import { importSpecificationFile, type PieceOptions } from "@/lib/specification/import.server";
import { CCAP_DOCX } from "../fixtures/baseline";
import { ok } from "./checks-setup";
import { type Db, newUser } from "./helpers";

// R8a: the viewer opens a PDF citation at its page, an .xlsx citation at its sheet and cell from
// cached values, a .docx citation as text; and it gives nothing to an account without access.

const VALUE = "4,6 m/s";

async function fabricatedNote() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf
    .addPage([595, 842])
    .drawText("1 Objet de la note de calcul fabriquee", { x: 60, y: 760, size: 11, font });
  const second = pdf.addPage([595, 842]);
  second.drawText("2 Diffusion", { x: 60, y: 760, size: 11, font });
  second.drawText(`Vitesse maximale de soufflage : ${VALUE}`, { x: 60, y: 740, size: 11, font });
  return pdf.save();
}

/** A priced sheet whose formula's cached result differs from what the formula would compute. */
async function fabricatedWorkbook() {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Garde").getCell("A1").value = "DPGF fabrique";
  const sheet = wb.addWorksheet("Prix");
  sheet.addRow(["N°", "Désignation", "Unité", "Quantité"]);
  sheet.addRow(["1", "Gaine circulaire Ø160", "ml", 12]);
  sheet.addRow(["2", "Clapet coupe-feu Ø160", "u", { formula: "1+1", result: 7 }]);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

const file = (name: string, bytes: Uint8Array) => ({
  name,
  type: "application/octet-stream",
  bytes,
});

async function importPiece(
  db: Db,
  projectId: string,
  name: string,
  bytes: Uint8Array,
  options: PieceOptions = {},
) {
  const result = await importSpecificationFile(db, projectId, file(name, bytes), options);
  if (!result.ok) throw new Error(`import of ${name} failed: ${result.error}`);
  return result.documentId;
}

async function setUp() {
  const owner = await newUser();
  const project = ok(await owner.db.from("project").insert({ name: "Viewer" }).select().single());
  const pdf = await importPiece(owner.db, project.id, "note-fabriquee.pdf", await fabricatedNote());
  const xlsx = await importPiece(
    owner.db,
    project.id,
    "dpgf-fabrique.xlsx",
    await fabricatedWorkbook(),
    {
      kind: "dpgf",
      dpgf: { sheet: "Prix", mapping: { designation: "B", unit: "C", quantity: "D" } },
    },
  );
  const docx = await importPiece(
    owner.db,
    project.id,
    CCAP_DOCX.file,
    new Uint8Array(
      readFileSync(fileURLToPath(new URL(`../fixtures/files/${CCAP_DOCX.file}`, import.meta.url))),
    ),
    { kind: "ccap" },
  );
  const fragments = ok(
    await owner.db
      .from("fragment")
      .select("id, document_id, page, sheet, row_number, cell, text")
      .eq("project_id", project.id),
  );
  const of = (documentId: string, test: (f: (typeof fragments)[number]) => boolean) => {
    const found = fragments.find((f) => f.document_id === documentId && test(f));
    if (!found) throw new Error("fragment not found");
    return found;
  };
  return {
    owner,
    projectId: project.id,
    pdf,
    xlsx,
    note: of(pdf, (f) => f.text.includes(VALUE)),
    clapet: of(xlsx, (f) => f.text.includes("Clapet")),
    clause: of(docx, () => true),
  };
}

describe("source viewer", () => {
  it("opens a short cited value at its PDF page, through a signed URL", async () => {
    const { owner, note } = await setUp();
    const view = await readSource(owner.db, { fragmentId: note.id, passage: VALUE });
    expect(view).toMatchObject({
      kind: "pdf",
      page: 2,
      passage: VALUE,
      fileName: "note-fabriquee.pdf",
    });
    if (view?.kind !== "pdf") throw new Error("not a PDF view");
    expect(view.fragmentText).toContain(VALUE);
    const served = await fetch(view.url);
    expect(served.status).toBe(200);
    expect(new TextDecoder().decode((await served.arrayBuffer()).slice(0, 5))).toBe("%PDF-");
  });

  it("opens an .xlsx citation at its sheet and cell, from cached values only", async () => {
    const { owner, clapet, xlsx } = await setUp();
    expect(clapet).toMatchObject({ sheet: "Prix", row_number: 3, cell: "B3" });
    const view = await readSource(owner.db, { fragmentId: clapet.id, passage: "Clapet" });
    if (view?.kind !== "sheet") throw new Error("not a sheet view");
    expect(view).toMatchObject({ sheet: "Prix", row: 3, column: 2 });
    const row = view.rows[3 - view.firstRow] ?? [];
    expect(row[1]).toBe("Clapet coupe-feu Ø160");
    // The stored result of =1+1, never a computed 2.
    expect(row[3]).toBe("7");

    // The whole piece opens at the sheet its rows come from, not at the cover sheet.
    const piece = await readSource(owner.db, { documentId: xlsx });
    expect(piece).toMatchObject({ kind: "sheet", sheet: "Prix", row: null, column: null });
  });

  it("shows a .docx citation as its fragment's text", async () => {
    const { owner, clause } = await setUp();
    const passage = clause.text.slice(0, 10);
    expect(await readSource(owner.db, { fragmentId: clause.id, passage })).toEqual({
      fileName: CCAP_DOCX.file,
      kind: "text",
      text: clause.text,
      passage,
    });
  });

  it("gives nothing to an account without access, and the file to a member", async () => {
    const { owner, projectId, note, clapet, clause, pdf } = await setUp();
    const outsider = await newUser();
    for (const source of [
      { fragmentId: note.id, passage: VALUE },
      { fragmentId: clapet.id },
      { fragmentId: clause.id },
      { documentId: pdf },
    ])
      expect(await readSource(outsider.db, source)).toBeNull();
    const path =
      ok(await owner.db.from("document").select("storage_path").eq("id", pdf).single())
        .storage_path ?? "";
    expect((await outsider.db.storage.from("documents").download(path)).error).not.toBeNull();
    expect(
      (await outsider.db.storage.from("documents").createSignedUrl(path, 60)).error,
    ).not.toBeNull();

    // A checker of the project, not its owner, reads the file as the rows that cite it.
    const member = await newUser();
    const email = (await member.db.auth.getUser()).data.user?.email ?? "";
    ok(
      await owner.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: email,
        p_role: "checker",
      }),
    );
    expect(await readSource(member.db, { fragmentId: note.id, passage: VALUE })).toMatchObject({
      kind: "pdf",
      page: 2,
    });
    expect(await readSource(member.db, { fragmentId: clapet.id })).toMatchObject({
      kind: "sheet",
      row: 3,
    });
    expect((await member.db.storage.from("documents").download(path)).error).toBeNull();
  });
});
