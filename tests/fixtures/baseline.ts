// Contract baseline fixtures (R8, step 42): a CCAP stating an order of precedence and a DPGF.
// Fabricated and fictional ("Résidence des Tilleuls", lot CVC). Written by generate.ts.
import { Document, Packer, Paragraph } from "docx";
import ExcelJS from "exceljs";

/** A CCAP whose article 2 states the order of precedence between the pieces. */
export const CCAP_DOCX = {
  file: "ccap-precedence.docx",
  sections: [
    {
      number: "1",
      title: "Objet du marché",
      body: ["Le présent marché porte sur le lot CVC de la Résidence des Tilleuls (fictive)."],
    },
    {
      number: "2",
      title: "Pièces constitutives du marché",
      body: [
        "En cas de contradiction, les pièces prévalent dans l'ordre suivant : le présent CCAP, le CCTP, puis le DPGF.",
      ],
    },
    {
      number: "3",
      title: "Délais d'exécution",
      body: ["Le délai d'exécution est de dix mois à compter de l'ordre de service."],
    },
  ],
  precedencePassage: "les pièces prévalent dans l'ordre suivant : le présent CCAP, le CCTP, puis le DPGF",
  precedence: ["ccap", "cctp", "dpgf"],
} as const;

/** A change order (R35) amending article 2.1 of `cctp-quantified.docx`: a lower duct velocity. */
export const CHANGE_ORDER_DOCX = {
  file: "fm-001.docx",
  number: "FM-001",
  sections: [
    {
      number: "1",
      title: "Objet de la fiche modificative",
      body: ["La présente fiche modifie le CCTP du lot ventilation de l'immeuble Les Platanes."],
    },
    {
      number: "2.1",
      title: "Gaines principales",
      body: ["La vitesse de l'air dans les gaines principales ne dépasse pas 2,5 m/s."],
    },
  ],
  passage: "La vitesse de l'air dans les gaines principales ne dépasse pas 2,5 m/s.",
  threshold: "2,5",
} as const;

type DpgfRow = {
  row: number;
  item?: string;
  designation?: string | { error: "#REF!" };
  unit?: string;
  quantity?: number | { formula: string; result: number };
  unitPrice?: number;
  merge?: string;
};

/**
 * A DPGF: a cover sheet first, then the priced sheet. Header in row 1 (A item, B designation,
 * C unit, D quantity, E unit price, F amount); row 10 is blank and not counted.
 */
export const DPGF_XLSX = {
  file: "dpgf-cvc.xlsx",
  coverSheet: "Page de garde",
  sheet: "DPGF CVC",
  header: ["N°", "Désignation", "Unité", "Quantité", "Prix unitaire HT", "Montant HT"],
  mapping: { designation: "B", unit: "C", quantity: "D" },
  rows: [
    { row: 2, item: "3", designation: "VENTILATION" },
    {
      row: 3,
      item: "3.1",
      designation: "Centrale de traitement d'air double flux 4 000 m³/h",
      unit: "u",
      quantity: 1,
      unitPrice: 18500,
    },
    {
      row: 4,
      item: "3.2",
      designation: "Gaine acier galvanisé Ø250",
      unit: "ml",
      quantity: 85,
      unitPrice: 32,
    },
    {
      row: 5,
      item: "3.3",
      designation: "Clapet coupe-feu circulaire Ø200",
      unit: "u",
      quantity: 12,
      unitPrice: 410,
    },
    // The quantity is a formula: its cached result is read, never computed.
    {
      row: 6,
      item: "3.4",
      designation: "Bouche autoréglable 30 m³/h",
      unit: "u",
      quantity: { formula: "4*6", result: 24 },
      unitPrice: 55,
    },
    { row: 7, unitPrice: 99 },
    { row: 8, item: "Sous-total ventilation", merge: "A8:B8" },
    { row: 9, item: "3.5", designation: { error: "#REF!" }, unit: "u", quantity: 2 },
    { row: 11, designation: "Total lot CVC" },
  ] satisfies DpgfRow[],
  /** Rows after the header with any value: 2 to 9 and 11. */
  sourceEntries: 9,
  fragments: [
    { row: 2, cell: "B2", text: "VENTILATION" },
    { row: 3, cell: "B3", text: "Centrale de traitement d'air double flux 4 000 m³/h — 1 u" },
    { row: 4, cell: "B4", text: "Gaine acier galvanisé Ø250 — 85 ml" },
    { row: 5, cell: "B5", text: "Clapet coupe-feu circulaire Ø200 — 12 u" },
    { row: 6, cell: "B6", text: "Bouche autoréglable 30 m³/h — 24 u" },
    { row: 11, cell: "B11", text: "Total lot CVC" },
  ],
  skipped: [
    { cell: "B7", reason: "empty" },
    { cell: "B8", reason: "mergedCell" },
    { cell: "B9", reason: "unreadable" },
  ],
  /** Values of the price columns, which must never reach a fragment. */
  prices: ["18500", "410", "99"],
  /** A remark that the clapet row answers. */
  remark: "Le nombre de clapets coupe-feu circulaires Ø200 prévu au DPGF paraît faible.",
  remarkRow: 5,
} as const;

/** Drawings of the second project (a DPGF and drawings, no CCTP): existing fixtures, not read. */
export const BASELINE_DRAWINGS = ["plan-vectorise.pdf", "CVC-SYN-001_INDB_VISA2.pdf"] as const;

type Deps = { normalizeZip: (data: Uint8Array) => Uint8Array; fixedDate: Date };

export async function genBaseline(
  write: (name: string, data: Uint8Array) => void,
  { normalizeZip, fixedDate }: Deps,
): Promise<void> {
  const children: Paragraph[] = [];
  for (const s of CCAP_DOCX.sections) {
    children.push(new Paragraph(`${s.number} ${s.title}`));
    for (const line of s.body) children.push(new Paragraph(line));
  }
  const doc = new Document({
    creator: "AxiomRivet fixtures",
    lastModifiedBy: "AxiomRivet fixtures",
    title: "CCAP lot CVC (fixture)",
    sections: [{ children }],
  });
  write(CCAP_DOCX.file, normalizeZip(await Packer.toBuffer(doc)));

  const order: Paragraph[] = [];
  for (const s of CHANGE_ORDER_DOCX.sections) {
    order.push(new Paragraph(`${s.number} ${s.title}`));
    for (const line of s.body) order.push(new Paragraph(line));
  }
  const orderDoc = new Document({
    creator: "AxiomRivet fixtures",
    lastModifiedBy: "AxiomRivet fixtures",
    title: "Fiche modificative FM-001 (fixture)",
    sections: [{ children: order }],
  });
  write(CHANGE_ORDER_DOCX.file, normalizeZip(await Packer.toBuffer(orderDoc)));

  const wb = new ExcelJS.Workbook();
  wb.creator = "AxiomRivet fixtures";
  wb.lastModifiedBy = "AxiomRivet fixtures";
  wb.created = fixedDate;
  wb.modified = fixedDate;
  wb.addWorksheet(DPGF_XLSX.coverSheet).getCell("A1").value =
    "DPGF lot CVC - Résidence des Tilleuls (fictive)";
  const sheet = wb.addWorksheet(DPGF_XLSX.sheet);
  sheet.addRow([...DPGF_XLSX.header]);
  for (const r of DPGF_XLSX.rows as readonly DpgfRow[]) {
    const row = sheet.getRow(r.row);
    if (r.item) row.getCell("A").value = r.item;
    if (r.designation) row.getCell("B").value = r.designation;
    if (r.unit) row.getCell("C").value = r.unit;
    if (r.quantity !== undefined) row.getCell("D").value = r.quantity;
    if (r.unitPrice !== undefined) {
      row.getCell("E").value = r.unitPrice;
      const quantity = typeof r.quantity === "object" ? r.quantity.result : (r.quantity ?? 0);
      row.getCell("F").value = { formula: `D${r.row}*E${r.row}`, result: quantity * r.unitPrice };
    }
    if (r.merge) sheet.mergeCells(r.merge);
  }
  write(DPGF_XLSX.file, normalizeZip(new Uint8Array(await wb.xlsx.writeBuffer())));
}
