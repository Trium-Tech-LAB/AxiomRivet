// R86: a workbook of the tender file read row by row, as R8 reads a DPGF: a pricing study, a
// take-off, a DPGF of the tender documents, a quote sent as a workbook. Pure.
//
// The person may point at the price column for one use: each row records what the cell holds
// (`PriceState`), never its value. Nothing here returns, logs or throws a value of that column.
import type { Cell, Workbook } from "exceljs";
import { leadingArticle } from "../baseline-review/articles";
import type { SkippedEntry } from "../comments/types";
import { cellText, headerRowOf, withWorkbook } from "../comments/xlsx";
import { ImportError } from "../import-error";
import type { FragmentDraft } from "../specification/split";
import { cleanText } from "../text";
import type { PriceState } from "./kinds";

/** Column letters chosen by the person; only the designation is required. */
export type RowMapping = {
  designation: string;
  article?: string | null;
  unit?: string | null;
  quantity?: string | null;
  price?: string | null;
};

export type TenderRowDraft = FragmentDraft & {
  unit: string | null;
  quantity: string | null;
  priceState: PriceState | null;
  priceMention: string | null;
};

/** Invariant 5: every row after the header is a fragment or a skipped row. */
export type TenderRowsReading = {
  sourceEntries: number;
  fragments: TenderRowDraft[];
  skipped: SkippedEntry[];
};

export const MENTION_MAX = 100;

/**
 * What a price cell holds. A formula is never computed: its stored result is looked at, as the
 * workbook's author last saved it, and a formula saved without a result is `unread`, never
 * `empty` (a generated workbook would otherwise show every row as not priced).
 */
export function priceStateOf(cell: Cell): { state: PriceState; mention: string | null } {
  const state = (s: PriceState) => ({ state: s, mention: null });
  // A cell merged into another column shows that column's value, which is not a price of this
  // row; merged down its own column, it shares the price written above.
  if (cell.isMerged && cell.master.address !== cell.address && cell.master.col !== cell.col)
    return state("empty");
  let value: unknown = cell.value;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    if ("error" in value) return state("unread");
    if ("formula" in value || "sharedFormula" in value) {
      value = (value as { result?: unknown }).result;
      if (value === undefined || value === null) return state("unread");
      if (typeof value === "object" && !(value instanceof Date)) return state("unread");
    } else if ("richText" in value) {
      value = flat(value);
    } else if ("text" in value) {
      // A hyperlink: its text, itself plain or rich.
      const text = (value as { text: unknown }).text;
      value = text && typeof text === "object" ? flat(text) : String(text ?? "");
    } else return state("unread");
  }
  if (value === null || value === undefined) return state("empty");
  if (typeof value === "number" || value instanceof Date) return state("filled");
  if (typeof value !== "string") return state("unread");
  const text = cleanText(value).trim();
  if (text === "") return state("empty");
  // Any numeral of any script, superscripts and circled or Roman numerals included.
  if (/\p{N}/u.test(text)) return state("filled");
  // Without a numeral it is no amount ("PM", "inclus", "sans objet"); kept short, as written.
  return { state: "mention", mention: text.slice(0, MENTION_MAX) };
}

const flat = (value: object) =>
  "richText" in value && Array.isArray(value.richText)
    ? value.richText.map((part: { text?: unknown }) => String(part.text ?? "")).join("")
    : null;

/**
 * A cell of the preview a person maps the columns from: its letters, every numeral masked, and
 * nothing at all when it holds no letter. The preview therefore shows no amount, whichever
 * column it sits in; it is built for one answer and never stored.
 */
export const previewCell = (text: string) =>
  /\p{L}/u.test(text) ? text.replace(/\p{N}/gu, "•") : "";

const short = (text: string | null, max: number) => (text ? text.slice(0, max) : null);

/**
 * Each row with a designation is one fragment, anchored on its sheet, row and designation cell,
 * its text the designation then the quantity and unit, as for a DPGF.
 */
export async function parseTenderRows(
  bytes: Uint8Array,
  sheetName: string,
  mapping: RowMapping,
  headerRow?: number | null,
): Promise<TenderRowsReading> {
  return withWorkbook(bytes, (workbook) => tenderRows(workbook, sheetName, mapping, headerRow));
}

function tenderRows(
  workbook: Workbook,
  sheetName: string,
  mapping: RowMapping,
  headerRow?: number | null,
): TenderRowsReading {
  const sheet = workbook.getWorksheet(sheetName);
  if (!sheet) throw new ImportError("unknownSheet");
  // A merged cell shows the value of the cell it is merged into, which may sit in the price
  // column: only a cell's own value is read.
  const optional = (column: string | null | undefined, row: number) => {
    if (!column) return null;
    const cell = sheet.getCell(`${column}${row}`);
    if (cell.isMerged && cell.master.address !== cell.address) return null;
    return cellText(cell) || null;
  };

  const first = (headerRow ?? headerRowOf(sheet)) + 1;
  let sourceEntries = 0;
  for (let row = first; row <= sheet.rowCount; row++)
    if (sheet.getRow(row).hasValues) sourceEntries++;

  const fragments: TenderRowDraft[] = [];
  const skipped: SkippedEntry[] = [];
  for (let row = first; row <= sheet.rowCount; row++) {
    if (!sheet.getRow(row).hasValues) continue;
    const cell = sheet.getCell(`${mapping.designation}${row}`);
    const anchor = { kind: "cell" as const, sheet: sheet.name, cell: cell.address };
    const designation = cellText(cell);
    if (cell.isMerged && cell.master.address !== cell.address)
      skipped.push({ anchor, reason: "mergedCell" });
    else if (designation === null) skipped.push({ anchor, reason: "unreadable" });
    else if (designation === "") skipped.push({ anchor, reason: "empty" });
    else {
      const quantity = optional(mapping.quantity, row);
      const unit = optional(mapping.unit, row);
      const amount = [quantity, unit].filter(Boolean).join(" ");
      const written = optional(mapping.article, row);
      const price = mapping.price ? priceStateOf(sheet.getCell(`${mapping.price}${row}`)) : null;
      fragments.push({
        ordinal: fragments.length,
        sectionPath: [],
        // The column a person mapped for the numbers; without one, a number opening the
        // designation, as R80 reads a DPGF. A mapped cell that holds no number gives none: the
        // count that opens "2 ventilateurs" is not an article.
        article: short(
          mapping.article ? written && leadingArticle(written) : leadingArticle(designation),
          100,
        ),
        page: null,
        text: amount ? `${designation} — ${amount}` : designation,
        sheet: sheet.name,
        rowNumber: row,
        cell: cell.address,
        unit: short(unit, 50),
        quantity: short(quantity, 50),
        priceState: price?.state ?? null,
        priceMention: price?.mention ?? null,
      });
    }
  }
  if (fragments.length + skipped.length !== sourceEntries)
    throw new Error("reconciliation gap between the rows of a tender workbook and its fragments");
  if (fragments.length === 0) throw new ImportError("emptyDocument");
  return { sourceEntries, fragments, skipped };
}
