import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { readChecklist, readEntryChecklist } from "./checklist.server";
import { readRecurring } from "./recurring.server";

type Refusal = "forbidden" | "refused" | "invalid" | "wrongStep";

const outcome = (error: { code?: string } | null) =>
  !error
    ? { ok: true as const }
    : {
        ok: false as const,
        error: (error.code === "42501"
          ? "forbidden"
          : error.code === "23514"
            ? "refused"
            : error.code === "AR005"
              ? "wrongStep"
              : "invalid") as Refusal,
      };

/** R37b: the recurring remarks of every project the caller reads. Internal accounts only. */
export const getRecurring = createServerFn({ method: "GET" })
  .validator(z.object({}).optional())
  .handler(async () => {
    const { supabase } = await requireUser();
    const external = await supabase.rpc("is_external_account");
    if (external.error) throw new Error(external.error.message);
    if (external.data !== false) return { internal: false as const };
    const [recurring, checklist] = await Promise.all([
      readRecurring(supabase),
      readChecklist(supabase),
    ]);
    return { internal: true as const, ...recurring, checklist };
  });

const ids = z.array(z.uuid()).min(1).max(500);

export const assignThemeFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      themeId: z.uuid().nullable(),
      name: z.string().trim().max(200).nullable(),
      commentIds: ids,
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("assign_remark_theme", {
      p_theme_id: data.themeId as string,
      p_name: data.name as string,
      p_comment_ids: data.commentIds,
    });
    return outcome(error);
  });

export const unassignThemeFn = createServerFn({ method: "POST" })
  .validator(z.object({ commentIds: ids }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("unassign_remark_theme", {
      p_comment_ids: data.commentIds,
    });
    return outcome(error);
  });

export const renameThemeFn = createServerFn({ method: "POST" })
  .validator(z.object({ themeId: z.uuid(), name: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("rename_remark_theme", {
      p_theme_id: data.themeId,
      p_name: data.name,
    });
    return outcome(error);
  });

export const setProjectManagerFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), label: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_project_manager", {
      p_project_id: data.projectId,
      p_label: data.label,
    });
    return outcome(error);
  });

const trades = ["hvac", "smoke_control"] as const;
const entryKinds = [
  "drawing",
  "calculation_note",
  "datasheet",
  "method_statement",
  "other",
] as const;

export const createChecklistItemFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      themeId: z.uuid(),
      text: z.string().trim().min(1).max(500),
      trade: z.enum(trades).nullable(),
      entryKind: z.enum(entryKinds).nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("create_checklist_item", {
      p_theme_id: data.themeId,
      p_text: data.text,
      ...(data.trade && { p_trade: data.trade }),
      ...(data.entryKind && { p_entry_kind: data.entryKind }),
    });
    return outcome(error);
  });

export const setChecklistItemActiveFn = createServerFn({ method: "POST" })
  .validator(z.object({ itemId: z.uuid(), active: z.boolean() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_checklist_item_active", {
      p_item_id: data.itemId,
      p_active: data.active,
    });
    return outcome(error);
  });

export const getEntryChecklist = createServerFn({ method: "GET" })
  .validator(z.object({ entryId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return readEntryChecklist(supabase, data.entryId);
  });

export const markChecklistItemFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      entryId: z.uuid(),
      itemId: z.uuid(),
      mark: z.enum(["handled", "not_applicable", "cleared"]),
      note: z.string().trim().max(2000).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("mark_checklist_item", {
      p_entry_id: data.entryId,
      p_item_id: data.itemId,
      p_mark: data.mark,
      ...(data.note && { p_note: data.note }),
    });
    // Shown on the register, with its refusals.
    if (!error) return { ok: true as const };
    return {
      ok: false as const,
      error:
        error.code === "42501" ? "forbidden" : error.code === "AR005" ? "wrongStage" : "invalid",
    };
  });
