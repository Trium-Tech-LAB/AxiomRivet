// Reading a calculation note (R19, step 60 of docs/PLAN-v3.md): a PDF with native text, a .docx
// or a .xlsx, into fragments as the specification has them, the values the note states with
// where each sits, and every item that could not be read. A drawing or model file (DWG, DXF,
// IFC) is refused: the design office exports the note as PDF. A scanned note is refused as a
// scanned specification is. Pure reading: nothing is stored, no model is called.

import ExcelJS from "exceljs";
import { unzipSync } from "fflate";
import { cellText, withWorkbook } from "../comments/xlsx";
import { ImportError, requireZip, requireZipWithinLimits, startsWith } from "../import-error";
import {
  type DocxParagraph,
  type FragmentDraft,
  joinRuns,
  type PdfLine,
  readDocxParagraphs,
  readPdfLines,
  type SplitMode,
  splitDocxParagraphs,
  splitPdfLines,
  type TextItem,
} from "../specification/split";
import { cleanText } from "../text";
import {
  type CellIn,
  type Extracted,
  extractRow,
  type StatedClass,
  type StatedValue,
  TableState,
  type UnreadableValue,
  type ValueAnchor,
} from "./extract";
import { type NoteLanguage, storedNumber } from "./numbers";

export type NoteFormat = "pdf" | "docx" | "xlsx";

/** What could not be read, each listed with where it is (invariant 5). */
export type UnreadableItem =
  | { reason: "pageWithoutText"; page: number }
  | { reason: "cellError"; sheet: string; cell: string; error: string }
  | { reason: "formulaWithoutResult"; sheet: string; cell: string; formula: string }
  | { reason: "rowsNotRead"; sheet: string; fromRow: number; toRow: number }
  | { reason: "cellsNotRead"; sheet: string; cells: number }
  | UnreadableValue;

export type NoteReading = {
  format: NoteFormat;
  fragments: FragmentDraft[];
  values: StatedValue[];
  classes: StatedClass[];
  unreadable: UnreadableItem[];
  /** What the source holds: pages of a PDF, paragraphs of a .docx, sheets and rows of a .xlsx. */
  counts: { pages?: number; paragraphs?: number; sheets?: number; rows?: number };
};

export type ReadOptions = {
  /** The language the note is written in, for its decimal mark (R16). French by default. */
  language?: NoteLanguage;
  /**
   * The texts of the note's stored fragments, by ordinal, when the stored file is read again. If
   * the current split does not give them back (a note imported up to 1.13.1, whose long sections
   * were not cut), the split of that time is used, so that a value's fragment ordinal names the
   * stored fragment it was read from. Neither matching, the current reading is returned.
   */
  stored?: readonly string[];
};

/** Below this many visible characters, a page of a PDF that has text elsewhere is listed. */
const MIN_PAGE_TEXT = 20;
/** Rows of a workbook read at most, all sheets together, and columns of a row. */
export const XLSX_LIMITS = { rows: 50_000, columns: 200 };
/** Joins the cells of a sheet row in its fragment's text. */
export const CELL_SEPARATOR = " | ";

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];
const ascii = (bytes: Uint8Array, length: number) =>
  String.fromCharCode(...bytes.subarray(0, length));

/**
 * The format of a note from its bytes. A DWG ("AC10.."), a DXF (text or binary) or an IFC model
 * (STEP) is refused as `drawingNotRead`; a legacy .doc or .xls, and any other file, as v0 does.
 */
export function detectNoteFormat(bytes: Uint8Array): NoteFormat {
  if (startsWith(bytes, PDF)) return "pdf";
  const head = ascii(bytes, 64);
  if (
    /^AC10\d\d/.test(head) ||
    head.startsWith("AutoCAD Binary DXF") ||
    /^\s*0\s*\r?\n\s*SECTION\b/.test(head) ||
    head.startsWith("ISO-10303-21")
  )
    throw new ImportError("drawingNotRead");
  requireZip(bytes);
  requireZipWithinLimits(bytes);
  const names: string[] = [];
  try {
    unzipSync(bytes, {
      filter: (file) => {
        names.push(file.name);
        return false;
      },
    });
  } catch {
    throw new ImportError("unsupportedFormat");
  }
  if (names.includes("word/document.xml")) return "docx";
  if (names.includes("xl/workbook.xml")) return "xlsx";
  throw new ImportError("unsupportedFormat");
}

export async function readCalculationNote(
  bytes: Uint8Array,
  options: ReadOptions = {},
): Promise<NoteReading> {
  const language = options.language ?? "fr";
  const format = detectNoteFormat(bytes);
  const read = (mode: SplitMode) =>
    format === "pdf"
      ? readPdf(bytes, language, mode)
      : format === "docx"
        ? readDocx(bytes, language, mode)
        : readXlsx(bytes, language);
  let reading = await read("current");
  const { stored } = options;
  if (stored && format !== "xlsx" && !sameTexts(reading, stored)) {
    const legacy = await read("legacy");
    if (sameTexts(legacy, stored)) reading = legacy;
  }
  if (reading.fragments.length === 0) throw new ImportError("emptyDocument");
  checkCitations(reading);
  return reading;
}

const sameTexts = (reading: NoteReading, stored: readonly string[]) =>
  reading.fragments.length === stored.length &&
  reading.fragments.every((f, i) => f.text === stored[i]);

/** Every value is an exact substring of its fragment, at its offset: else the reader is wrong. */
function checkCitations(reading: NoteReading) {
  for (const item of [...reading.values, ...reading.classes]) {
    const text = reading.fragments[item.fragment]?.text ?? "";
    if (text.slice(item.offset, item.offset + item.passage.length) !== item.passage)
      throw new Error(`citation of "${item.passage}" not found in fragment ${item.fragment}`);
  }
}

const empty = (): Extracted => ({ values: [], classes: [], unreadable: [] });

/** Where each line sits: its fragment and its offset in the fragment's text, in order. */
function placeLines(fragments: FragmentDraft[], lines: string[]) {
  const places: { fragment: number; offset: number }[] = [];
  for (const fragment of fragments) {
    let offset = 0;
    for (const text of fragment.text.split("\n")) {
      if (lines[places.length] !== text) throw new Error("fragment lines out of step");
      places.push({ fragment: fragment.ordinal, offset });
      offset += text.length + 1;
    }
  }
  if (places.length !== lines.length) throw new Error("fragment lines out of step");
  return places;
}

// ---------------------------------------------------------------------------------------------
// PDF

const round = (n: number) => Math.round(n * 100) / 100;
const fontHeight = (run: TextItem) => Math.hypot(run.transform[2] ?? 0, run.transform[3] ?? 0);

/**
 * The cells of a PDF line: runs closer than 0.8 of their font height stay in one cell, a wider
 * gap starts a column. shortcut: a column gap narrower than that (a tight table) merges two
 * cells, whose numbers are then read as one text; upgrade if real notes show it.
 */
function pdfCells(line: PdfLine, place: { fragment: number; offset: number }): CellIn[] {
  const groups: TextItem[][] = [];
  let end = Number.NEGATIVE_INFINITY;
  for (const run of line.runs) {
    // pdf.js fills a gap between two runs with a run of spaces as wide as the gap: not a cell.
    if (run.str.trim() === "") continue;
    const x = run.transform[4] ?? 0;
    const last = groups.at(-1);
    if (last && x - end <= Math.max(1, 0.8 * fontHeight(run))) last.push(run);
    else groups.push([run]);
    end = Math.max(end, x + run.width);
  }
  const cells: CellIn[] = [];
  let cursor = 0;
  for (const group of groups) {
    const text = cleanText(joinRuns(group)).trim();
    if (!text) continue;
    const at = line.text.indexOf(text, cursor);
    if (at < 0) return [pdfCell(line, line.runs, line.text, place, 0)];
    cells.push(pdfCell(line, group, text, place, at));
    cursor = at + text.length;
  }
  return cells;
}

function pdfCell(
  line: PdfLine,
  runs: TextItem[],
  text: string,
  place: { fragment: number; offset: number },
  at: number,
): CellIn {
  const x1 = Math.min(...runs.map((r) => r.transform[4] ?? 0));
  const x2 = Math.max(...runs.map((r) => (r.transform[4] ?? 0) + r.width));
  const height = Math.max(...runs.map(fontHeight));
  const baseline = runs[0]?.transform[5] ?? 0;
  return {
    fragment: place.fragment,
    text,
    offset: place.offset + at,
    span: { from: x1, to: x2 },
    // shortcut: characters are placed in proportion to their count, not their advance; the
    // source viewer finds the exact passage on the page (src/lib/source/locate.ts).
    anchorAt: (from, to): ValueAnchor => ({
      format: "pdf",
      page: line.page,
      rect: [
        round(x1 + ((x2 - x1) * from) / text.length),
        round(baseline - 0.25 * height),
        round(x1 + ((x2 - x1) * to) / text.length),
        round(baseline + height),
      ],
    }),
  };
}

async function readPdf(
  bytes: Uint8Array,
  language: NoteLanguage,
  mode: SplitMode,
): Promise<NoteReading> {
  const { lines, pageCount } = await readPdfLines(bytes);
  const fragments = splitPdfLines(lines, mode);
  const places = placeLines(
    fragments,
    lines.map((line) => line.text),
  );
  const out = empty();
  const state = new TableState();
  let page = 0;
  const visible = new Map<number, number>();
  lines.forEach((line, i) => {
    visible.set(line.page, (visible.get(line.page) ?? 0) + line.text.replace(/\s/g, "").length);
    if (line.page !== page) {
      state.reset();
      page = line.page;
    }
    const place = places[i] as { fragment: number; offset: number };
    extractRow({ cells: pdfCells(line, place) }, state, out, language);
  });
  const unreadable: UnreadableItem[] = [];
  for (let p = 1; p <= pageCount; p++)
    if ((visible.get(p) ?? 0) < MIN_PAGE_TEXT)
      unreadable.push({ reason: "pageWithoutText", page: p });
  return {
    format: "pdf",
    fragments,
    values: out.values,
    classes: out.classes,
    unreadable: [...unreadable, ...out.unreadable],
    counts: { pages: pageCount },
  };
}

// ---------------------------------------------------------------------------------------------
// Word

async function readDocx(
  bytes: Uint8Array,
  language: NoteLanguage,
  mode: SplitMode,
): Promise<NoteReading> {
  const paragraphs = await readDocxParagraphs(bytes, mode);
  if (paragraphs.length === 0) throw new ImportError("emptyDocument");
  const fragments = splitDocxParagraphs(paragraphs, mode);
  const places = placeLines(
    fragments,
    paragraphs.map((p) => p.text),
  );
  const out = empty();
  const state = new TableState();
  // Paragraphs of one table row form one row; a paragraph outside a table is a row of its own.
  const rowKey = (p: DocxParagraph, i: number) =>
    p.cell ? `${p.cell.table}:${p.cell.row}` : `p${i}`;
  let row: CellIn[] = [];
  let key: string | null = null;
  let table: number | null = null;
  const flush = () => {
    if (row.length > 0) extractRow({ cells: row }, state, out, language);
    row = [];
  };
  paragraphs.forEach((paragraph, i) => {
    const k = rowKey(paragraph, i);
    if (k !== key) {
      flush();
      const t = paragraph.cell?.table ?? null;
      if (t === null || t !== table) state.reset();
      table = t;
      key = k;
    }
    const place = places[i] as { fragment: number; offset: number };
    const column = paragraph.cell?.column ?? 0;
    row.push({
      fragment: place.fragment,
      text: paragraph.text,
      offset: place.offset,
      span: { from: column, to: column + (paragraph.cell?.span ?? 1) },
      anchorAt: (): ValueAnchor => ({ format: "docx", paragraph: i, cell: paragraph.cell }),
    });
  });
  flush();
  return {
    format: "docx",
    fragments,
    values: out.values,
    classes: out.classes,
    unreadable: out.unreadable,
    counts: { paragraphs: paragraphs.length },
  };
}

// ---------------------------------------------------------------------------------------------
// Excel

/** "C1:D1" to its first cell and the columns it covers. */
function mergeSpans(sheet: ExcelJS.Worksheet) {
  const masters = new Map<string, number>();
  for (const range of (sheet.model as { merges?: string[] }).merges ?? []) {
    const [first = "", last = ""] = range.split(":");
    masters.set(first, columnNumber(last) - columnNumber(first) + 1);
  }
  return masters;
}

const columnNumber = (address: string) =>
  [...(/^[A-Z]+/.exec(address)?.[0] ?? "A")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);

type CellValue = ExcelJS.CellValue;

/**
 * A cell as the note stores it: a number, a text, an error, or a formula without a stored result.
 * Formulas are never computed: their stored result is read.
 */
function readCell(
  cell: ExcelJS.Cell,
):
  | { kind: "number"; value: number; formula: string | null }
  | { kind: "text"; text: string; formula: string | null }
  | { kind: "error"; error: string }
  | { kind: "noResult"; formula: string }
  | { kind: "empty" } {
  const value = cell.value as CellValue;
  const formulaOf = (v: object) => {
    const f = (v as { formula?: string }).formula ?? cell.formula;
    return f ? `=${f}` : null;
  };
  if (value === null || value === undefined) return { kind: "empty" };
  if (typeof value === "number") return { kind: "number", value, formula: null };
  if (typeof value === "object" && "error" in value)
    return { kind: "error", error: String(value.error) };
  if (typeof value === "object" && ("formula" in value || "sharedFormula" in value)) {
    const result = (value as { result?: unknown }).result;
    const formula = formulaOf(value) ?? "=";
    if (result === undefined || result === null) return { kind: "noResult", formula };
    if (typeof result === "object" && "error" in result)
      return { kind: "error", error: String((result as { error: unknown }).error) };
    if (typeof result === "number") return { kind: "number", value: result, formula };
    const text = cellText(cell) ?? "";
    return text ? { kind: "text", text, formula } : { kind: "empty" };
  }
  const text = cellText(cell);
  if (text === null) return { kind: "error", error: "#VALUE!" };
  return text ? { kind: "text", text, formula: null } : { kind: "empty" };
}

async function readXlsx(bytes: Uint8Array, language: NoteLanguage): Promise<NoteReading> {
  return withWorkbook(bytes, (workbook) => readWorkbook(workbook, language));
}

function readWorkbook(workbook: ExcelJS.Workbook, language: NoteLanguage): NoteReading {
  const fragments: FragmentDraft[] = [];
  const out = empty();
  const unreadable: UnreadableItem[] = [];
  let rowsRead = 0;
  const state = new TableState();
  for (const sheet of workbook.worksheets) {
    const hiddenSheet = sheet.state !== "visible";
    const masters = mergeSpans(sheet);
    state.reset();
    let previous = 0;
    let cellsNotRead = 0;
    for (let r = 1; r <= sheet.rowCount; r++) {
      const row = sheet.getRow(r);
      if (!row.hasValues) continue;
      if (rowsRead >= XLSX_LIMITS.rows) {
        unreadable.push({
          reason: "rowsNotRead",
          sheet: sheet.name,
          fromRow: r,
          toRow: sheet.rowCount,
        });
        break;
      }
      rowsRead++;
      // A blank row ends a table: a header never reaches past it.
      if (previous > 0 && r > previous + 1) state.reset();
      previous = r;
      const ordinal = fragments.length;
      let text = "";
      let first: string | null = null;
      const cells: CellIn[] = [];
      row.eachCell({ includeEmpty: false }, (cell, column) => {
        if (cell.type === ExcelJS.ValueType.Merge) return;
        if (column > XLSX_LIMITS.columns) {
          cellsNotRead++;
          return;
        }
        const read = readCell(cell);
        if (read.kind === "empty") return;
        if (read.kind === "noResult") {
          unreadable.push({
            reason: "formulaWithoutResult",
            sheet: sheet.name,
            cell: cell.address,
            formula: read.formula,
          });
          return;
        }
        let shown: string;
        let number: CellIn["number"] = null;
        if (read.kind === "error") {
          unreadable.push({
            reason: "cellError",
            sheet: sheet.name,
            cell: cell.address,
            error: read.error,
          });
          shown = read.error;
        } else if (read.kind === "number") {
          const stored = storedNumber(read.value);
          if (!stored) {
            const anchor = xlsxAnchor(sheet, row, cell, read.formula, hiddenSheet);
            unreadable.push({ reason: "valueOutOfRange", passage: String(read.value), anchor });
            shown = String(read.value);
          } else {
            shown = stored.text;
            number = stored;
          }
        } else shown = read.text;
        if (text) text += CELL_SEPARATOR;
        const offset = text.length;
        text += shown;
        first ??= cell.address;
        if (read.kind === "error") return;
        if (read.kind === "number" && !number) return;
        const formula = read.formula;
        cells.push({
          fragment: ordinal,
          text: shown,
          offset,
          span: { from: column, to: column + (masters.get(cell.address) ?? 1) },
          anchorAt: () => xlsxAnchor(sheet, row, cell, formula, hiddenSheet),
          number,
          numFmt: number ? cell.numFmt : null,
        });
      });
      if (!text) continue;
      fragments.push({
        ordinal,
        sectionPath: [sheet.name],
        article: null,
        page: null,
        text,
        sheet: sheet.name,
        rowNumber: r,
        cell: first ?? `A${r}`,
      });
      extractRow({ cells }, state, out, language);
    }
    if (cellsNotRead > 0)
      unreadable.push({ reason: "cellsNotRead", sheet: sheet.name, cells: cellsNotRead });
  }
  return {
    format: "xlsx",
    fragments,
    values: out.values,
    classes: out.classes,
    unreadable: [...unreadable, ...out.unreadable],
    counts: { sheets: workbook.worksheets.length, rows: rowsRead },
  };
}

function xlsxAnchor(
  sheet: ExcelJS.Worksheet,
  row: ExcelJS.Row,
  cell: ExcelJS.Cell,
  formula: string | null,
  hiddenSheet: boolean,
): ValueAnchor {
  const hidden = hiddenSheet || row.hidden || sheet.getColumn(cell.col).hidden;
  return { format: "xlsx", sheet: sheet.name, cell: cell.address, formula, hidden };
}
