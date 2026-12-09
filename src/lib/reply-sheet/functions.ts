import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale } from "@/i18n";
import { repliesToRecord } from "../follow-up/follow-up.server";
import { ImportError } from "../import-error";
import { readUpload, type UploadErrorCode } from "../specification/import.server";
import { requireUser } from "../supabase.server";
import { type FillErrorCode, fillReviewSheet, readTemplate } from "./export.server";
import { templateColumnsSchema } from "./fields";
import { previewTemplate, type TemplateSheet } from "./template";

const formData = (data: unknown) => {
  if (!(data instanceof FormData)) throw new Error("Expected form data");
  return data;
};

/** The sheets of a template file and the header of each column. Nothing is stored. */
export const previewReplyTemplate = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; sheets: TemplateSheet[] } | { ok: false; error: UploadErrorCode }> => {
      await requireUser();
      const upload = await readUpload(data);
      if (upload.error !== null) return { ok: false, error: upload.error };
      try {
        return { ok: true, sheets: await previewTemplate(upload.bytes) };
      } catch (error) {
        if (error instanceof ImportError) return { ok: false, error: error.code };
        throw error;
      }
    },
  );

export const getReplyTemplate = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return readTemplate(supabase, data.projectId);
  });

export const saveReplyTemplate = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      columns: templateColumnsSchema,
      unvalidated: z.enum(["empty", "marked"]),
      authorName: z.string().max(200),
    }),
  )
  .handler(
    async ({ data }): Promise<{ ok: true } | { ok: false; error: "forbidden" | "sameHeader" }> => {
      const { supabase } = await requireUser();
      // Two columns under one header (a title read as the header): the layout check would be void.
      const headers = Object.values(data.columns).map((c) => c.header);
      if (new Set(headers).size < headers.length) return { ok: false, error: "sameHeader" };
      const saved = await supabase.rpc("save_reply_sheet_template", {
        p_project_id: data.projectId,
        p_columns: data.columns,
        p_unvalidated: data.unvalidated,
        p_author_name: data.columns.author ? data.authorName : "",
      });
      if (saved.error?.code === "42501") return { ok: false, error: "forbidden" };
      if (saved.error) throw new Error(saved.error.message);
      return { ok: true };
    },
  );

/** The project manager's sheet with the validated replies written in, as base64 for the browser. */
export const exportIntoReviewSheet = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const locale = negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));
    const filled = await fillReviewSheet(supabase, data.documentId, locale);
    if (!filled.ok) return filled as { ok: false; error: FillErrorCode; column?: string };
    const { bytes, writtenComments, projectId, ...rest } = filled;
    // Of the remarks this export wrote a reply for, those still open in the follow-up: proposed
    // to the person as answered, to confirm once the sheet is sent (audit lot 4).
    const open = new Set(await repliesToRecord(supabase, projectId, data.documentId));
    return {
      ...rest,
      base64: Buffer.from(bytes).toString("base64"),
      toRecord: writtenComments.filter((id) => open.has(id)),
    };
  });
