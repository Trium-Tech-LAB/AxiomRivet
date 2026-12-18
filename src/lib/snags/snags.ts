import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale } from "@/i18n";
import { previewSheets, type SheetPreview } from "../comments/xlsx";
import { ImportError } from "../import-error";
import { must } from "../orders/orders.server";
import { parisToday } from "../register/rank";
import { readUpload, type UploadErrorCode } from "../specification/import.server";
import { requireUser } from "../supabase.server";
import {
  importSnagList,
  latestSnagMapping,
  type SnagImportResult,
  snagRefusal,
} from "./import.server";
import type { SnagUnread } from "./read";
import { snagColumnsSchema, snagMappingSchema } from "./sheet";
import { readSnags } from "./snags.server";
import { countSnags, SNAG_ACTOR_ROLES, SNAG_FILTERS, SNAG_STATES } from "./state";
import { writeBackSnagSheet } from "./writeback.server";

export type { SnagImportResult, SnagRefusal } from "./import.server";

// R104: the snag list of the handover, imported from the project manager's sheet with no model,
// its snags assigned and their states recorded by a person, and the states written back into the
// sheet. The database decides who reads and writes; the tool sends nothing.

const outcome = (error: { code?: string } | null) =>
  error ? { ok: false as const, error: snagRefusal(error.code) } : { ok: true as const };

export const snagsSearch = z.object({
  state: z.enum(SNAG_FILTERS).optional(),
  wp: z.string().optional(),
  // Opens the complete screen from the simple interface (docs/UI-SIMPLE.md).
  full: z
    .union([z.literal(true), z.literal("true")])
    .transform(() => true as const)
    .optional(),
});
export type SnagsSearch = z.infer<typeof snagsSearch>;

/** The snags, the counts of each filter, the latest list, and what the caller may do. */
export const getSnags = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const p = { p_project_id: data.projectId };
    const today = parisToday();
    const [level, roles, access, packages, members, rows, list, mapping] = await Promise.all([
      supabase.rpc("access_level", p),
      supabase.rpc("my_roles", p),
      supabase.rpc("my_access", p),
      supabase
        .from("work_package")
        .select("id, code, name")
        .eq("project_id", data.projectId)
        .order("code"),
      supabase.rpc("project_members", p),
      readSnags(supabase, data.projectId),
      // Read only with full access (the unread rows point at the sheet's text).
      supabase
        .from("snag_list")
        .select(
          "id, file_name, created_at, source_rows, read_rows, unread, snag_sheet_mapping(id, sheet_name, header_row, columns)",
        )
        .eq("project_id", data.projectId)
        .order("seq", { ascending: false })
        .limit(1)
        .maybeSingle(),
      latestSnagMapping(supabase, data.projectId),
    ]);
    const myRoles = new Set(must(roles) as string[]);
    const internal = level.data === "full" || level.data === "limited";
    // The database decides; this only hides the forms from those it would refuse.
    const canAct = internal && SNAG_ACTOR_ROLES.some((r) => myRoles.has(r));
    const canImport =
      level.data === "full" && (myRoles.has("administrator") || myRoles.has("change_manager"));
    const scoped = new Set(must(access).flatMap((a) => a.work_package_ids));
    const allPackages = must(packages);
    const choosable = allPackages.filter((w) => level.data === "full" || scoped.has(w.id));
    const people = new Map<string, string>();
    for (const m of members.data ?? [])
      if ((SNAG_ACTOR_ROLES as readonly string[]).includes(m.role)) people.set(m.user_id, m.email);
    const latest = list.data;
    const listColumns = latest
      ? snagColumnsSchema.safeParse(latest.snag_sheet_mapping?.columns)
      : null;
    return {
      today,
      internal,
      full: level.data === "full",
      canAct,
      canImport,
      packages: allPackages,
      choosable,
      people: [...people].map(([id, email]) => ({ id, email })),
      rows,
      counts: countSnags(rows, today),
      list: latest
        ? {
            id: latest.id,
            fileName: latest.file_name,
            at: latest.created_at,
            sourceRows: latest.source_rows,
            readRows: latest.read_rows,
            unread: latest.unread as SnagUnread[],
            writesBack: Boolean(listColumns?.success && listColumns.data.status),
          }
        : null,
      // The mapping offered for the next list: the latest imported list's (a mapping saved by an
      // import that then failed is not offered), else the latest saved.
      mapping:
        latest?.snag_sheet_mapping && listColumns?.success
          ? {
              id: latest.snag_sheet_mapping.id,
              sheetName: latest.snag_sheet_mapping.sheet_name,
              headerRow: latest.snag_sheet_mapping.header_row,
              columns: listColumns.data,
            }
          : mapping,
    };
  });

const formData = (data: unknown) => {
  if (!(data instanceof FormData)) throw new Error("Expected form data");
  return data;
};

/** The sheets of a workbook a person is about to import, to map its columns. */
export const previewSnagSheetFn = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; sheets: SheetPreview[] } | { ok: false; error: UploadErrorCode }> => {
      const { supabase } = await requireUser();
      const upload = await readUpload(data);
      if (upload.error !== null) return { ok: false, error: upload.error };
      const allowed = await supabase.rpc("snag_may_import", { p_project_id: upload.projectId });
      if (allowed.error && allowed.error.code !== "42501") throw new Error(allowed.error.message);
      if (allowed.data !== true) return { ok: false, error: "forbidden" };
      try {
        return { ok: true, sheets: await previewSheets(upload.bytes) };
      } catch (error) {
        if (error instanceof ImportError) return { ok: false, error: error.code };
        throw error;
      }
    },
  );

/**
 * Imports a snag sheet with the mapping the person confirmed (import.server.ts): read on the
 * server with no model, stored under its digest, recorded and counted by the database.
 */
export const importSnagListFn = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }): Promise<SnagImportResult> => {
    const { supabase } = await requireUser();
    let raw: unknown;
    try {
      raw = JSON.parse(String(data.get("mapping") ?? "{}"));
    } catch {
      return { ok: false, error: "invalid" };
    }
    const parsed = snagMappingSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, error: "invalid" };
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false, error: upload.error };
    return importSnagList(supabase, upload.projectId, upload.file.name, upload.bytes, parsed.data);
  });

export const assignSnagFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      snagId: z.uuid(),
      workPackageId: z.uuid().nullable(),
      assigneeId: z.uuid().nullable(),
      dueOn: z.iso.date().nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("assign_snag", {
      p_snag_id: data.snagId,
      p_work_package_id: data.workPackageId ?? undefined,
      p_assignee_id: data.assigneeId ?? undefined,
      p_due_on: data.dueOn ?? undefined,
    });
    return outcome(error);
  });

export const recordSnagStateFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      snagId: z.uuid(),
      state: z.enum(SNAG_STATES).exclude(["open"]),
      statedOn: z.iso.date(),
      note: z.string().trim().max(2000).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_snag_state", {
      p_snag_id: data.snagId,
      p_state: data.state,
      p_stated_on: data.statedOn,
      p_note: data.note || undefined,
    });
    return outcome(error);
  });

/** The stored sheet of a list with the recorded states written in, as base64 for the browser. */
export const writeBackSnagsFn = createServerFn({ method: "POST" })
  .validator(z.object({ listId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const locale = negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));
    const result = await writeBackSnagSheet(supabase, data.listId, locale);
    if (!result.ok) return result;
    const { bytes, ...rest } = result;
    return { ...rest, base64: Buffer.from(bytes).toString("base64") };
  });
