import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale, translate } from "@/i18n";
import { commentSourceSchema } from "../comments/import.server";
import { ImportError } from "../import-error";
import { readUpload } from "../specification/import.server";
import { requireUser } from "../supabase.server";
import { outcome, type ProjectRole } from "../workflow/workflow";
import { STATUSES } from "./rank";
import {
  exportRegister,
  importIndexReturn,
  importRegisterList,
  listMappingSchema,
  readEntry,
  readRegister,
} from "./register.server";

export type { IndexReturnResult, ListSkip } from "./register.server";

const today = () => new Date().toISOString().slice(0, 10);
const formData = (data: unknown) => {
  if (!(data instanceof FormData)) throw new Error("Expected form data");
  return data;
};

export const getRegister = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), entryId: z.uuid().optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [rows, packages, roles, codes, entry] = await Promise.all([
      readRegister(supabase, data.projectId),
      supabase
        .from("work_package")
        .select("id, code")
        .eq("project_id", data.projectId)
        .order("code"),
      supabase.rpc("my_roles", { p_project_id: data.projectId }),
      supabase
        .from("review_code_meaning")
        .select("code, meaning")
        .eq("project_id", data.projectId)
        .order("seq"),
      data.entryId ? readEntry(supabase, data.entryId) : null,
    ]);
    for (const r of [packages, roles, codes]) if (r.error) throw new Error(r.error.message);
    // The meaning in force of each code, and the codes seen on returns that have none.
    const meanings = new Map<string, "accepted" | "resubmit" | "refused" | null>(
      (codes.data ?? []).map((c) => [c.code, c.meaning]),
    );
    for (const row of rows)
      if (row.latestCode && !meanings.has(row.latestCode)) meanings.set(row.latestCode, null);
    return {
      today: today(),
      rows,
      workPackages: packages.data ?? [],
      roles: (roles.data ?? []) as ProjectRole[],
      codes: [...meanings].map(([code, meaning]) => ({ code, meaning })),
      entry,
    };
  });

export const createEntry = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      code: z.string().trim().min(1).max(200),
      title: z.string().trim().min(1).max(500),
      kind: listMappingSchema.shape.kind,
      workPackageId: z.uuid().nullable(),
      plannedOn: z.iso.date().nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.from("register_entry").insert({
      project_id: data.projectId,
      code: data.code.normalize("NFC"),
      title: data.title,
      kind: data.kind,
      work_package_id: data.workPackageId,
      planned_on: data.plannedOn,
      planned_source: data.plannedOn ? "entered" : null,
    });
    if (error?.code === "23505") return { ok: false as const, error: "duplicate" as const };
    return outcome(error);
  });

export const importList = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const mapping = listMappingSchema.parse(JSON.parse(String(data.get("mapping") ?? "{}")));
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false as const, error: upload.error };
    try {
      return await importRegisterList(supabase, upload.projectId, upload.bytes, mapping);
    } catch (error) {
      if (error instanceof ImportError) return { ok: false as const, error: error.code };
      throw error;
    }
  });

export const mapReviewCode = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      code: z.string().trim().min(1).max(50),
      meaning: z.enum(["accepted", "resubmit", "refused"]),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.from("review_code_meaning").insert({
      project_id: data.projectId,
      code: data.code.normalize("NFC"),
      meaning: data.meaning,
    });
    return outcome(error);
  });

export const recordIndexEvent = createServerFn({ method: "POST" })
  .validator(
    z.object({
      entryId: z.uuid(),
      kind: z.enum([
        "drafted",
        "verified",
        "verification_returned",
        "approved",
        "approval_returned",
        "deposited",
      ]),
      index: z.string().trim().max(50).optional(),
      occurredOn: z.iso.date().optional(),
      reason: z.string().trim().max(2000).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_index_event", {
      p_entry_id: data.entryId,
      p_kind: data.kind,
      p_index: data.index,
      p_occurred_on: data.occurredOn,
      p_reason: data.reason,
    });
    return outcome(error);
  });

export const sortRemarks = createServerFn({ method: "POST" })
  .validator(
    z.object({
      commentIds: z.array(z.uuid()).min(1).max(1000),
      action: z.enum(["reply_only", "rework"]),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("sort_remarks", {
      p_comment_ids: data.commentIds,
      p_action: data.action,
    });
    return outcome(error);
  });

export const recordStatus = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      entryId: z.uuid(),
      status: z.enum(STATUSES).nullable(),
      reason: z.string().trim().min(1).max(2000),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.from("register_status_record").insert({
      project_id: data.projectId,
      entry_id: data.entryId,
      status: data.status,
      reason: data.reason,
    });
    return outcome(error);
  });

export const pinEntry = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      entryId: z.uuid(),
      position: z.number().int().min(1).max(10000).nullable(),
      reason: z.string().trim().min(1).max(2000),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.from("register_pin").insert({
      project_id: data.projectId,
      entry_id: data.entryId,
      position: data.position,
      reason: data.reason,
    });
    return outcome(error);
  });

/** The project manager's return of the index awaiting its visa. */
export const importReturn = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const source = commentSourceSchema.parse(JSON.parse(String(data.get("source") ?? "{}")));
    const entryId = z.uuid().parse(data.get("entryId"));
    const code = z.string().trim().min(1).max(50).safeParse(data.get("reviewCode"));
    const returnedOn = z.iso.date().safeParse(data.get("returnedOn"));
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false as const, error: upload.error };
    return importIndexReturn(
      supabase,
      upload.projectId,
      entryId,
      { name: upload.file.name, type: upload.file.type, bytes: upload.bytes },
      source,
      code.success ? code.data : null,
      returnedOn.success ? returnedOn.data : today(),
    );
  });

/** The register as one sheet, in ranked order, in the locale active now. */
export const exportRegisterSheet = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const locale = negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));
    const [rows, packages] = await Promise.all([
      readRegister(supabase, data.projectId),
      supabase.from("work_package").select("id, code").eq("project_id", data.projectId),
    ]);
    if (packages.error) throw new Error(packages.error.message);
    const bytes = await exportRegister(
      rows,
      new Map(packages.data.map((p) => [p.id, p.code])),
      locale,
      today(),
    );
    return {
      fileName: `${translate(locale, "register.export.fileName")}.xlsx`,
      base64: Buffer.from(bytes).toString("base64"),
    };
  });
