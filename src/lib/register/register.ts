import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale, translate } from "@/i18n";
import { commentSourceSchema } from "../comments/import.server";
import { executionSchema, recordIndexWithFile } from "../execution/import.server";
import { ImportError } from "../import-error";
import { readWaitingEntries } from "../pm-questions/pm-questions.server";
import { readUpload } from "../specification/import.server";
import { requireUser } from "../supabase.server";
import { outcome, type ProjectRole } from "../workflow/workflow";
import { parisToday, STATUSES } from "./rank";
import {
  exportRegister,
  importIndexReturn,
  importRegisterList,
  listMappingSchema,
  readCalibration,
  readEntry,
  readRegister,
} from "./register.server";
import { sortReturnInBackground } from "./sort.server";

export type { IndexReturnResult, ListSkip } from "./register.server";

const today = () => parisToday();
const formData = (data: unknown) => {
  if (!(data instanceof FormData)) throw new Error("Expected form data");
  return data;
};

export const getRegister = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), entryId: z.uuid().optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const calibrationRead = readCalibration(supabase, data.projectId);
    const [rows, packages, roles, codes, entry, assigned, sent, parties, calibration, level] =
      await Promise.all([
        readRegister(supabase, data.projectId, calibrationRead),
        supabase
          .from("work_package")
          .select("id, code, trade")
          .eq("project_id", data.projectId)
          .order("code"),
        supabase.rpc("my_roles", { p_project_id: data.projectId }),
        supabase
          .from("review_code_meaning")
          .select("code, meaning")
          .eq("project_id", data.projectId)
          .order("seq"),
        data.entryId ? readEntry(supabase, data.entryId, calibrationRead) : null,
        supabase
          .from("register_entry_party")
          .select("entry_id, party(kind, name)")
          .eq("project_id", data.projectId)
          .order("seq"),
        supabase
          .from("rework_package")
          .select("entry_id, return_document_id")
          .eq("project_id", data.projectId),
        supabase
          .from("party")
          .select("id, kind, name")
          .eq("project_id", data.projectId)
          .order("created_at"),
        calibrationRead,
        supabase.rpc("access_level", { p_project_id: data.projectId }),
      ]);
    const internalAccount = level.data === "full" || level.data === "limited";
    // R94: entries waiting for an answer of the project manager, derived from the rows (ours only).
    const waiting = internalAccount
      ? await readWaitingEntries(supabase, data.projectId)
      : new Set();
    for (const r of [packages, roles, codes, assigned, sent, parties, level])
      if (r.error) throw new Error(r.error.message);
    // R12: the design office producing each entry (latest assignment), and whether the remarks to
    // rework of its last return are sent to it.
    const officeOf = new Map<string, string | null>();
    for (const a of assigned.data ?? [])
      officeOf.set(a.entry_id, a.party?.kind === "internal" ? null : (a.party?.name ?? null));
    // A package is the one of an entry: one file may be the return of several entries.
    const sentReturns = new Set(
      (sent.data ?? []).map((p) => `${p.entry_id}|${p.return_document_id}`),
    );
    const offices = Object.fromEntries(
      rows
        .filter((r) => officeOf.get(r.entryId))
        .map((r) => [
          r.entryId,
          {
            name: officeOf.get(r.entryId) ?? "",
            toSend:
              r.step === "drafting" &&
              r.nextIndex &&
              !sentReturns.has(`${r.entryId}|${r.returnDocumentId ?? ""}`),
          },
        ]),
    );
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
      offices,
      calibration,
      fullAccess: level.data === "full",
      // R39 panels: internal accounts only (an external office reads none of it).
      internal: internalAccount,
      waitingForAnswer: rows.filter((r) => waiting.has(r.entryId)).map((r) => r.entryId),
      parties: (parties.data ?? []).map((p) => ({
        id: p.id,
        name: p.kind === "internal" ? null : p.name,
      })),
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

/** Enters the code of a return that came without one, or with one the project does not map. */
export const recordReturnCode = createServerFn({ method: "POST" })
  .validator(z.object({ entryId: z.uuid(), code: z.string().trim().min(1).max(50) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_return_code", {
      p_entry_id: data.entryId,
      p_code: data.code.normalize("NFC"),
    });
    return outcome(error);
  });

export const recordIndexEvent = createServerFn({ method: "POST" })
  .validator(
    z.object({
      entryId: z.uuid(),
      // A return goes through returnIndex (R12), with our remarks.
      kind: z.enum(["drafted", "verified", "approved", "deposited"]),
      index: z.string().trim().max(50).optional(),
      occurredOn: z.iso.date().optional(),
      reason: z.string().trim().max(2000).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    // Maintainer's decision (2026-12-07, "Exiger le fichier"): the index of a calculation note is
    // recorded with its file (recordIndexWithFileFn), never without it.
    if (data.kind === "drafted") {
      const entry = await supabase
        .from("register_entry")
        .select("kind")
        .eq("id", data.entryId)
        .maybeSingle();
      if (entry.error) throw new Error(entry.error.message);
      if (entry.data?.kind === "calculation_note")
        return { ok: false as const, error: "noteFileRequired" as const };
    }
    const { error } = await supabase.rpc("record_index_event", {
      p_entry_id: data.entryId,
      p_kind: data.kind,
      p_index: data.index,
      p_occurred_on: data.occurredOn,
      p_reason: data.reason,
    });
    return outcome(error);
  });

/**
 * An in-house design office records its index with its file: the file is checked and read
 * before the index is recorded, then imported as the index's execution document (R15).
 */
export const recordIndexWithFileFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error("Expected form data");
    return data;
  })
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const options = executionSchema.parse(JSON.parse(String(data.get("options") ?? "{}")));
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false as const, error: upload.error as string };
    return recordIndexWithFile(
      supabase,
      upload.projectId,
      { name: upload.file.name, type: upload.file.type, bytes: upload.bytes },
      options,
      async () => {
        const { error } = await supabase.rpc("record_index_event", {
          p_entry_id: options.entryId,
          p_kind: "drafted",
          p_index: options.index,
        });
        return outcome(error);
      },
    );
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

/** R12: the party that produces an entry, ours or a design office's (R11 assignment). */
export const assignEntry = createServerFn({ method: "POST" })
  .validator(z.object({ entryId: z.uuid(), partyId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("assign_register_entry", {
      p_entry_id: data.entryId,
      p_party_id: data.partyId,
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
    const imported = await importIndexReturn(
      supabase,
      upload.projectId,
      entryId,
      { name: upload.file.name, type: upload.file.type, bytes: upload.bytes },
      source,
      code.success ? code.data : null,
      returnedOn.success ? returnedOn.data : today(),
    );
    if (imported.ok) await sortReturnInBackground(supabase, upload.projectId, imported.documentId);
    return imported;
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
