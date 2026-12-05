import { createServerFn } from "@tanstack/react-start";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { equipmentOverview } from "./equipment.server";

export type { EquipmentDrawing, EquipmentLine, EquipmentOverview } from "./equipment.server";

export type Refusal = "forbidden" | "rule" | "invalid" | "noPage";

/** A database refusal: 42501 the role or the scope, AR095 an equipment rule. */
const result = (error: { code?: string } | null) =>
  error
    ? {
        ok: false as const,
        error: (error.code === "42501"
          ? "forbidden"
          : error.code === "AR095"
            ? "rule"
            : "invalid") as Refusal,
      }
    : { ok: true as const };

export const getEquipment = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return equipmentOverview(supabase, data.projectId);
  });

/** A person writes a version of a line: by hand, or confirming a proposal with its source. */
export const recordLine = createServerFn({ method: "POST" })
  .validator(
    z.object({
      workPackageId: z.uuid(),
      tag: z.string().trim().min(1).max(30),
      designation: z.string().trim().min(1).max(500),
      datasheetEntryId: z.uuid().nullable(),
      origin: z.enum(["manual", "schedule", "dpgf", "note", "drawing"]),
      sourceId: z.uuid().nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_equipment_line", {
      p_work_package_id: data.workPackageId,
      p_tag: data.tag,
      p_designation: data.designation,
      p_datasheet_entry_id: data.datasheetEntryId ?? undefined,
      p_origin: data.origin,
      p_source_id: data.sourceId ?? undefined,
    });
    return result(error);
  });

/** A person places a tag by hand on a page of one index of a drawing. */
export const placeTag = createServerFn({ method: "POST" })
  .validator(
    z.object({
      equipmentId: z.uuid(),
      documentId: z.uuid(),
      page: z.number().int().min(1).max(2000),
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    // The page exists in the stored file, read with the account's own rights. A file pdf-lib
    // cannot parse (a malformed scan) is left to the database's bound: the viewer showed it.
    const { data: document } = await supabase
      .from("document")
      .select("storage_path")
      .eq("id", data.documentId)
      .maybeSingle();
    const file = document?.storage_path
      ? await supabase.storage.from("documents").download(document.storage_path)
      : null;
    if (!file?.data) return { ok: false as const, error: "forbidden" as Refusal };
    const pages = await PDFDocument.load(await file.data.arrayBuffer(), {
      ignoreEncryption: true,
      updateMetadata: false,
    }).then(
      (pdf) => pdf.getPageCount(),
      () => null,
    );
    if (pages !== null && data.page > pages)
      return { ok: false as const, error: "noPage" as Refusal };
    const { error } = await supabase.rpc("place_equipment_tag", {
      p_equipment_id: data.equipmentId,
      p_document_id: data.documentId,
      p_page: data.page,
      p_x: data.x,
      p_y: data.y,
    });
    return result(error);
  });

/** A person clears a "to update" flag: the line was updated, or needs no change. */
export const clearEquipmentFlag = createServerFn({ method: "POST" })
  .validator(
    z.object({
      flagId: z.uuid(),
      outcome: z.enum(["updated", "no_change"]),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("clear_equipment_flag", {
      p_flag_id: data.flagId,
      p_outcome: data.outcome,
    });
    return result(error);
  });
