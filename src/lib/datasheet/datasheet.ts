// R22: the datasheets of the register compared with the contract baseline in force.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { CallCapError, type ModelClient, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import { outcome, type ProjectRole } from "../workflow/workflow";
import { displayedRows } from "./compare";
import {
  fireSafetyOf,
  isFireSafety,
  NotADatasheet,
  pairToCheck,
  runComparison,
} from "./compare.server";
import { emergencyLightingVersion } from "./fire-safety";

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
    const [roles, entries, validated, deliverables] = await Promise.all([
      supabase.rpc("my_roles", { p_project_id: data.projectId }),
      supabase
        .from("register_entry")
        .select("id, code, title, work_package_id")
        .eq("project_id", data.projectId)
        .eq("kind", "datasheet")
        .order("code"),
      validatedFeatures(supabase),
      supabase
        .from("deliverable")
        .select("id, title, work_package_id")
        .eq("project_id", data.projectId),
    ]);
    const entryOf = new Map(must(entries).map((e) => [e.id, e]));
    const documents = (
      entryOf.size === 0
        ? []
        : must(
            await supabase
              .from("document")
              .select("id, register_entry_id, index_label, file_name, imported_at")
              .eq("project_id", data.projectId)
              .eq("type", "execution_document")
              .in("register_entry_id", [...entryOf.keys()])
              .order("imported_at", { ascending: false }),
          )
    ).flatMap((d) => {
      const entry = d.register_entry_id ? entryOf.get(d.register_entry_id) : undefined;
      return entry ? [{ id: d.id, index: d.index_label, file: d.file_name, entry }] : [];
    });
    const document = documents.find((d) => d.id === data.documentId) ?? documents[0] ?? null;
    const comparison = document
      ? (
          await supabase
            .from("datasheet_comparison")
            .select(
              "id, outcome, work_package_id, requirement_count, removed, model, prompt_version, created_at",
            )
            .eq("document_id", document.id)
            .order("seq", { ascending: false })
            .limit(1)
        ).data?.[0]
      : undefined;
    const rows = comparison
      ? must(
          await supabase
            .from("datasheet_row")
            .select(
              "id, kind, passage, fragment_id, value, unit, requirement_id, requirement_version_id, requirement_passage, flag, requirement_version(fragment_id, text, passage, quantity_kind, unit)",
            )
            .eq("comparison_id", comparison.id)
            .order("ordinal"),
        )
      : [];
    // A row whose requirement has been decided again since the comparison is stale: its flag is
    // no longer shown, and the screen asks for a new comparison.
    const requirementIds = [...new Set(rows.flatMap((r) => r.requirement_id ?? []))];
    const decisions = requirementIds.length
      ? must(
          await supabase
            .from("requirement_decision")
            .select("id, status")
            .in("requirement_id", requirementIds),
        )
      : [];
    const inForce = new Set(decisions.filter((d) => d.status === "validated").map((d) => d.id));
    const indicative = comparison
      ? featureIndicative(validated, "datasheet_comparison", comparison.prompt_version)
      : true;
    // R28: a value within its bound in a fire safety datasheet (a smoke control package, or a fire
    // or smoke damper in any package) is counted, not shown. Read on the recorded flag, before
    // staleness clears it, so a stale row found within stays hidden.
    const read = document ? await fireSafetyOf(supabase, data.projectId, [document.id]) : null;
    const fireSafety = document && read ? (read.get(document.id) ?? null) : null;
    const fire = document && read ? isFireSafety(read, document.id) : false;
    // A fire safety datasheet's comparison is its own feature: only a validator with the fire
    // safety right lifts the exception, by validating datasheet_comparison_fire_safety (review M1).
    const shownIndicative = comparison
      ? fire
        ? featureIndicative(
            validated,
            "datasheet_comparison_fire_safety",
            comparison.prompt_version,
          )
        : indicative
      : true;
    const { shown, hidden } = displayedRows(rows, {
      indicative: shownIndicative,
      fireSafety: fire,
      fireSafetyRow: (r) =>
        r.requirement_version !== null && emergencyLightingVersion(r.requirement_version),
      fireSafetyIndicative: comparison
        ? featureIndicative(
            validated,
            "datasheet_comparison_fire_safety",
            comparison.prompt_version,
          )
        : true,
    });
    const current = shown.map((r) => {
      const stale = r.requirement_version_id !== null && !inForce.has(r.requirement_version_id);
      return { ...r, stale, flag: stale ? null : r.flag };
    });
    return {
      roles: must(roles) as ProjectRole[],
      documents,
      document,
      // A check is made on a deliverable of the datasheet's work package.
      deliverables: must(deliverables).filter(
        (d) => d.work_package_id === (document?.entry.work_package_id ?? null),
      ),
      comparison: comparison ? { ...comparison, indicative, hidden, rows: current } : null,
      // Fire safety statement (R27) and why this datasheet follows it (R28), as displayedRows reads
      // it; the marking a person recorded, if any.
      fireSafety: fireSafety
        ? {
            reason: fireSafety.reason,
            marking: fireSafety.marking
              ? { equipment: fireSafety.marking.equipment, at: fireSafety.marking.created_at }
              : null,
          }
        : null,
    };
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
