// R101: the server functions of the approval request form screen.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { findBannedWords } from "@/i18n/banned-words";
import { ImportError } from "../import-error";
import { readUpload } from "../specification/import.server";
import { requireUser } from "../supabase.server";
import {
  fillApprovalForm,
  headersOf,
  readApprovalForm,
  verdictHeaders,
} from "./approval-form.server";
import {
  approvalMappingSchema,
  type ComparedRow,
  headerCellInLines,
  isLineRow,
  lineVerdictWords,
} from "./form";

const formData = (data: unknown) => {
  if (!(data instanceof FormData)) throw new Error("Expected form data");
  return data;
};

/** Database refusals a person can act on. */
function refusal(error: { code?: string; message: string } | null) {
  if (!error) return null;
  if (error.code === "42501") return "forbidden" as const;
  if (error.code === "AR226") return "notALine" as const;
  if (error.code === "AR227") return "stale" as const;
  if (error.code === "22023" || error.code === "23514") return "invalid" as const;
  throw new Error(error.message);
}

export const getApprovalForm = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), documentId: z.uuid().optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return readApprovalForm(supabase, data);
  });

const textsSchema = z.object({
  article: z.string().max(4000),
  required: z.string().max(4000),
  proposed: z.string().max(4000),
  difference: z.string().max(4000),
});

/**
 * A person validates a proposed line with their own text, or drops it. Only a row the screen
 * shows as a line is taken, and a validated text holding a verdict word is refused (invariant 1);
 * the passages the row cites are quoted source text and exempt.
 */
export const decideApprovalLine = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      documentId: z.uuid(),
      rowId: z.uuid(),
      status: z.enum(["validated", "dropped"]),
      texts: textsSchema.optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const form = await readApprovalForm(supabase, {
      projectId: data.projectId,
      documentId: data.documentId,
    });
    const row = ((form.comparison?.rows ?? []) as ComparedRow[]).find((r) => r.id === data.rowId);
    if (!row || form.document?.id !== data.documentId || !isLineRow(row))
      return { ok: false as const, error: "notALine" as const };
    const texts = data.status === "validated" ? data.texts : undefined;
    if (data.status === "validated") {
      if (!texts?.article.trim() || !texts.required.trim())
        return { ok: false as const, error: "missingText" as const };
      const articleRef = form.lines.find((l) => l.rowId === row.id)?.articleRef ?? null;
      const words = lineVerdictWords(texts, row, articleRef);
      if (words.length > 0) return { ok: false as const, error: "verdictWords" as const, words };
    }
    const { error } = await supabase.rpc("decide_approval_form_line", {
      p_row_id: data.rowId,
      p_status: data.status,
      p_article: (texts?.article ?? null) as string,
      p_required: (texts?.required ?? null) as string,
      p_proposed: (texts?.proposed ?? null) as string,
      p_difference: (texts?.difference ?? null) as string,
    });
    const refused = refusal(error);
    return refused ? { ok: false as const, error: refused } : { ok: true as const };
  });

/** The designation and the make and model a person gives for one datasheet index. */
export const saveApprovalRequest = createServerFn({ method: "POST" })
  .validator(
    z.object({
      documentId: z.uuid(),
      designation: z.string().trim().min(1).max(500),
      makeModel: z.string().trim().max(500),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const words = [data.designation, data.makeModel].flatMap((t) => findBannedWords(t));
    if (words.length > 0) return { ok: false as const, error: "verdictWords" as const, words };
    const { error } = await supabase.rpc("save_approval_form_request", {
      p_document_id: data.documentId,
      p_designation: data.designation.normalize("NFC"),
      p_make_model: (data.makeModel.normalize("NFC") || null) as string,
    });
    const refused = refusal(error);
    return refused ? { ok: false as const, error: refused } : { ok: true as const };
  });

/**
 * The mapping of the project manager's form, from the blank form itself: the header of each
 * mapped column is read on the row above the first line, never typed. A column whose header asks
 * for a verdict is refused: the tool never fills such a cell.
 */
export const saveApprovalTemplate = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false as const, error: upload.error };
    const optional = (name: string) => {
      const v = data.get(name);
      return typeof v === "string" && v.trim() ? v.trim().toUpperCase() : undefined;
    };
    const parsed = approvalMappingSchema.safeParse({
      sheet: data.get("sheet"),
      headerCells: {
        designation: optional("designation"),
        makeModel: optional("makeModel"),
        reference: optional("reference"),
      },
      columns: {
        article: optional("article"),
        required: optional("required"),
        proposed: optional("proposed"),
        difference: optional("difference"),
      },
      firstRow: Number(data.get("firstRow")),
      lastRow: Number(data.get("lastRow")),
    });
    if (!parsed.success) return { ok: false as const, error: "invalid" as const };
    const mapping = parsed.data;
    if (headerCellInLines(mapping)) return { ok: false as const, error: "cellInLines" as const };
    let headers: Awaited<ReturnType<typeof headersOf>>;
    try {
      headers = await headersOf(upload.bytes, mapping);
    } catch (error) {
      if (error instanceof ImportError) return { ok: false as const, error: "unreadable" as const };
      throw error;
    }
    if (!headers) return { ok: false as const, error: "unknownSheet" as const };
    const read = headers.headers as Record<string, string>;
    if (Object.values(read).some((h) => !h.trim() || h.length > 200))
      return { ok: false as const, error: "headerMissing" as const };
    if (verdictHeaders(read).length > 0 || verdictHeaders(headers.labels).length > 0)
      return { ok: false as const, error: "verdictHeader" as const };
    const columns = Object.fromEntries(
      Object.entries(mapping.columns).flatMap(([field, column]) =>
        column ? [[field, { column, header: read[field] as string }]] : [],
      ),
    );
    const headerCells = Object.fromEntries(
      Object.entries(mapping.headerCells).flatMap(([field, cell]) =>
        cell ? [[field, { cell }]] : [],
      ),
    );
    const { error } = await supabase.rpc("save_approval_form_template", {
      p_project_id: upload.projectId,
      p_sheet: mapping.sheet,
      p_header_cells: headerCells,
      p_columns: columns,
      p_first_row: mapping.firstRow,
      p_last_row: mapping.lastRow,
    });
    const refused = refusal(error);
    return refused ? { ok: false as const, error: refused } : { ok: true as const };
  });

/** The blank form the person gives, with the validated lines of one datasheet index written in. */
export const exportApprovalForm = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false as const, error: upload.error };
    const documentId = z.uuid().parse(data.get("documentId"));
    const filled = await fillApprovalForm(supabase, upload.projectId, documentId, upload.bytes);
    if (!filled.ok) return filled;
    return {
      ok: true as const,
      lines: filled.lines,
      fileName: upload.file.name,
      base64: Buffer.from(filled.bytes).toString("base64"),
    };
  });
