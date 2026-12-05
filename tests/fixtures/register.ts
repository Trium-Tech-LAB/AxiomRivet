import ExcelJS from "exceljs";

/**
 * Fabricated document list of a fictional job, two work packages (CVC and DES), and the project
 * manager's returns as review sheets with their review code in cell B1. Built in memory.
 */
export const REGISTER_LIST = {
  sheet: "Liste",
  columns: { code: "A", title: "B", workPackage: "C", plannedOn: "D" },
  /** The optional kind column (R34): labels as a list writes them, read when it is mapped. */
  kindColumn: "E",
  rows: [
    ["CVC-PLN-001", "Plan de réseau aéraulique R+1", "CVC", "15/01/2025", "Plan"],
    ["CVC-NDC-002", "Note de calcul des débits", "CVC", "2025-02-01", "Note de calcul"],
    ["CVC-FT-003", "Fiche technique CTA 01", "CVC", "", "fiche  technique"],
    ["DES-PLN-001", "Plan de désenfumage du parc", "DES", "01/03/2025", "PLAN"],
    ["DES-NDC-002", "Note de calcul du désenfumage", "DES", "", "Calculation note"],
    ["", "Ligne sans code", "CVC", "", "Plan"],
    ["DES-PLN-009", "Lot inconnu", "PLB", "", "Plan"],
  ],
  /** The kind each created entry gets when the kind column is mapped. */
  kinds: {
    "CVC-PLN-001": "drawing",
    "CVC-NDC-002": "calculation_note",
    "CVC-FT-003": "datasheet",
    "DES-PLN-001": "drawing",
    "DES-NDC-002": "calculation_note",
  } as Record<string, string>,
  /** Rows 7 and 8 of the sheet are skipped: no code, unknown work package. */
  skipped: [
    { row: 7, reason: "noCode" },
    { row: 8, reason: "unknownWorkPackage" },
  ],
};

export async function buildList(): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(REGISTER_LIST.sheet);
  sheet.addRow(["Code", "Désignation", "Lot", "Date prévue", "Type"]);
  for (const row of REGISTER_LIST.rows) sheet.addRow(row);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

export const RETURN_SHEET = {
  sheet: "Visa",
  codeCell: "E1",
  commentColumn: "C",
  headers: ["N°", "Document", "Observation du MOE", "Code visa"],
};

/** A project manager's return: headers on row 1 with the review code in E1, one remark per row. */
export async function buildReturn(code: string, remarks: string[]): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(RETURN_SHEET.sheet);
  sheet.addRow(RETURN_SHEET.headers);
  sheet.getCell(RETURN_SHEET.codeCell).value = code;
  remarks.forEach((remark, i) => {
    sheet.addRow([i + 1, "CVC-NDC-002", remark]);
  });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
