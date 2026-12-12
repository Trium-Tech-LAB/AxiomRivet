// Fabricated pieces of R8's bulk intake, shared by its tests and those of upload batches (R125).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Document, Packer, Paragraph } from "docx";
import ExcelJS from "exceljs";
import { strToU8, zipSync } from "fflate";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { CCAP_DOCX, DPGF_XLSX } from "../fixtures/baseline";
import { CCTP_NUMBERED } from "../fixtures/expected";
import type { Db } from "./helpers";

export const fixture = (name: string) =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  );

export async function pdf(lines: string[]): Promise<Uint8Array> {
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

export async function docx(lines: string[]): Promise<Uint8Array> {
  const doc = new Document({ sections: [{ children: lines.map((l) => new Paragraph(l)) }] });
  return new Uint8Array(await Packer.toBuffer(doc));
}

/** A unit price schedule whose header sits on row 3, under a title row. */
export const BPU = {
  header: 3,
  rows: [
    ["1", "Réseau de soufflage acier galvanisé", "ml", 40],
    ["2", "Registre de réglage Ø160", "u", 6],
  ] as [string, string, string, number][],
};

export async function bpu(): Promise<Uint8Array> {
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
export async function dropZip() {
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

export async function newProject(db: Db) {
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

export async function stagedRows(db: Db, projectId: string) {
  const rows = await db
    .from("intake_file")
    .select("*")
    .eq("project_id", projectId)
    .order("ordinal");
  if (rows.error) throw rows.error;
  return rows.data;
}

export const name = (path: string) => path.replace(/^.*\//, "");
