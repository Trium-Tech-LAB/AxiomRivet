// R96 fixtures: one fabricated calculation note at two indices, built in memory (no file is
// committed). Index A states nine values; index B keeps six, changes two, drops one and adds one. Fictional figures only.
import ExcelJS from "exceljs";

type Row = [label: string, value: number, unit?: string];

export const CARRY_A: Row[] = [
  ["Débit d'air neuf par personne", 25, "m³/h/pers"],
  ["Vitesse maximale en gaine", 4, "m/s"],
  ["Nombre de personnes", 48],
  ["Perte de charge du réseau", 180, "Pa"],
  ["Température de soufflage", 19, "°C"],
  ["Vitesse en gaine G1", 2.5, "m/s"],
  ["Débit gaine G2", 1500, "m3/h"],
  ["Section gaine G2", 0.2, "m2"],
  ["Vitesse en gaine G3", 2.8, "m/s"],
];

/** Index B: rows 2 and 7 change, row 5 is replaced by a new line, the others are kept. */
export const CARRY_B: Row[] = [
  ["Débit d'air neuf par personne", 25, "m³/h/pers"],
  ["Vitesse maximale en gaine", 5, "m/s"],
  ["Nombre de personnes", 48],
  ["Perte de charge du réseau", 180, "Pa"],
  ["Puissance de la batterie", 12, "kW"],
  ["Vitesse en gaine G1", 2.5, "m/s"],
  ["Débit gaine G2", 1800, "m3/h"],
  ["Section gaine G2", 0.2, "m2"],
  ["Vitesse en gaine G3", 2.8, "m/s"],
];

/** The note as a workbook: a title row, then one row per value (label, value, unit). */
export async function carryNote(index: string, rows: Row[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "AxiomRivet fixtures";
  wb.created = new Date("2026-01-01T00:00:00Z");
  wb.modified = wb.created;
  const sheet = wb.addWorksheet("Hypothèses");
  sheet.getCell("A1").value = `Note de calcul CVC fictive - indice ${index}`;
  rows.forEach(([label, value, unit], i) => {
    sheet.getCell(`A${i + 3}`).value = label;
    sheet.getCell(`B${i + 3}`).value = value;
    if (unit) sheet.getCell(`C${i + 3}`).value = unit;
  });
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
