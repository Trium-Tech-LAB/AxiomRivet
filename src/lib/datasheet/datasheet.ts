// R22: the datasheets of the register compared with the contract baseline in force.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { CallCapError, type ModelClient, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import { outcome, type ProjectRole } from "../workflow/workflow";
import { NotADatasheet, pairToCheck, runComparison, smokePackages } from "./compare.server";

const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error) throw new Error(r.error.message);
  return (r.data ?? []) as NonNullable<T>;
};

export const getDatasheets = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), documentId: z.uuid().optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [roles, entries, validated, smoke, deliverables] = await Promise.all([
      supabase.rpc("my_roles", { p_project_id: data.projectId }),
      supabase
        .from("register_entry")
        .select("id, code, title, work_package_id")
        .eq("project_id", data.projectId)
        .eq("kind", "datasheet")
        .order("code"),
      validatedFeatures(supabase),
      smokePackages(supabase, data.projectId),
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
            .select("id, kind, passage, value, unit, requirement_passage, flag")
            .eq("comparison_id", comparison.id)
            .order("ordinal"),
        )
      : [];
    // R28: smoke control is fire safety; while the comparison is not validated, a value found
    // within its bound is not shown, only counted.
    const indicative = comparison
      ? featureIndicative(validated, "datasheet_comparison", comparison.prompt_version)
      : true;
    const fireSafety =
      indicative && !!comparison?.work_package_id && smoke.has(comparison.work_package_id);
    const shown = fireSafety ? rows.filter((r) => r.flag !== "within") : rows;
    return {
      roles: must(roles) as ProjectRole[],
      documents,
      document,
      // A check is made on a deliverable of the datasheet's work package.
      deliverables: must(deliverables).filter(
        (d) => d.work_package_id === (document?.entry.work_package_id ?? null),
      ),
      comparison: comparison
        ? { ...comparison, indicative, hidden: rows.length - shown.length, rows: shown }
        : null,
    };
  });

export const runDatasheetComparison = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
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
    return outcome(result.error);
  });
