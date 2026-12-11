import type { SupabaseClient } from "@supabase/supabase-js";
import { type Locale, translate } from "../../i18n";
import { verdictWordsOf } from "../assessment/verdict-words";
import type { Anchor } from "../comments/types";
import { withWorkbook } from "../comments/xlsx";
import type { Database } from "../database.types";
import { ImportError } from "../import-error";
import { REPLY_FIELDS, type TemplateColumns, templateColumnsSchema } from "./fields";
import { type CellWrite, fillCells } from "./patch";
import { columnHeaders } from "./template";

type Client = SupabaseClient<Database>;

export type ReplySheetTemplate = {
  columns: TemplateColumns;
  unvalidated: Database["public"]["Enums"]["unvalidated_reply"];
  authorName: string | null;
};

export type FillErrorCode = "noTemplate" | "notReviewSheet" | "layoutChanged" | "unreadable";

export type FillResult =
  | {
      ok: true;
      projectId: string;
      bytes: Uint8Array;
      fileName: string;
      /** Rows whose validated reply was written. */
      written: number;
      /** Rows without a validated reply, left empty or marked as the project chose. */
      unvalidated: number;
      /** Cells not written: a formula, a merged cell, the remark's own cell, a banned word. */
      notWritten: string[];
      /** The remarks whose validated reply was written, in the order of the sheet. */
      writtenComments: string[];
    }
  | { ok: false; error: FillErrorCode; column?: string };

/** The mappings of a project, latest first: the first is the one in force. */
export async function readTemplates(
  supabase: Client,
  projectId: string,
): Promise<ReplySheetTemplate[]> {
  const result = await supabase
    .from("reply_sheet_template")
    .select("columns, unvalidated, author_name")
    .eq("project_id", projectId)
    .order("seq", { ascending: false });
  if (result.error) throw new Error(result.error.message);
  return result.data.map((row) => ({
    columns: templateColumnsSchema.parse(row.columns),
    unvalidated: row.unvalidated,
    authorName: row.author_name,
  }));
}

export async function readTemplate(supabase: Client, projectId: string) {
  return (await readTemplates(supabase, projectId))[0] ?? null;
}

const fieldsOf = (template: ReplySheetTemplate) =>
  REPLY_FIELDS.flatMap((field) => {
    const mapped = template.columns[field];
    return mapped ? [{ field, ...mapped }] : [];
  });

const rowOf = (cell: string) => Number(/\d+$/.exec(cell)?.[0]);
const columnOf = (cell: string) => cell.replace(/\d+$/, "");

/**
 * A copy of an imported review sheet with the mapped columns filled on the rows its remarks came
 * from (the anchor recorded at import). Only a reply a person validated is written (invariant 3),
 * never one holding a banned verdict word (invariant 1). Every other cell, style and part of the
 * file stays as it was. The latest mapping whose headers match the return's is used: an earlier
 * return keeps its mapping after a re-mapping, and a return no mapping matches is refused.
 */
export async function fillReviewSheet(
  supabase: Client,
  documentId: string,
  locale: Locale,
): Promise<FillResult> {
  try {
    return await fill(supabase, documentId, locale);
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, error: "unreadable" };
    throw error;
  }
}

async function fill(supabase: Client, documentId: string, locale: Locale): Promise<FillResult> {
  const document = await supabase
    .from("document")
    .select("project_id, type, file_name, storage_path")
    .eq("id", documentId)
    .maybeSingle();
  if (document.error) throw new Error(document.error.message);
  if (document.data?.type !== "review_sheet" || !document.data.storage_path)
    return { ok: false, error: "notReviewSheet" };
  const templates = await readTemplates(supabase, document.data.project_id);
  const latest = templates[0];
  if (!latest) return { ok: false, error: "noTemplate" };

  const [file, comments] = await Promise.all([
    supabase.storage.from("documents").download(document.data.storage_path),
    supabase
      .from("comment")
      .select(
        "id, anchor, current_assessment(status, proposed_reply, technical_merit, contract_status, created_at, citation(ordinal, passage, fragment(article, page)))",
      )
      .eq("document_id", documentId)
      .order("ordinal"),
  ]);
  if (file.error || !file.data) throw new Error(file.error?.message ?? "file not found");
  if (comments.error) throw new Error(comments.error.message);
  const bytes = new Uint8Array(await file.data.arrayBuffer());
  const anchors = comments.data.map((c) => c.anchor as Anchor);
  const sheetName = anchors.find((a) => a.kind === "cell")?.sheet;

  let template = latest;
  if (sheetName) {
    const headers = await withWorkbook(bytes, (workbook) => {
      const sheet = workbook.getWorksheet(sheetName);
      return sheet ? columnHeaders(sheet) : new Map<string, string>();
    });
    const matches = (t: ReplySheetTemplate) =>
      fieldsOf(t).every((f) => headers.get(f.column) === f.header);
    const found = templates.find(matches);
    if (!found) {
      const changed = fieldsOf(latest).find((f) => headers.get(f.column) !== f.header);
      return { ok: false, error: "layoutChanged", column: changed?.column ?? "" };
    }
    template = found;
  }
  const fields = fieldsOf(template);

  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "short" });
  const writes: CellWrite[] = [];
  const notWritten: string[] = [];
  const replies: string[] = [];
  const repliedComments: string[] = [];
  let unvalidated = 0;
  for (const [i, comment] of comments.data.entries()) {
    const anchor = anchors[i];
    if (anchor?.kind !== "cell") continue;
    const row = rowOf(anchor.cell);
    const at = (column: string) => `${column}${row}`;
    const assessment = comment.current_assessment[0];
    const reply = assessment?.proposed_reply.trim() ?? "";
    // Never over the remark itself.
    const own = fields.find((f) => f.column === columnOf(anchor.cell));
    if (assessment?.status !== "validated" || reply === "") {
      unvalidated++;
      if (template.unvalidated === "marked" && !own)
        writes.push({
          cell: at(template.columns.reply.column),
          text: t("export.status.notValidated"),
        });
      continue;
    }
    // A reply validated before the validation refused verdict words, or recorded around the
    // screen: still never written, and listed as such.
    const verdict = verdictWordsOf(
      reply,
      assessment.citation.map((c) => c.passage),
    );
    if (own || verdict.length > 0) {
      notWritten.push(at(template.columns.reply.column));
      continue;
    }
    const references = [
      ...new Set(
        [...assessment.citation]
          .sort((a, b) => a.ordinal - b.ordinal)
          .map(
            (c) =>
              c.fragment?.article ??
              (c.fragment?.page ? t("anchor.pdf", { page: c.fragment.page }) : null),
          )
          .filter((r) => r !== null),
      ),
    ];
    const values: Record<(typeof fields)[number]["field"], string> = {
      reply,
      status: t(`assessment.technicalMerit.${assessment.technical_merit}`),
      contractStatus: t(`assessment.contractStatus.${assessment.contract_status}`),
      reference: references.join("; "),
      date: date.format(new Date(assessment.created_at)),
      author: template.authorName ?? "",
    };
    for (const f of fields)
      if (values[f.field]) writes.push({ cell: at(f.column), text: values[f.field] });
    replies.push(at(template.columns.reply.column));
    repliedComments.push(comment.id);
  }

  let filled = sheetName ? fillCells(bytes, sheetName, writes) : { bytes, blocked: [] };
  // A row whose reply cannot be written gets nothing: never a status or a date without its reply.
  const refused = replies.filter((cell) => filled.blocked.includes(cell)).map(rowOf);
  if (sheetName && refused.length > 0) {
    const first = filled.blocked;
    filled = fillCells(
      bytes,
      sheetName,
      writes.filter((w) => !refused.includes(rowOf(w.cell))),
    );
    filled.blocked = [
      ...new Set([...first.filter((c) => refused.includes(rowOf(c))), ...filled.blocked]),
    ];
  }
  const stem = document.data.file_name.replace(/\.xlsx$/i, "");
  return {
    ok: true,
    projectId: document.data.project_id,
    bytes: filled.bytes,
    fileName: `${stem}-${t("replySheet.fileSuffix")}.xlsx`,
    written: replies.filter((cell) => !filled.blocked.includes(cell)).length,
    unvalidated,
    notWritten: [...notWritten, ...filled.blocked],
    writtenComments: repliedComments.filter((_, i) => !filled.blocked.includes(replies[i] ?? "")),
  };
}
