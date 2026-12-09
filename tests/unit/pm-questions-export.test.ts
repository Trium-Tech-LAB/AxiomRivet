import ExcelJS from "exceljs";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { translate } from "@/i18n";
import { findBannedWords } from "@/i18n/banned-words";
import { exportPmQuestions, fillPmSheet, sourceText } from "@/lib/pm-questions/export.server";
import type { PmQuestion } from "@/lib/pm-questions/pm-questions.server";

// R94: the export lists the waiting questions with their sources in both locales; the project's
// own sheet is filled in its mapped cells only, every other cell and part untouched. Fabricated.

const question = (number: number, over: Partial<PmQuestion> = {}): PmQuestion => ({
  id: `00000000-0000-4000-8000-00000000000${number}`,
  number,
  source: {
    kind: "passage",
    fragmentId: "f",
    fileName: "cctp-fab.pdf",
    passage: "Débit de 500 m3/h",
  },
  body: `Question ${number} ?`,
  at: "2026-12-01T10:00:00Z",
  workPackageIds: ["a"],
  workPackages: ["A"],
  events: [],
  status: "open",
  dueOn: "2026-12-20",
  overdue: false,
  sentOn: null,
  answer: null,
  changesContract: null,
  hasChangeOrder: false,
  changeOrders: [],
  ...over,
});

const questions = [
  question(1, { status: "sent", sentOn: "2026-12-02" }),
  question(2, {
    source: { kind: "relay", questionId: "q", partyName: "BE Exemple", body: "Texte du BE" },
  }),
  question(3, { status: "answered" }),
  question(4, { status: "closed" }),
];

async function readRows(bytes: Uint8Array) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0] as ExcelJS.Worksheet;
  const rows: (string | null)[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row, n) => {
    const cells: (string | null)[] = [];
    for (let c = 1; c <= 8; c++) {
      const v = row.getCell(c).value;
      cells.push(v === null || v === undefined ? null : JSON.stringify(v));
    }
    rows[n] = cells;
  });
  return rows;
}

describe("R94 export of the waiting questions", () => {
  for (const locale of ["en", "fr"] as const)
    it(`lists the waiting questions with their sources (${locale})`, async () => {
      const file = await exportPmQuestions(questions, locale);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(file.bytes as unknown as ArrayBuffer);
      const sheet = workbook.worksheets[0] as ExcelJS.Worksheet;
      const values = sheet.getSheetValues().slice(1) as unknown[][];
      const header = values[0]?.slice(1);
      expect(header?.[0]).toBe(translate(locale, "pmQuestions.export.columns.reference"));
      const body = values.slice(1).map((r) => r.slice(1));
      // Open and sent only: answered and closed questions are not chased.
      expect(body.map((r) => r[0])).toEqual(["Q-1", "Q-2"]);
      expect(body[0]?.[2]).toContain("Débit de 500 m3/h");
      // A relayed question names neither the office nor its text.
      expect(String(body[1]?.[2])).not.toContain("BE Exemple");
      expect(String(body[1]?.[2])).not.toContain("Texte du BE");
      const text = values
        .flat()
        .filter((v) => typeof v === "string")
        .join("\n");
      expect(findBannedWords(text)).toEqual([]);
    });

  it("describes each kind of source", () => {
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate("en", key, vars);
    expect(
      sourceText(
        question(5, {
          source: {
            kind: "remark",
            commentId: "c",
            fileName: "visa.xlsx",
            ordinal: 3,
            text: "Revoir",
          },
        }),
        t,
      ),
    ).toBe('Remark 3 of visa.xlsx: "Revoir"');
    expect(
      sourceText(
        question(6, { source: { kind: "entry", entryId: "e", code: "N-1", title: "Note" } }),
        t,
      ),
    ).toBe("N-1 Note");
  });
});

describe("R94 the project's own question sheet", () => {
  async function template() {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Questions");
    sheet.addRow(["Fiche de questions (fabriquée)"]);
    sheet.mergeCells("A1:E1");
    sheet.addRow(["Réf.", "Question", "Origine", "Échéance", "Réponse MOE"]);
    // A question written earlier, answered by the project manager in its own column.
    sheet.addRow(["Q-1", "Question 1 ?", null, null, "Réponse déjà là"]);
    sheet.getCell("F3").value = { formula: "1+1", result: 2 };
    return new Uint8Array(await workbook.xlsx.writeBuffer());
  }
  const columns = {
    reference: { column: "A", header: "Réf." },
    body: { column: "B", header: "Question" },
    source: { column: "C", header: "Origine" },
    due: { column: "D", header: "Échéance" },
  };

  it("fills only the mapped cells: a known row's empty cells, then new rows", async () => {
    const before = await template();
    const filled = await fillPmSheet(before, columns, questions, "fr");
    if (!filled.ok) throw new Error(filled.error);
    expect(filled.updated).toBe(1);
    expect(filled.added).toBe(1);
    const a = await readRows(before);
    const b = await readRows(filled.bytes);
    const written = new Set(["3:2", "3:3", "4:0", "4:1", "4:2", "4:3"]);
    for (let r = 1; r < Math.max(a.length, b.length); r++)
      for (let c = 0; c < 8; c++) {
        if (written.has(`${r}:${c}`)) continue;
        expect(b[r]?.[c] ?? null, `cell ${r}:${c}`).toBe(a[r]?.[c] ?? null);
      }
    // The question found again keeps its text; its empty source and due cells are filled.
    expect(b[3]?.[1]).toBe(JSON.stringify("Question 1 ?"));
    expect(b[3]?.[2]).toContain("Débit de 500 m3/h");
    expect(b[4]?.[0]).toBe(JSON.stringify("Q-2"));
    expect(b[4]?.[4]).toBeNull();
    // Every other part of the file keeps its bytes.
    const partsBefore = unzipSync(before);
    const partsAfter = unzipSync(filled.bytes);
    for (const [name, content] of Object.entries(partsBefore))
      if (!name.startsWith("xl/worksheets/"))
        expect(Buffer.from(partsAfter[name] ?? []).equals(Buffer.from(content)), name).toBe(true);
  });

  it("refuses a sheet whose headers changed", async () => {
    const filled = await fillPmSheet(
      await template(),
      { ...columns, body: { column: "B", header: "Objet" } },
      questions,
      "en",
    );
    expect(filled).toEqual({ ok: false, error: "layoutChanged" });
  });
});
