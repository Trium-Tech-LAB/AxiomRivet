import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { ImportError } from "@/lib/import-error";
import { parseTenderRows, previewCell } from "@/lib/tender/rows";
import { buildTenderFile, PLANTED_AMOUNTS, PRICING_STUDY, TAKEOFF } from "../fixtures/tender";

// R86: a workbook of the tender file read row by row. The price column tells what each cell
// holds, never its value.

const MAPPING = { designation: "B", article: "A", unit: "C", quantity: "D", price: "E" };

/** A one-sheet workbook under the usual header, its rows written by the test. */
async function book(fill: (sheet: ExcelJS.Worksheet) => void) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Etude");
  sheet.addRow(["Art", "Designation", "U", "Qte", "PU", "Total"]);
  fill(sheet);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

describe("rows of a tender workbook", () => {
  it("tells what each price cell holds and returns no value of that column", async () => {
    const { files } = await buildTenderFile();
    const reading = await parseTenderRows(
      files[PRICING_STUDY.path] as Uint8Array,
      PRICING_STUDY.sheet,
      PRICING_STUDY.mapping,
    );
    expect(reading.sourceEntries).toBe(PRICING_STUDY.sourceEntries);
    expect(reading.skipped).toHaveLength(PRICING_STUDY.skipped);
    expect(
      reading.fragments.map((f) => ({
        row: f.rowNumber,
        article: f.article,
        state: f.priceState,
        ...(f.priceMention ? { mention: f.priceMention } : {}),
      })),
    ).toEqual(PRICING_STUDY.rows);
    const written = JSON.stringify(reading);
    for (const amount of PLANTED_AMOUNTS) expect(written).not.toMatch(amount);
    expect(reading.fragments[1]).toMatchObject({
      text: "Centrale de traitement d'air double flux 4 000 m³/h — 1 u",
      unit: "u",
      quantity: "1",
      sheet: PRICING_STUDY.sheet,
      cell: "B3",
    });
  });

  it("without a price column, records no price state", async () => {
    const { files } = await buildTenderFile();
    const reading = await parseTenderRows(
      files[TAKEOFF.path] as Uint8Array,
      TAKEOFF.sheet,
      TAKEOFF.mapping,
    );
    expect(reading.fragments).toHaveLength(TAKEOFF.rows);
    expect(reading.fragments.every((f) => f.priceState === null && f.priceMention === null)).toBe(
      true,
    );
    expect(reading.fragments[0]).toMatchObject({ quantity: "92", unit: "ml", article: null });
  });

  it("refuses a sheet the workbook does not have", async () => {
    const { files } = await buildTenderFile();
    await expect(
      parseTenderRows(files[TAKEOFF.path] as Uint8Array, "Absente", TAKEOFF.mapping),
    ).rejects.toThrowError(ImportError);
  });

  it("masks every digit of the mapping preview and drops a cell without a letter", () => {
    expect(previewCell("Prix unitaire")).toBe("Prix unitaire");
    expect(previewCell("98765.43")).toBe("");
    expect(previewCell("87 654,32 €")).toBe("");
    expect(previewCell("1 250 EUR")).toBe("• ••• EUR");
    expect(previewCell("Débit m3/h")).toBe("Débit m•/h");
    expect(previewCell("")).toBe("");
  });

  it("masks the numerals of every script, superscript, circled and Roman ones included", () => {
    expect(previewCell("¹²³⁴⁵ € HT")).toBe("••••• € HT");
    expect(previewCell("prix ① ②")).toBe("prix • •");
    expect(previewCell("Ⅻ lots")).toBe("• lots");
    expect(previewCell("١٢٣ ريال")).toBe("••• ريال");
    expect(previewCell("½ jour")).toBe("• jour");
  });

  // An amount written across two columns: a lump sum whose cell spans the quantity and the price
  // column. The cell merged into the other shows that other's value to a reader of the sheet.
  it("reads no amount through a merged cell, whichever column holds the value", async () => {
    const bytes = await book((sheet) => {
      sheet.addRow(["1.1", "Centrale de traitement d'air", "ens", 98765.43, null, null]);
      sheet.mergeCells("D2:E2");
      sheet.addRow(["1.2", "Gaines", "ml", 12, 34.5, null]);
    });
    // The value sits in the quantity column the person mapped: that is the cell's own value,
    // and the price cell merged into it is not a price of this row.
    const master = await parseTenderRows(bytes, "Etude", MAPPING);
    expect(master.fragments[0]).toMatchObject({ quantity: "98765.43", priceState: "empty" });
    // The value sits in the price column: the quantity merged into it reads nothing.
    const slave = await parseTenderRows(bytes, "Etude", { ...MAPPING, quantity: "E", price: "D" });
    expect(slave.fragments[0]).toMatchObject({
      quantity: null,
      priceState: "filled",
      text: "Centrale de traitement d'air — ens",
    });
    expect(JSON.stringify(slave)).not.toMatch(/98\s?765/);
    // The same for a unit or an article column merged into the price column.
    for (const column of ["unit", "article"] as const) {
      const reading = await parseTenderRows(bytes, "Etude", {
        designation: "B",
        price: "D",
        [column]: "E",
      });
      expect(JSON.stringify(reading)).not.toMatch(/98\s?765/);
    }
  });

  it("shares down a column the price of the cell merged above", async () => {
    const bytes = await book((sheet) => {
      sheet.addRow(["1.1", "Gaines", "ml", 12, 34.5, null]);
      sheet.addRow(["1.2", "Coudes", "u", 4, null, null]);
      sheet.mergeCells("E2:E3");
    });
    const reading = await parseTenderRows(bytes, "Etude", MAPPING);
    expect(reading.fragments.map((f) => f.priceState)).toEqual(["filled", "filled"]);
  });

  it("takes any numeral for an amount, and reads the text of a link", async () => {
    const link = (text: unknown) => ({ text, hyperlink: "https://example.test/" }) as never;
    const formula = (result: unknown) => ({ formula: "D2*2", result }) as never;
    const cells: [unknown, string, string?][] = [
      ["¹²³⁴⁵ €", "filled"],
      ["Ⅻ ⅯⅯ", "filled"],
      ["①②③④ €", "filled"],
      ["１２３４５", "filled"],
      [link({ richText: [{ text: "12 " }, { text: "500" }] }), "filled"],
      [link("12 500"), "filled"],
      [link({ richText: [{ text: "sur " }, { text: "devis" }] }), "mention", "sur devis"],
      [{ richText: [{ text: "PM" }] }, "mention", "PM"],
      [formula("12 000 €"), "filled"],
      [formula("inclus"), "mention", "inclus"],
      [formula(undefined), "unread"],
      [true, "unread"],
    ];
    const bytes = await book((sheet) => {
      for (const [index, [value]] of cells.entries())
        sheet.addRow([`${index + 1}`, `Ligne ${index + 1}`, "u", 1, value, null]);
    });
    const reading = await parseTenderRows(bytes, "Etude", MAPPING);
    expect(reading.fragments.map((f) => [f.priceState, f.priceMention])).toEqual(
      cells.map(([, state, mention]) => [state, mention ?? null]),
    );
    // No mention holds a numeral: the database refuses one, the reader never proposes one.
    for (const f of reading.fragments) expect(f.priceMention ?? "").not.toMatch(/\p{N}/u);
  });
});
