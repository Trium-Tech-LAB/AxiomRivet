// R101: the approval request form of a datasheet, read and filled on the server.
import type { SupabaseClient } from "@supabase/supabase-js";
import type ExcelJS from "exceljs";
import { findBannedWords } from "@/i18n/banned-words";
import { cellText, withWorkbook } from "../comments/xlsx";
import type { Database } from "../database.types";
import { readDatasheets } from "../datasheet/view.server";
import { ImportError } from "../import-error";
import { type CellWrite, fillCells } from "../reply-sheet/patch";
import {
  APPROVAL_LINE_FIELDS,
  type ApprovalMapping,
  type ComparedRow,
  isLineRow,
  type LineTexts,
  lineVerdictWords,
  opinionWords,
  proposedLine,
  type StoredTemplate,
  storedTemplateSchema,
} from "./form";

type Client = SupabaseClient<Database>;

const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error) throw new Error(r.error.message);
  return (r.data ?? []) as NonNullable<T>;
};

export type Decision = {
  status: "validated" | "dropped";
  texts: LineTexts | null;
  at: string;
};

/** The project's mapping in force, if it reads. */
export async function readTemplate(supabase: Client, projectId: string) {
  const row = must(
    await supabase
      .from("approval_form_template")
      .select("sheet, header_cells, columns, first_row, last_row, created_at")
      .eq("project_id", projectId)
      .order("seq", { ascending: false })
      .limit(1),
  )[0];
  const parsed = row ? storedTemplateSchema.safeParse(row) : null;
  return parsed?.success ? parsed.data : null;
}

/** The contract article of each fragment: its own, else the last level of its section. */
async function articlesOf(supabase: Client, fragmentIds: string[]) {
  if (fragmentIds.length === 0) return new Map<string, string | null>();
  const rows = must(
    await supabase.from("fragment").select("id, article, section_path").in("id", fragmentIds),
  );
  return new Map(rows.map((f) => [f.id, f.article ?? f.section_path.at(-1) ?? null]));
}

/** The datasheets screen's rows of one index, each with its proposal and latest decision. */
export async function readApprovalForm(
  supabase: Client,
  data: { projectId: string; documentId?: string },
) {
  const view = await readDatasheets(supabase, data);
  const [template, request] = await Promise.all([
    readTemplate(supabase, data.projectId),
    view.document
      ? supabase
          .from("approval_form_request")
          .select("designation, make_model, created_at")
          .eq("document_id", view.document.id)
          .order("seq", { ascending: false })
          .limit(1)
          .then((r) => must(r)[0] ?? null)
      : null,
  ]);
  const rows = (view.comparison?.rows ?? []) as (ComparedRow & { ordinal?: number })[];
  const lineRows = rows.filter(isLineRow);
  const articles = await articlesOf(supabase, [
    ...new Set(lineRows.flatMap((r) => r.requirement_version?.fragment_id ?? [])),
  ]);
  const decisions = new Map<string, Decision>();
  if (lineRows.length > 0) {
    const read = must(
      await supabase
        .from("approval_form_line")
        .select("datasheet_row_id, status, article, required, proposed, difference, created_at")
        .in(
          "datasheet_row_id",
          lineRows.map((r) => r.id),
        )
        .order("seq", { ascending: false }),
    );
    for (const d of read) {
      if (decisions.has(d.datasheet_row_id)) continue;
      decisions.set(d.datasheet_row_id, {
        status: d.status,
        texts:
          d.status === "validated"
            ? {
                article: d.article ?? "",
                required: d.required ?? "",
                proposed: d.proposed ?? "",
                difference: d.difference ?? "",
              }
            : null,
        at: d.created_at,
      });
    }
  }
  return {
    ...view,
    template,
    request,
    lines: lineRows.map((row) => {
      const decision = decisions.get(row.id) ?? null;
      const articleRef = row.requirement_version?.fragment_id
        ? (articles.get(row.requirement_version.fragment_id) ?? null)
        : null;
      return {
        rowId: row.id,
        kind: row.kind,
        articleRef,
        proposal: proposedLine(row, articleRef),
        decision,
        // A validation recorded past the server's check (the function called directly) is shown
        // as holding a verdict word, and the export refuses it: the database keeps no word list.
        verdictWords: decision?.texts
          ? lineVerdictWords(decision.texts, row, articleRef).length > 0
          : false,
      };
    }),
  };
}

export type ApprovalFormRead = Awaited<ReturnType<typeof readApprovalForm>>;

/**
 * The headers of the mapped columns, read on the row above the first line of the form's sheet,
 * and the label of each mapped header cell, read in the cell on its left. Null when the sheet is
 * missing.
 */
export async function headersOf(bytes: Uint8Array, mapping: ApprovalMapping) {
  return withWorkbook(bytes, (workbook) => headersIn(workbook, mapping));
}

function headersIn(workbook: ExcelJS.Workbook, mapping: ApprovalMapping) {
  const sheet = workbook.getWorksheet(mapping.sheet);
  if (!sheet) return null;
  const headers: Partial<Record<(typeof APPROVAL_LINE_FIELDS)[number], string>> = {};
  for (const field of APPROVAL_LINE_FIELDS) {
    const column = mapping.columns[field];
    if (column) headers[field] = cellText(sheet.getCell(`${column}${mapping.firstRow - 1}`)) ?? "";
  }
  const labels: string[] = [];
  for (const ref of Object.values(mapping.headerCells)) {
    if (!ref) continue;
    const cell = sheet.getCell(ref);
    const left =
      Number(cell.col) > 1 ? sheet.getCell(Number(cell.row), Number(cell.col) - 1) : null;
    const label = left ? cellText(left) : null;
    if (label) labels.push(label);
  }
  return { headers, labels };
}

/**
 * A header or a label that asks for a verdict ("Conformité", "Compliance") or for the project
 * manager's opinion ("Avis", "Visa", "Approval") is never one the tool fills.
 */
export const verdictHeaders = (headers: Record<string, string> | string[]) =>
  Object.values(headers).flatMap((h) => [...findBannedWords(h), ...opinionWords(h)]);

export type ApprovalExportError =
  | "noTemplate"
  | "noRequest"
  | "unreadable"
  | "layoutChanged"
  | "noLines"
  | "linesUnread"
  | "linesOutdated"
  | "verdictWords"
  | "formTooShort"
  | "cellsNotEmpty";

/**
 * The project manager's blank form with the validated lines of one datasheet index written in,
 * and nothing else: the mapped header cells, then one line per row of the line area, in the order
 * of the comparison. Every refusal is whole: a form is never returned short of a line.
 */
export async function fillApprovalForm(
  supabase: Client,
  projectId: string,
  documentId: string,
  bytes: Uint8Array,
): Promise<
  | { ok: true; bytes: Uint8Array; lines: number }
  | { ok: false; error: ApprovalExportError; count?: number; cells?: string[] }
> {
  const form = await readApprovalForm(supabase, { projectId, documentId });
  const template: StoredTemplate | null = form.template;
  if (!template) return { ok: false, error: "noTemplate" };
  if (!form.document || form.document.id !== documentId || !form.request)
    return { ok: false, error: "noRequest" };
  const inForce = must(
    await supabase.rpc("approval_form_lines_in_force", { p_document_id: documentId }),
  );
  const unread = must(
    await supabase.rpc("approval_form_lines_unread", { p_document_id: documentId }),
  );
  if (unread > 0) return { ok: false, error: "linesUnread", count: unread };
  if (inForce.length === 0) return { ok: false, error: "noLines" };
  // A line validated on a row the screen no longer shows (R28 marking, a new decision on its
  // requirement) is not written.
  const shown = new Map(
    ((form.comparison?.rows ?? []) as ComparedRow[]).filter(isLineRow).map((r) => [r.id, r]),
  );
  const outdated = inForce.filter((l) => !shown.has(l.datasheet_row_id)).length;
  if (outdated > 0) return { ok: false, error: "linesOutdated", count: outdated };
  const articleRefs = new Map(form.lines.map((l) => [l.rowId, l.articleRef]));
  const verdicts = inForce.filter((l) => {
    const row = shown.get(l.datasheet_row_id) as ComparedRow;
    return (
      lineVerdictWords(
        {
          article: l.article ?? "",
          required: l.required ?? "",
          proposed: l.proposed ?? "",
          difference: l.difference ?? "",
        },
        row,
        articleRefs.get(l.datasheet_row_id) ?? null,
      ).length > 0
    );
  }).length;
  const headerWords = [form.request.designation, form.request.make_model ?? ""].flatMap((t) =>
    findBannedWords(t),
  );
  if (verdicts > 0 || headerWords.length > 0)
    return { ok: false, error: "verdictWords", count: verdicts };
  const capacity = template.last_row - template.first_row + 1;
  if (inForce.length > capacity) return { ok: false, error: "formTooShort", count: capacity };

  let layoutHolds: boolean;
  try {
    layoutHolds = await withWorkbook(bytes, (workbook) => {
      const sheet = workbook.getWorksheet(template.sheet);
      if (!sheet) return false;
      return APPROVAL_LINE_FIELDS.every((field) => {
        const mapped = template.columns[field];
        return (
          !mapped ||
          (cellText(sheet.getCell(`${mapped.column}${template.first_row - 1}`)) ?? "") ===
            mapped.header
        );
      });
    });
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: "unreadable" };
    throw error;
  }
  if (!layoutHolds) return { ok: false, error: "layoutChanged" };

  const writes: CellWrite[] = [];
  const header: Record<string, string | null> = {
    designation: form.request.designation,
    makeModel: form.request.make_model,
    reference: `${form.document.entry.code} ${form.document.index ?? ""}`.trim(),
  };
  for (const [field, mapped] of Object.entries(template.header_cells)) {
    const text = header[field];
    if (mapped && text) writes.push({ cell: mapped.cell, text });
  }
  let lineWrites = 0;
  for (const [i, line] of inForce.entries()) {
    const row = template.first_row + i;
    for (const field of APPROVAL_LINE_FIELDS) {
      const mapped = template.columns[field];
      const text = line[field];
      if (!text) continue;
      // Every column is mapped; a stored mapping that lost one never drops a person's text.
      if (!mapped) return { ok: false, error: "layoutChanged" };
      writes.push({ cell: `${mapped.column}${row}`, text });
      lineWrites++;
    }
  }
  // A row of the line area the sheet does not list yet is added empty: the area is bounded.
  // The header cells are written only where the sheet has them; a row of the bounded line area
  // the sheet does not list yet is added empty first.
  const lineStart = writes.length - lineWrites;
  const headerFilled = fillCells(bytes, template.sheet, writes.slice(0, lineStart));
  const filled = fillCells(headerFilled.bytes, template.sheet, writes.slice(lineStart), {
    createRows: true,
  });
  // A cell that already holds something, is merged or is missing is never written over: the
  // person fixes the form rather than receiving it short of a value.
  const blocked = [...headerFilled.blocked, ...filled.blocked];
  if (blocked.length > 0) return { ok: false, error: "cellsNotEmpty", cells: blocked };
  return { ok: true, bytes: filled.bytes, lines: inForce.length };
}
