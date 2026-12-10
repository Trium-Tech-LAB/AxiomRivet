import ExcelJS from "exceljs";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { translate } from "@/i18n";
import { findBannedWords } from "@/i18n/banned-words";
import { fillCells } from "@/lib/reply-sheet/patch";
import { readSnagSheet } from "@/lib/snags/read";
import type { SnagMapping } from "@/lib/snags/sheet";
import { countSnags, filterSnags, SNAG_NEXT, SNAG_STATES, type SnagState } from "@/lib/snags/state";

// R104: the project manager's snag sheet read with no model, every source row counted; the
// states and the figures the list and the steering view share. Fabricated sheets.

const mapping: SnagMapping = {
  sheetName: "Réserves",
  headerRow: 2,
  columns: {
    reference: { column: "A", header: "N°" },
    description: { column: "B", header: "Désignation" },
    location: { column: "C", header: "Local" },
    workPackage: { column: "D", header: "Lot" },
    due: { column: "E", header: "Échéance" },
    status: { column: "F", header: "Statut" },
  },
};

async function sheet(rows: (string | number | Date | null | { error: string })[][]) {
  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet("Réserves");
  ws.getCell("A1").value = "Liste de réserves FAB-OPR";
  ws.getRow(2).values = ["N°", "Désignation", "Local", "Lot", "Échéance", "Statut"];
  rows.forEach((r, i) => {
    r.forEach((v, j) => {
      if (v !== null) ws.getCell(i + 3, j + 1).value = v as ExcelJS.CellValue;
    });
  });
  return { workbook, ws };
}
const bytes = async (workbook: ExcelJS.Workbook) =>
  new Uint8Array(await workbook.xlsx.writeBuffer());

describe("reading a snag sheet", () => {
  it("counts every row below the header that holds something, read or not, with its reason", async () => {
    const { workbook, ws } = await sheet([
      ["R-1", "Grille de soufflage non fixée", "B12", "cvc", "31/01/2027", "Ouvert"],
      ["R-2", "Calorifuge déchiré", null, "ZZ", "dans 15 jours"],
      [null, "Sans référence"],
      ["R-3", null, "B14"],
      ["R-4", "Doublon A"],
      ["R-4", "Doublon B"],
      [null, null, null, null, null, "Ouvert"],
      [],
      ["R-5", { error: "#REF!" }],
      ["R-6", "x".repeat(4001)],
      ["R-7", "Fusion"],
    ]);
    ws.mergeCells("B13:C13");
    const read = await readSnagSheet(await bytes(workbook), mapping);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    // Rows 3 to 13 hold something but row 10, which is empty; row 9 holds only a status.
    expect(read.sourceRows).toBe(10);
    expect(read.lines.length + read.unread.length).toBe(read.sourceRows);
    expect(read.lines.map((l) => l.reference)).toEqual(["R-1", "R-2"]);
    expect(read.lines[0]).toMatchObject({
      row: 3,
      location: "B12",
      workPackage: "cvc",
      due: "31/01/2027",
      dueOn: "2027-01-31",
    });
    expect(read.lines[1]).toMatchObject({ due: "dans 15 jours", dueOn: null, location: null });
    expect(read.unread).toEqual([
      { row: 5, reason: "missingReference" },
      { row: 6, reason: "missingDescription" },
      { row: 7, reason: "duplicateReference" },
      { row: 8, reason: "duplicateReference" },
      { row: 9, reason: "missingReference" },
      { row: 11, reason: "unreadableCell" },
      { row: 12, reason: "tooLong" },
      { row: 13, reason: "mergedCell" },
    ]);
  });

  it("refuses a sheet whose mapped header differs, or a sheet that is not there", async () => {
    const { workbook, ws } = await sheet([["R-1", "Texte"]]);
    ws.getCell("B2").value = "Description";
    expect(await readSnagSheet(await bytes(workbook), mapping)).toEqual({
      ok: false,
      error: "layoutChanged",
    });
    expect(await readSnagSheet(await bytes(workbook), { ...mapping, sheetName: "Autre" })).toEqual({
      ok: false,
      error: "unknownSheet",
    });
    expect(await readSnagSheet(new Uint8Array([1, 2, 3]), mapping)).toEqual({
      ok: false,
      error: "unreadable",
    });
  });
});

describe("writing a state back", () => {
  it("replaces a plain value with `replace`, never a formula, and leaves every other cell", async () => {
    const { workbook, ws } = await sheet([
      ["R-1", "Texte", null, null, null, "Ouvert"],
      ["R-2", "Texte"],
    ]);
    ws.getCell("F4").value = { formula: 'IF(A4="","","Ouvert")' } as ExcelJS.CellValue;
    const original = await bytes(workbook);
    const writes = [
      { cell: "F3", text: "Levée" },
      { cell: "F4", text: "Levée" },
    ];
    expect(fillCells(original, "Réserves", writes).blocked).toEqual(["F3", "F4"]);
    const replaced = fillCells(original, "Réserves", writes, { replace: true });
    expect(replaced.blocked).toEqual(["F4"]);
    const before = unzipSync(original);
    const after = unzipSync(replaced.bytes);
    for (const [name, content] of Object.entries(before))
      if (name !== "xl/worksheets/sheet1.xml") expect(after[name]).toEqual(content);
    const read = new ExcelJS.Workbook();
    await read.xlsx.load(replaced.bytes as unknown as ArrayBuffer);
    const out = read.getWorksheet("Réserves");
    expect(out?.getCell("F3").value).toBe("Levée");
    expect(out?.getCell("B3").value).toBe("Texte");
    expect(strFromU8(after["xl/worksheets/sheet1.xml"] as Uint8Array)).toContain("<f>");
  });
});

describe("snag states and figures", () => {
  const row = (state: SnagState, dueOn: string | null, inLatestList = true) => ({
    state,
    dueOn,
    inLatestList,
  });
  const rows = [
    row("open", "2026-12-01"),
    row("open", "2026-12-20"),
    row("reopened", null),
    row("refused", "2026-12-05"),
    row("cleared", "2026-12-01"),
    row("accepted", "2026-12-01"),
    row("open", "2026-12-01", false),
  ];

  it("counts each filter as the length of its list, absent snags apart", () => {
    const counts = countSnags(rows, "2026-12-09");
    expect(counts).toEqual({
      toClear: 4,
      awaitingAnswer: 1,
      overdue: 2,
      accepted: 1,
      absent: 1,
      all: 7,
    });
    for (const [filter, count] of Object.entries(counts))
      expect(filterSnags(rows, filter as keyof typeof counts, "2026-12-09")).toHaveLength(count);
  });

  it("follows the transitions the database enforces", () => {
    expect(SNAG_NEXT.open).toEqual(["cleared"]);
    expect(SNAG_NEXT.cleared).toEqual(["accepted", "refused", "reopened"]);
    expect(SNAG_NEXT.accepted).toEqual(["reopened"]);
  });

  it("labels every state in both locales without a verdict word", () => {
    for (const locale of ["en", "fr"] as const)
      for (const state of SNAG_STATES) {
        const label = translate(locale, `snags.states.${state}`);
        expect(label).not.toMatch(/^snags\./);
        expect(findBannedWords(label)).toEqual([]);
      }
  });
});
