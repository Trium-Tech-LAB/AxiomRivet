import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Document, Packer, Paragraph } from "docx";
import ExcelJS from "exceljs";
import { strToU8, zipSync } from "fflate";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { PieceKind } from "@/lib/contract/kinds";
import { INTAKE_LIMITS } from "@/lib/intake/archive";
import { planIntake } from "@/lib/intake/classify";
import { confirmIntake } from "@/lib/intake/confirm.server";
import { purgeExpiredIntake, stageIntakeFiles } from "@/lib/intake/stage.server";
import { MeteredModel, type PieceClassification, SimulatedModel } from "@/lib/llm";
import { CCAP_DOCX, DPGF_XLSX } from "../fixtures/baseline";
import { CCTP_NUMBERED } from "../fixtures/expected";
import { declareSizes } from "../fixtures/zip";
import { type Db, newUser, serviceClient } from "./helpers";

// R8 bulk intake (Done when): a fabricated set of pieces dropped as one .zip is staged with a
// proposal per file, duplicates, indices, unreadable and unclassified files are shown and counted,
// nothing is in the baseline before a person confirms, and the confirmation imports through the
// per-piece import. Every file is fabricated: fixtures of tests/fixtures or made here.

const fixture = (name: string) =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  );

async function pdf(lines: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  lines.forEach((line, i) => {
    page.drawText(line, { x: 50, y: 780 - i * 20, size: 11, font });
  });
  doc.setCreationDate(new Date("2026-01-01"));
  doc.setModificationDate(new Date("2026-01-01"));
  return doc.save();
}

async function docx(lines: string[]): Promise<Uint8Array> {
  const doc = new Document({ sections: [{ children: lines.map((l) => new Paragraph(l)) }] });
  return new Uint8Array(await Packer.toBuffer(doc));
}

/** A unit price schedule whose header sits on row 3, under a title row. */
const BPU = {
  header: 3,
  rows: [
    ["1", "Réseau de soufflage acier galvanisé", "ml", 40],
    ["2", "Registre de réglage Ø160", "u", 6],
  ] as [string, string, string, number][],
};

async function bpu(): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("BPU");
  sheet.getCell("A1").value = "Bordereau des prix unitaires - lot 04 (fictif)";
  sheet.getRow(BPU.header).values = ["N°", "Désignation", "Unité", "Quantité", "Prix unitaire"];
  BPU.rows.forEach((r, i) => {
    sheet.getRow(BPU.header + 1 + i).values = [...r, 10];
  });
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

/** About fifteen pieces, as one .zip, with a folder, a duplicate and two indices of a drawing. */
async function dropZip() {
  const ccap = fixture(CCAP_DOCX.file);
  const files: Record<string, Uint8Array> = {
    "DCE/CCTP_lot04_CVC_indB_2026-03.pdf": fixture(CCTP_NUMBERED.file),
    "DCE/CCAP.docx": ccap,
    "DCE/Copie de CCAP.docx": ccap,
    "DCE/DPGF CVC.xlsx": fixture(DPGF_XLSX.file),
    "DCE/BPU lot 04.xlsx": await bpu(),
    "DCE/Plans/PLN-CVC-R+1-ind B.pdf": await pdf(["PLN CVC R+1", "Indice B", "Echelle 1/100"]),
    "DCE/Plans/PLN-CVC-R+1-ind C.pdf": await pdf(["PLN CVC R+1", "Indice C", "Echelle 1/100"]),
    "DCE/Plans/PLN-CVC-R+2-ind A.pdf": await pdf(["PLN CVC R+2", "Indice A", "Echelle 1/100"]),
    "DCE/Plans/R+3.pdf": await pdf(["Projet fictif - niveau R+3", "ECHELLE 1/100 - Indice A"]),
    "DCE/Notice CTA.pdf": await pdf(["Notice de fonctionnement de la CTA (fictive)."]),
    "DCE/Planning travaux.pdf": await pdf(["Planning previsionnel des travaux (fictif)."]),
    "DCE/Annexe 1 - Fiches techniques.pdf": await pdf([
      "Fiches techniques des materiels (fictives).",
    ]),
    "DCE/piece 3.pdf": await pdf([
      "CAHIER DES CLAUSES TECHNIQUES PARTICULIERES",
      "Lot 04 - Indice C",
      "1 Objet",
      "Les travaux comprennent la ventilation des logements fictifs.",
    ]),
    "DCE/divers.docx": await docx(["Remise des clefs au gardien, sans objet pour les travaux."]),
    "DCE/scan.pdf": fixture("scan.pdf"),
    "DCE/ancien.doc": fixture("legacy.doc"),
    "DCE/dessin.dwg": strToU8("AC1027 fabricated drawing bytes"),
    "__MACOSX/DCE/._CCAP.docx": strToU8("x"),
  };
  return zipSync(files);
}

async function newProject(db: Db) {
  const project = await db.from("project").insert({ name: "Intake test" }).select().single();
  if (project.error) throw project.error;
  const wp = async (code: string) => {
    const id = await db.rpc("create_work_package", {
      p_project_id: project.data.id,
      p_code: code,
      p_name: `Lot ${code}`,
      p_trade: "hvac",
    });
    if (id.error) throw id.error;
    return id.data;
  };
  return { projectId: project.data.id, cvc: await wp("CVC"), lot04: await wp("04") };
}

async function stagedRows(db: Db, projectId: string) {
  const rows = await db
    .from("intake_file")
    .select("*")
    .eq("project_id", projectId)
    .order("ordinal");
  if (rows.error) throw rows.error;
  return rows.data;
}

const name = (path: string) => path.replace(/^.*\//, "");

describe("bulk intake", () => {
  it("stages a .zip of pieces, lists every file with its proposal and imports on confirmation", async () => {
    const { db } = await newUser();
    const { projectId, cvc, lot04 } = await newProject(db);
    const staged = await stageIntakeFiles(db, new SimulatedModel(), projectId, [
      { path: "marche.zip", bytes: await dropZip() },
    ]);
    expect(staged).toMatchObject({ ok: true, files: 17 });

    const rows = await stagedRows(db, projectId);
    const byName = new Map(rows.map((r) => [name(r.path), r]));
    expect(rows.map((r) => r.path).every((p) => p.startsWith("marche.zip/DCE/"))).toBe(true);

    // The rules alone classify every file whose name or title block states its kind.
    const kinds = Object.fromEntries(rows.map((r) => [name(r.path), [r.kind, r.origin]]));
    expect(kinds).toEqual({
      "CCTP_lot04_CVC_indB_2026-03.pdf": ["cctp", "rule"],
      "CCAP.docx": ["ccap", "rule"],
      "Copie de CCAP.docx": ["ccap", "rule"],
      "DPGF CVC.xlsx": ["dpgf", "rule"],
      "BPU lot 04.xlsx": ["dpgf", "rule"],
      "PLN-CVC-R+1-ind B.pdf": ["drawing", "rule"],
      "PLN-CVC-R+1-ind C.pdf": ["drawing", "rule"],
      "PLN-CVC-R+2-ind A.pdf": ["drawing", "rule"],
      "R+3.pdf": ["drawing", "rule"],
      "Notice CTA.pdf": ["technical_note", "rule"],
      "Planning travaux.pdf": ["schedule", "rule"],
      "Annexe 1 - Fiches techniques.pdf": ["other", "rule"],
      "piece 3.pdf": ["cctp", "rule"],
      "divers.docx": [null, null],
      "scan.pdf": [null, null],
      "ancien.doc": [null, null],
      "dessin.dwg": [null, null],
    });
    expect(byName.get("CCTP_lot04_CVC_indB_2026-03.pdf")).toMatchObject({
      work_package_ids: [lot04, cvc],
      piece_index: "B",
      dated_on: "2026-03-01",
    });
    expect(byName.get("piece 3.pdf")?.piece_index).toBe("C");
    expect(byName.get("BPU lot 04.xlsx")?.work_package_ids).toEqual([lot04]);

    // A duplicate and two indices of one drawing are shown as such; unreadable and unclassified
    // files are listed and counted.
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
    const idOf = (n: string) => byName.get(n)?.id;
    expect(states.get(idOf("Copie de CCAP.docx") as string)?.duplicateOf).toBe(idOf("CCAP.docx"));
    expect(states.get(idOf("PLN-CVC-R+1-ind B.pdf") as string)?.supersededBy).toBe(
      idOf("PLN-CVC-R+1-ind C.pdf"),
    );
    const problems = rows
      .map((r) => [name(r.path), states.get(r.id)?.problem, r.read_error])
      .filter(([, problem]) => problem);
    expect(problems).toEqual([
      ["divers.docx", "unclassified", null],
      // A scan is received unread once a person gives it a kind (audit J2): no longer a dead end.
      ["scan.pdf", "unclassified", "pdfWithoutText"],
      ["ancien.doc", "unreadable", "legacyWordFormat"],
      ["dessin.dwg", "unreadable", "unsupportedFormat"],
    ]);

    // Nothing is in the baseline before a person confirms.
    const documents = await db.from("document").select("id").eq("project_id", projectId);
    expect(documents.data).toEqual([]);
    const before = await db.rpc("baseline_in_force", { p_project_id: projectId });
    expect(before.data).toEqual([]);

    // Confirm every file that can be (the screen's default), with the BPU header picked on row 3.
    const items = rows
      .filter((r) => r.kind && !states.get(r.id)?.duplicateOf && !states.get(r.id)?.problem)
      .map((r) => ({
        id: r.id,
        kind: r.kind as PieceKind,
        kindLabel: r.kind_label,
        workPackageIds: r.work_package_ids,
        supersededBy: states.get(r.id)?.supersededBy ?? null,
        dpgf:
          name(r.path) === "BPU lot 04.xlsx"
            ? {
                sheet: "BPU",
                headerRow: BPU.header,
                mapping: { designation: "B", unit: "C", quantity: "D" },
              }
            : name(r.path) === "DPGF CVC.xlsx"
              ? { sheet: DPGF_XLSX.sheet, headerRow: 1, mapping: DPGF_XLSX.mapping }
              : null,
      }));
    expect(items).toHaveLength(12);
    const outcomes = await confirmIntake(db, { projectId, items });
    expect(outcomes.filter((o) => !o.ok)).toEqual([]);

    // In force: every confirmed piece but the earlier index, kept out and superseded.
    const inForce = await db.rpc("baseline_in_force", { p_project_id: projectId });
    const pieces = await db
      .from("document")
      .select("id, file_name, piece_kind, piece_kind_label")
      .eq("project_id", projectId);
    const docOf = new Map((pieces.data ?? []).map((d) => [d.file_name, d]));
    expect(pieces.data).toHaveLength(12);
    expect(inForce.data).toHaveLength(11);
    const earlier = docOf.get("PLN-CVC-R+1-ind B.pdf");
    expect((inForce.data ?? []).some((p) => p.document_id === earlier?.id)).toBe(false);
    const entry = await db
      .from("baseline_entry")
      .select("in_baseline, effective_on, superseded_by_document_id")
      .eq("document_id", earlier?.id as string)
      .single();
    expect(entry.data).toEqual({
      in_baseline: false,
      effective_on: null,
      superseded_by_document_id: docOf.get("PLN-CVC-R+1-ind C.pdf")?.id,
    });
    expect(docOf.get("Annexe 1 - Fiches techniques.pdf")).toMatchObject({
      piece_kind: "other",
      piece_kind_label: "Annexe 1 - Fiches techniques",
    });

    // The header row picked on the screen: rows above it are neither fragments nor entries.
    const bpuDoc = await db
      .from("document")
      .select("source_entry_count, fragment(row_number, text)")
      .eq("id", docOf.get("BPU lot 04.xlsx")?.id as string)
      .single();
    expect(bpuDoc.data?.source_entry_count).toBe(BPU.rows.length);
    expect(bpuDoc.data?.fragment.map((f) => f.row_number).sort()).toEqual([4, 5]);

    // Unconfirmed bytes are removed once expired; the confirmed pieces keep theirs.
    await purgeExpiredIntake(serviceClient(), "0 seconds");
    const kept = await db.storage
      .from("documents")
      .download(`${projectId}/${byName.get("CCAP.docx")?.sha256}`);
    expect(kept.error).toBeNull();
    const dropped = await db.storage
      .from("documents")
      .download(`${projectId}/${byName.get("divers.docx")?.sha256}`);
    expect(dropped.error).not.toBeNull();
  });

  it("refuses a .zip with a path escaping its folder or above the limits", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const escaping = zipSync({ "xx/evil.pdf": strToU8("%PDF-1.4") });
    const text = new TextDecoder("latin1").decode(escaping);
    for (let at = text.indexOf("xx/evil"); at >= 0; at = text.indexOf("xx/evil", at + 1))
      escaping.set(strToU8("../evil"), at);
    expect(
      await stageIntakeFiles(db, null, projectId, [{ path: "a.zip", bytes: escaping }]),
    ).toEqual({ ok: false, error: "unsafeArchive" });
    const many = zipSync(
      Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`f${i}.pdf`, strToU8("x")])),
    );
    expect(await stageIntakeFiles(db, null, projectId, [{ path: "b.zip", bytes: many }])).toEqual({
      ok: false,
      error: "archiveTooLarge",
    });
    expect(await stagedRows(db, projectId)).toEqual([]);
  });

  it("refuses a drop whose archives together exceed its budget, before inflating the next one", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    // 220 MB stored as is, then an archive declaring 4 × 50 MB whose data is not deflate: inflating
    // any entry of the second archive would fail as unsupportedFormat.
    const chunk = new Uint8Array(44 * 1024 * 1024);
    const first = zipSync(
      Object.fromEntries(
        Array.from({ length: 5 }, (_, i) => [`p${i}.pdf`, [chunk, { level: 0 }] as const]),
      ),
    );
    const second = declareSizes(
      zipSync(Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`q${i}.pdf`, strToU8("x")]))),
      INTAKE_LIMITS.maxFileBytes,
    );
    const view = new DataView(second.buffer);
    second[30 + view.getUint16(26, true) + view.getUint16(28, true)] = 0xff;
    expect(
      await stageIntakeFiles(db, null, projectId, [
        { path: "a.zip", bytes: first },
        { path: "b.zip", bytes: second },
      ]),
    ).toEqual({ ok: false, error: "dropTooLarge" });
    expect(await stagedRows(db, projectId)).toEqual([]);
  });

  it("imports nothing for an earlier index whose later index is not imported", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const plan = (index: string) => pdf(["PLN CVC R+1", `Indice ${index}`, "Echelle 1/100"]);
    const staged = await stageIntakeFiles(db, null, projectId, [
      { path: "PLN-CVC-R+1-ind A.pdf", bytes: await plan("A") },
      { path: "PLN-CVC-R+1-ind B.pdf", bytes: await plan("B") },
      { path: "PLN-CVC-R+1-ind C.pdf", bytes: await plan("C") },
      { path: "PLN-CVC-R+1-ind D.pdf", bytes: await plan("D") },
    ]);
    expect(staged.ok).toBe(true);
    const [a, b, c, d] = await stagedRows(db, projectId);
    // The later index fails: its bytes are gone.
    await serviceClient()
      .storage.from("documents")
      .remove([`${projectId}/${b?.sha256}`]);
    const item = (id: string, supersededBy: string | null) => ({
      id,
      kind: "drawing" as const,
      supersededBy,
    });
    const outcomes = await confirmIntake(db, {
      projectId,
      items: [
        item(b?.id as string, null),
        item(a?.id as string, b?.id as string),
        item(c?.id as string, c?.id as string),
        item(d?.id as string, crypto.randomUUID()),
      ],
    });
    expect(outcomes).toEqual([
      { id: b?.id, ok: false, error: "expired" },
      { id: a?.id, ok: false, error: "laterIndexMissing" },
      { id: c?.id, ok: false, error: "laterIndexMissing" },
      { id: d?.id, ok: false, error: "laterIndexMissing" },
    ]);
    const documents = await db.from("document").select("id").eq("project_id", projectId);
    expect(documents.data).toEqual([]);
    const entries = await db.from("baseline_entry").select("id").eq("project_id", projectId);
    expect(entries.data).toEqual([]);
  });

  it("imports only the bytes that were staged", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    await stageIntakeFiles(db, null, projectId, [
      { path: "CCAP.docx", bytes: fixture(CCAP_DOCX.file) },
    ]);
    const [row] = await stagedRows(db, projectId);
    const swapped = await serviceClient()
      .storage.from("documents")
      .upload(`${projectId}/${row?.sha256}`, await docx(["Autre contenu (fictif)."]), {
        upsert: true,
      });
    expect(swapped.error).toBeNull();
    expect(
      await confirmIntake(db, { projectId, items: [{ id: row?.id as string, kind: "ccap" }] }),
    ).toEqual([{ id: row?.id, ok: false, error: "expired" }]);
    const documents = await db.from("document").select("id").eq("project_id", projectId);
    expect(documents.data).toEqual([]);
  });

  it("drops an impossible date the model proposes instead of failing the drop", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const model = new (class extends SimulatedModel {
      override async classifyPiece(): Promise<PieceClassification> {
        return { kind: "technical_note", work_package: "", index: "", date: "2026-02-30" };
      }
    })();
    const staged = await stageIntakeFiles(db, model, projectId, [
      { path: "etude.docx", bytes: await docx(["Etude acoustique des locaux (fictive)."]) },
    ]);
    expect(staged.ok).toBe(true);
    const [row] = await stagedRows(db, projectId);
    expect([row?.kind, row?.dated_on]).toEqual(["technical_note", null]);
  });

  it("truncates a long path inside an archive instead of failing the drop", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const long = `${"n".repeat(1100)}.pdf`;
    const staged = await stageIntakeFiles(db, null, projectId, [
      { path: "a.zip", bytes: zipSync({ [long]: strToU8("x") }) },
    ]);
    expect(staged.ok).toBe(true);
    const [row] = await stagedRows(db, projectId);
    expect(row?.path).toBe(`a.zip/${long}`.slice(0, 1000));
  });

  it("bounds the preview of a workbook instead of failing the drop", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    // Every cell is 100 quotes, which JSON doubles: the full preview would be about 500 kB.
    const wb = new ExcelJS.Workbook();
    for (let s = 0; s < 10; s++) {
      const sheet = wb.addWorksheet(`S${s}`);
      for (let r = 1; r <= 20; r++)
        sheet.getRow(r).values = Array.from({ length: 12 }, () => '"'.repeat(100));
    }
    const staged = await stageIntakeFiles(db, null, projectId, [
      { path: "DPGF.xlsx", bytes: new Uint8Array(await wb.xlsx.writeBuffer()) },
    ]);
    expect(staged.ok).toBe(true);
    const [row] = await stagedRows(db, projectId);
    const sheets = row?.sheets as { name: string; rows: string[][] }[];
    expect(sheets[0]?.name).toBe("S0");
    expect(sheets[0]?.rows).toHaveLength(20);
    expect(JSON.stringify(sheets).length).toBeLessThanOrEqual(200_000);
  });

  it("keeps the bytes of a piece the purge removed while it was being imported", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    await stageIntakeFiles(db, null, projectId, [
      { path: "CCAP.docx", bytes: fixture(CCAP_DOCX.file) },
    ]);
    const [row] = await stagedRows(db, projectId);
    const object = `${projectId}/${row?.sha256}`;
    // A purge that listed the object before the document existed removes it right after.
    const racing = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== "rpc") return Reflect.get(target, prop, receiver);
        return async (fn: string, args: unknown) => {
          const result = await target.rpc(fn as never, args as never);
          if (fn === "import_specification")
            await serviceClient().storage.from("documents").remove([object]);
          return result;
        };
      },
    });
    expect(
      await confirmIntake(racing, { projectId, items: [{ id: row?.id as string, kind: "ccap" }] }),
    ).toMatchObject([{ ok: true }]);
    const kept = await db.storage.from("documents").download(object);
    expect(kept.error).toBeNull();
  });

  it("reads staged files for members only, stages for the owner only", async () => {
    const owner = await newUser();
    const stranger = await newUser();
    const { projectId } = await newProject(owner.db);
    await stageIntakeFiles(owner.db, null, projectId, [
      { path: "CCAP.docx", bytes: fixture(CCAP_DOCX.file) },
    ]);
    const seen = await stranger.db.from("intake_file").select("id").eq("project_id", projectId);
    expect(seen.data).toEqual([]);
    expect(
      await stageIntakeFiles(stranger.db, null, projectId, [
        { path: "CCAP.docx", bytes: fixture(CCAP_DOCX.file) },
      ]),
    ).toEqual({ ok: false, error: "forbidden" });
    const [row] = await stagedRows(owner.db, projectId);
    const update = await owner.db
      .from("intake_file")
      .update({ kind: "cctp" })
      .eq("id", row?.id as string);
    expect(update.error).not.toBeNull();
  });

  it("refuses a producer before reading or asking the model, and lets a change manager who does not own the project stage a drop", async () => {
    const owner = await newUser();
    const manager = await newUser();
    const { projectId } = await newProject(owner.db);
    const email = (await manager.db.auth.getUser()).data.user?.email as string;
    const granted = await owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: email,
      p_role: "producer",
    });
    expect(granted.error).toBeNull();
    let calls = 0;
    const model = new MeteredModel(new SimulatedModel(), async () => {
      calls++;
    });
    expect(
      await stageIntakeFiles(manager.db, model, projectId, [
        { path: "divers.docx", bytes: await docx(["Remise des clefs (fictive)."]) },
      ]),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(calls).toBe(0);
    expect(await stagedRows(owner.db, projectId)).toEqual([]);
    // The database agrees: staging needs the right to import a contract piece (may_import).
    const direct = await manager.db.rpc("stage_intake", {
      p_project_id: projectId,
      p_batch_id: crypto.randomUUID(),
      p_files: [
        { ordinal: 0, path: "a.pdf", file_name: "a.pdf", sha256: "0".repeat(64), byte_size: 1 },
      ],
    });
    expect(direct.error?.code).toBe("42501");
    expect(await stagedRows(owner.db, projectId)).toEqual([]);
    // Audit of 1.7 (P1-1): the right follows the role, not the account that created the project.
    const lead = await newUser();
    expect(
      (
        await owner.db.rpc("grant_role", {
          p_project_id: projectId,
          p_email: lead.email,
          p_role: "change_manager",
        })
      ).error,
    ).toBeNull();
    const staged = await stageIntakeFiles(lead.db, model, projectId, [
      { path: "divers.docx", bytes: await docx(["Remise des clefs (fictive)."]) },
    ]);
    expect(staged).toMatchObject({ ok: true, files: 1 });
    expect(await stagedRows(owner.db, projectId)).toHaveLength(1);
  });

  it("records a model proposal as a not validated result open to feedback and audit", async () => {
    const { db } = await newUser();
    const { projectId } = await newProject(db);
    const model = new (class extends SimulatedModel {
      override readonly model = "stub";
      override async classifyPiece(): Promise<PieceClassification> {
        return { kind: "technical_note", work_package: "cvc", index: "b", date: "2026-02-10" };
      }
    })();
    const staged = await stageIntakeFiles(db, model, projectId, [
      { path: "etude.docx", bytes: await docx(["Etude acoustique des locaux (fictive)."]) },
      { path: "CCAP.docx", bytes: fixture(CCAP_DOCX.file) },
    ]);
    expect(staged.ok).toBe(true);
    const rows = await stagedRows(db, projectId);
    expect(rows.map((r) => [r.kind, r.origin, r.model, r.prompt_version, r.piece_index])).toEqual([
      ["technical_note", "model", "stub", "classify-2", "B"],
      ["ccap", "rule", null, null, null],
    ]);
    const subject = await db
      .from("current_validation")
      .select("status")
      .eq("key", "piece_classification")
      .eq("version", 1)
      .single();
    expect(subject.data?.status).toBe("not_validated");
    const feedback = await db.rpc("send_feedback", {
      p_subject_kind: "intake_file",
      p_subject_id: rows[0]?.id as string,
      p_category: "wrong",
    });
    expect(feedback.error).toBeNull();
    // A rule's proposal is not a model result: no feedback on it.
    const onRule = await db.rpc("send_feedback", {
      p_subject_kind: "intake_file",
      p_subject_id: rows[1]?.id as string,
      p_category: "wrong",
    });
    expect(onRule.error?.code).toBe("42501");
    const population = await serviceClient().rpc("audit_population", {
      p_project_id: projectId,
      p_period_start: "2000-01-01T00:00:00Z",
      p_period_end: "2100-01-01T00:00:00Z",
    });
    expect(population.data?.map((p) => [p.result_kind, p.subject_key])).toEqual([
      ["intake_file", "piece_classification"],
    ]);
  });
});
