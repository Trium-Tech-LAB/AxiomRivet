import ExcelJS from "exceljs";
import type { SnagMapping } from "@/lib/snags/sheet";

// R104: the mapping and the fabricated sheet of the snag list tests (snags.test.ts and
// snags-cap.test.ts).

export const mapping: SnagMapping = {
  sheetName: "OPR",
  headerRow: 1,
  columns: {
    reference: { column: "A", header: "N°" },
    description: { column: "B", header: "Réserve" },
    workPackage: { column: "C", header: "Lot" },
    due: { column: "D", header: "Échéance" },
    status: { column: "E", header: "Statut" },
    statusDate: { column: "F", header: "Date levée" },
  },
};

export async function workbook(rows: (string | null)[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("OPR");
  ws.getRow(1).values = [
    "N°",
    "Réserve",
    "Lot",
    "Échéance",
    "Statut",
    "Date levée",
    "Commentaire MOE",
  ];
  rows.forEach((r, i) => {
    r.forEach((v, j) => {
      if (v !== null) ws.getCell(i + 2, j + 1).value = v;
    });
  });
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
