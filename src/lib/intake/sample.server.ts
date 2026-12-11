// The first words of a dropped file, for the classification rules (R8, and R86 for the tender
// file): the first page of a PDF, the text of a .docx, the first rows of a workbook. Never stored
// by this module.
import mammoth from "mammoth";
import { getDocumentProxy } from "unpdf";
import { cellText, withWorkbook } from "../comments/xlsx";
import { ImportError, type ImportErrorCode, startsWith, withOfficeFile } from "../import-error";
import { cleanText } from "../text";
import { TEXT_SAMPLE_CHARS } from "./classify";

/**
 * First rows and columns kept of each sheet, for the DPGF header row and columns, within `bytes` of
 * JSON: the column takes 200000 octets of jsonb text, which adds a space after each separator.
 */
export const SHEET_PREVIEW = { sheets: 10, rows: 20, columns: 12, chars: 100, bytes: 150_000 };

export type SheetRows = { name: string; rows: string[][] };

export type Reading = { error: string | null; text: string; sheets: SheetRows[] | null };

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];
const OLE2 = [0xd0, 0xcf, 0x11, 0xe0];
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const extension = (path: string) => /\.([^./]{1,5})$/.exec(path)?.[1]?.toLowerCase() ?? "";

/** The text the rules and the model read; never stored. */
export async function readSample(path: string, bytes: Uint8Array): Promise<Reading> {
  const failed = (error: ImportErrorCode) => ({ error, text: "", sheets: null });
  try {
    if (startsWith(bytes, PDF)) {
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      const content = await (await pdf.getPage(1)).getTextContent();
      const text = cleanText(
        content.items.map((item) => ("str" in item ? item.str : "")).join(" "),
      ).slice(0, TEXT_SAMPLE_CHARS);
      return {
        error: text.replace(/\s/g, "").length < 20 ? "pdfWithoutText" : null,
        text,
        sheets: null,
      };
    }
    if (startsWith(bytes, OLE2)) return failed("legacyWordFormat");
    if (!startsWith(bytes, ZIP)) return failed("unsupportedFormat");
    const ext = extension(path);
    if (ext === "docx") {
      const { value } = await withOfficeFile(bytes, () =>
        mammoth.extractRawText({ buffer: Buffer.from(bytes) }),
      );
      return { error: null, text: cleanText(value).slice(0, TEXT_SAMPLE_CHARS), sheets: null };
    }
    if (ext === "xlsx") {
      const sheets = await withWorkbook(bytes, (workbook) =>
        workbook.worksheets.slice(0, SHEET_PREVIEW.sheets).map((sheet) => ({
          name: sheet.name,
          rows: Array.from({ length: Math.min(sheet.rowCount, SHEET_PREVIEW.rows) }, (_, r) =>
            Array.from({ length: SHEET_PREVIEW.columns }, (_, c) =>
              (cellText(sheet.getCell(r + 1, c + 1)) ?? "").slice(0, SHEET_PREVIEW.chars),
            ),
          ),
        })),
      );
      const text = sheets
        .flatMap((s) => [s.name, ...s.rows.map((row) => row.filter(Boolean).join(" "))])
        .join("\n")
        .slice(0, TEXT_SAMPLE_CHARS);
      // Escaped or multi-byte cells can outgrow the column: the last rows go, then the last sheets.
      while (Buffer.byteLength(JSON.stringify(sheets)) > SHEET_PREVIEW.bytes) {
        const last = sheets[sheets.length - 1] as SheetRows;
        if (last.rows.length > 1) last.rows.pop();
        else sheets.pop();
      }
      return { error: null, text, sheets };
    }
    return failed("unsupportedFormat");
  } catch (error) {
    if (error instanceof ImportError) return failed(error.code);
    return failed("unsupportedFormat");
  }
}
