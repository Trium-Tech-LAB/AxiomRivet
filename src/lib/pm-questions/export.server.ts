// R94: the questions waiting for the project manager's answer, as a file a person sends: a
// workbook in the locale active at export time, or the project's own question sheet with its
// mapped columns filled and every other cell untouched. The tool sends nothing.

import ExcelJS from "exceljs";
import { type Locale, type MessageKey, translate } from "@/i18n";
import { cellText, withWorkbook } from "../comments/xlsx";
import { ImportError } from "../import-error";
import { type CellWrite, fillCells } from "../reply-sheet/patch";
import { columnHeaders, headerRows } from "../reply-sheet/template";
import type { PmQuestion } from "./pm-questions.server";
import { PM_SHEET_FIELDS, type PmSheetColumns, type PmSheetField } from "./sheet";
import { isWaiting } from "./state";

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;
const translator =
  (locale: Locale): T =>
  (key, vars) =>
    translate(locale, key, vars);

const day = (locale: Locale, iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: "UTC" }).format(
        new Date(`${iso}T00:00:00Z`),
      )
    : "";

/**
 * The source of a question as the project manager may read it. A relayed question names neither
 * the design office nor its text: what goes up is the person's own question.
 */
export function sourceText(q: PmQuestion, t: T): string {
  const s = q.source;
  switch (s.kind) {
    case "passage":
      return `${s.fileName}: "${s.passage}"`;
    case "remark":
      return `${t("pmQuestions.sources.remarkOf", { file: s.fileName, number: s.ordinal })}: "${s.text}"`;
    case "entry":
      return `${s.code} ${s.title}`;
    case "finding":
      return `${t("pmQuestions.sources.finding")}: ${t(`baselineReview.findings.kinds.${s.findingKind}` as MessageKey)}`;
    default:
      return t("pmQuestions.sources.relayExport");
  }
}

export const reference = (q: PmQuestion, t: T) => t("pmQuestions.reference", { number: q.number });

/** The waiting questions (open or sent), oldest first: what a chase sends. */
export const toExport = (questions: PmQuestion[]) => questions.filter((q) => isWaiting(q.status));

export async function exportPmQuestions(questions: PmQuestion[], locale: Locale) {
  const t = translator(locale);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(t("pmQuestions.export.sheet"));
  sheet.addRow(
    (["reference", "workPackages", "source", "body", "due", "sent", "status"] as const).map((c) =>
      t(`pmQuestions.export.columns.${c}`),
    ),
  ).font = { bold: true };
  for (const q of toExport(questions))
    sheet.addRow([
      reference(q, t),
      q.workPackages.join(", "),
      sourceText(q, t),
      q.body,
      day(locale, q.dueOn),
      day(locale, q.sentOn),
      t(`pmQuestions.statuses.${q.status}`),
    ]);
  sheet.columns.forEach((column, i) => {
    column.width = [8, 14, 60, 60, 12, 12, 14][i];
  });
  sheet.eachRow((row) => {
    row.alignment = { vertical: "top", wrapText: true };
  });
  return {
    fileName: `${t("pmQuestions.export.fileName")}.xlsx`,
    bytes: new Uint8Array(await workbook.xlsx.writeBuffer()),
  };
}

export type PmFillResult =
  | {
      ok: true;
      bytes: Uint8Array;
      /** Questions whose row was found again by its reference. */
      updated: number;
      /** Questions written on a new row below the last one. */
      added: number;
      /** Cells not written: a formula, a value already there, a merged cell. */
      notWritten: string[];
    }
  | { ok: false; error: "layoutChanged" | "unreadable" };

/**
 * The project's own question sheet with the waiting questions written in: a question already in
 * the sheet (its reference in the reference column) gets its empty mapped cells filled, a new one
 * a new row below the last row. Only mapped cells change; a cell holding a value is never
 * overwritten. The first sheet whose headers match every mapped column is used.
 */
export async function fillPmSheet(
  bytes: Uint8Array,
  columns: PmSheetColumns,
  questions: PmQuestion[],
  locale: Locale,
): Promise<PmFillResult> {
  let planned: PlannedWrites | null;
  try {
    planned = await withWorkbook(bytes, (workbook) =>
      plannedWrites(workbook, columns, questions, locale),
    );
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: "unreadable" };
    throw error;
  }
  if (!planned) return { ok: false, error: "layoutChanged" };
  const filled = fillCells(bytes, planned.sheet, planned.writes, { createRows: true });
  return {
    ok: true,
    bytes: filled.bytes,
    updated: planned.updated,
    added: planned.added,
    notWritten: filled.blocked,
  };
}

type PlannedWrites = { sheet: string; writes: CellWrite[]; updated: number; added: number };

/** The cells to write, read while the workbook is open; null when no sheet has the headers. */
function plannedWrites(
  workbook: ExcelJS.Workbook,
  columns: PmSheetColumns,
  questions: PmQuestion[],
  locale: Locale,
): PlannedWrites | null {
  const t = translator(locale);
  const fields = PM_SHEET_FIELDS.flatMap((field) => {
    const m = columns[field];
    return m ? [{ field, ...m }] : [];
  });
  const sheet = workbook.worksheets.find((ws) => {
    const headers = columnHeaders(ws);
    return fields.every((f) => headers.get(f.column) === f.header);
  });
  if (!sheet) return null;

  const { last: headerLast } = headerRows(sheet);
  const rowOf = new Map<string, number>();
  let lastRow = headerLast;
  sheet.eachRow((_row, number) => {
    if (number <= headerLast) return;
    lastRow = Math.max(lastRow, number);
    const ref = cellText(sheet.getCell(`${columns.reference.column}${number}`));
    if (ref) rowOf.set(ref, number);
  });

  const values = (q: PmQuestion): Record<PmSheetField, string> => ({
    reference: reference(q, t),
    body: q.body,
    source: sourceText(q, t),
    due: day(locale, q.dueOn),
    sent: day(locale, q.sentOn),
    status: t(`pmQuestions.statuses.${q.status}`),
  });
  const writes: CellWrite[] = [];
  let updated = 0;
  let added = 0;
  for (const q of toExport(questions)) {
    const v = values(q);
    const existing = rowOf.get(v.reference);
    let row: number;
    if (existing) {
      row = existing;
      updated++;
    } else {
      lastRow += 1;
      row = lastRow;
      added++;
    }
    for (const f of fields) {
      // A row found again keeps what it holds; fillCells leaves a cell with a value untouched.
      const empty = !existing || !cellText(sheet.getCell(`${f.column}${row}`));
      if (v[f.field] && empty) writes.push({ cell: `${f.column}${row}`, text: v[f.field] });
    }
  }
  return { sheet: sheet.name, writes, updated, added };
}
