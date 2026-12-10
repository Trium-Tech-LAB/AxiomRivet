// R22: the datasheets of the register compared with the contract baseline in force.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { CallCapError, type ModelClient, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import { outcome, type ProjectRole } from "../workflow/workflow";
import { NotADatasheet, pairToCheck, runComparison } from "./compare.server";
import { readDatasheets } from "./view.server";

/** The roles that work on documents, as record_datasheet_comparison requires them. */
export const WRITERS: ProjectRole[] = ["producer", "change_manager", "checker", "approver"];

const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error) throw new Error(r.error.message);
  return (r.data ?? []) as NonNullable<T>;
};

export const getDatasheets = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), documentId: z.uuid().optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return readDatasheets(supabase, data);
  });

/**
 * R28: a person of ours marks a datasheet document (one index) as fire safety equipment (true), as not (false), or
 * gives it back to the automatic reading of damper terms (null). The database checks the role
 * and the scope; an external party marks nothing.
 */
export const markFireSafety = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid(), equipment: z.boolean().nullable() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_fire_safety_equipment", {
      p_document_id: data.documentId,
      // null gives the entry back to the automatic reading.
      p_equipment: data.equipment as boolean,
    });
    return outcome(error);
  });

export const runDatasheetComparison = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    // The role first: a refused caller spends no model call.
    const { data: document } = await supabase
      .from("document")
      .select("project_id")
      .eq("id", data.documentId)
      .maybeSingle();
    const roles = document
      ? must(await supabase.rpc("my_roles", { p_project_id: document.project_id }))
      : [];
    if (!roles.some((r) => (WRITERS as string[]).includes(r)))
      return { ok: false as const, error: "forbidden" as const };
    let model: ModelClient;
    try {
      model = await resolveModel("datasheet_comparison");
    } catch (error) {
      if (error instanceof NoProviderError)
        return { ok: false as const, error: "noProvider" as const };
      throw error;
    }
    try {
      return outcome((await runComparison(supabase, model, data.documentId)).error);
    } catch (error) {
      if (error instanceof CallCapError) return { ok: false as const, error: "callCap" as const };
      if (error instanceof NotADatasheet) return { ok: false as const, error: "invalid" as const };
      throw error;
    }
  });

export const makeCheckFromPair = createServerFn({ method: "POST" })
  .validator(
    z.object({
      rowId: z.uuid(),
      deliverableId: z.uuid(),
      objectLabel: z.string().trim().min(1).max(200),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const result = await pairToCheck(supabase, data.rowId, data.deliverableId, data.objectLabel);
    // The smoke control guard (check_violation): the requirement already has checks with the other
    // kind of rule, so a fire safety pair and an ordinary one cannot share it (review S4).
    if (result.error?.code === "23514")
      return { ok: false as const, error: "smokeRuleConflict" as const };
    return outcome(result.error);
  });
