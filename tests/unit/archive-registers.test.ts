import { describe, expect, it } from "vitest";
import { locales } from "@/i18n";
import { findBannedWords } from "@/i18n/banned-words";
import { registerColumnLabel, registerColumns, registerSheetName } from "@/lib/archive/registers";
import { REGISTERS } from "@/lib/archive/rules";

describe("the registers' workbooks", () => {
  for (const locale of locales) {
    it(`names every sheet and header from the ${locale} catalog`, () => {
      for (const [register, tables] of Object.entries(REGISTERS)) {
        const sheets = tables.map((table) => registerSheetName(locale, table));
        // Excel refuses a duplicate or a longer name, and these characters.
        expect(new Set(sheets).size, register).toBe(sheets.length);
        for (const [i, sheet] of sheets.entries()) {
          expect(sheet, tables[i]).not.toBe(tables[i]);
          expect(sheet.trim().length, tables[i]).toBeGreaterThan(0);
          expect(sheet.length, tables[i]).toBeLessThanOrEqual(31);
          expect(sheet).not.toMatch(/[[\]:*?/\\]/);
        }
        for (const table of tables) {
          const columns = registerColumns(table);
          expect(columns.length, table).toBeGreaterThan(0);
          const labels = columns.map((c) => registerColumnLabel(locale, c));
          for (const [i, label] of labels.entries()) {
            expect(label, `${table}.${columns[i]}`).not.toBe(columns[i]);
            expect(label.trim().length, `${table}.${columns[i]}`).toBeGreaterThan(0);
          }
          expect(new Set(labels).size, table).toBe(labels.length);
          expect(findBannedWords([...sheets, ...labels].join("\n"))).toEqual([]);
        }
      }
    });
  }
});
