// The database side of the datasheet comparison (R22): reads what compare.ts needs with the
// caller's client, so that RLS bounds it, and records the result through
// record_datasheet_comparison, which checks every citation again.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import type { ModelClient } from "../llm";
import { compareDatasheet, type RegisterRequirement, selectRequirements } from "./compare";
import { DATASHEET_PROMPT_VERSION } from "./prompt";

type Db = SupabaseClient<Database>;

const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error || r.data === null || r.data === undefined)
    throw new Error(r.error?.message ?? "no data");
  return r.data;
};

// PostgREST returns at most a page of rows: every read below goes page by page.
const PAGE = 1000;
async function readAll<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const rows = must(await page(from, from + PAGE - 1));
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

/** The register of the project as the caller reads it, each requirement with its decisions. */
async function readRegister(db: Db, projectId: string): Promise<RegisterRequirement[]> {
  const [requirements, versions] = await Promise.all([
    readAll((from, to) =>
      db
        .from("requirement")
        .select("id, work_package_id")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
    readAll((from, to) =>
      db
        .from("requirement_version")
        .select(
          "id, requirement_id, status, text, passage, fragment_id, quantity_kind, comparator, threshold, unit, tolerance",
        )
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
  ]);
  const fragmentIds = [...new Set(versions.flatMap((v) => (v.fragment_id ? [v.fragment_id] : [])))];
  const fragments = [];
  // A few hundred ids per request keep the URL short.
  for (let i = 0; i < fragmentIds.length; i += 200)
    fragments.push(
      ...must(
        await db
          .from("fragment")
          .select("id, document_id, phase")
          .in("id", fragmentIds.slice(i, i + 200)),
      ),
    );
  // Only a fragment of a contract piece: a change order is not in the baseline before R35.
  const documentOf = new Map(
    fragments.filter((f) => f.phase === "contract").map((f) => [f.id, f.document_id]),
  );
  const byRequirement = new Map<string, typeof versions>();
  for (const v of versions)
    byRequirement.set(v.requirement_id, [...(byRequirement.get(v.requirement_id) ?? []), v]);
  return requirements.map((r) => ({
    id: r.id,
    workPackageId: r.work_package_id,
    versions: (byRequirement.get(r.id) ?? []).map((v) => ({
      id: v.id,
      status: v.status,
      text: v.text,
      passage: v.passage,
      documentId: (v.fragment_id && documentOf.get(v.fragment_id)) || null,
      quantity:
        v.quantity_kind && v.comparator && v.threshold && v.unit
          ? {
              kind: v.quantity_kind,
              comparator: v.comparator,
              threshold: v.threshold,
              unit: v.unit,
              tolerance: v.tolerance,
            }
          : null,
    })),
  }));
}

export class NotADatasheet extends Error {}

/** Compares one datasheet of the register with the baseline in force and records the result. */
export async function runComparison(db: Db, model: ModelClient, documentId: string) {
  const { data: document, error } = await db
    .from("document")
    .select("id, project_id, language, register_entry_id")
    .eq("id", documentId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const { data: entry, error: entryError } = await db
    .from("register_entry")
    .select("id, kind, work_package_id")
    .eq("id", document?.register_entry_id ?? "00000000-0000-0000-0000-000000000000")
    .maybeSingle();
  if (entryError) throw new Error(entryError.message);
  if (!document || !entry || entry.kind !== "datasheet") throw new NotADatasheet(documentId);

  const [fragments, baseline, register] = await Promise.all([
    readAll((from, to) =>
      db
        .from("fragment")
        .select("id, text")
        .eq("document_id", documentId)
        .order("ordinal")
        .range(from, to),
    ),
    db.rpc("baseline_in_force", { p_project_id: document.project_id }),
    readRegister(db, document.project_id),
  ]);
  const text = fragments;
  const requirements = selectRequirements(register, {
    inBaseline: new Set(must(baseline).map((b) => b.document_id)),
    workPackageId: entry.work_package_id,
    datasheetText: text.map((f) => f.text).join("\n"),
  });
  const result = await compareDatasheet(model, {
    language: document.language,
    fragments: text,
    requirements,
  });
  const recorded = await db.rpc("record_datasheet_comparison", {
    p_document_id: documentId,
    p_outcome: result.outcome,
    p_requirement_count: requirements.length,
    p_removed: result.removed,
    p_model: model.model,
    p_prompt_version: DATASHEET_PROMPT_VERSION,
    p_rows: result.rows.map((r) => ({
      kind: r.kind,
      fragment_id: r.characteristic?.fragmentId ?? null,
      passage: r.characteristic?.passage ?? null,
      value: r.characteristic?.value ?? null,
      unit: r.characteristic?.unit ?? null,
      requirement_version_id: r.requirement?.versionId ?? null,
      requirement_passage: r.requirement?.passage ?? null,
      flag: r.flag,
    })),
  });
  return { error: recorded.error, outcome: result.outcome, rows: result.rows.length };
}

/** Whether a work package is of smoke control, a fire safety trade (R28). */
export async function smokePackages(db: Db, projectId: string): Promise<Set<string>> {
  const packages = must(
    await db.from("work_package").select("id, trade").eq("project_id", projectId),
  );
  return new Set(packages.filter((p) => p.trade === "smoke_control").map((p) => p.id));
}

/**
 * A person turns a quantified pair into a check of the requirement on a deliverable (steps 20
 * and 23 of v2): the threshold rule, or its smoke control version in a smoke control package,
 * with the stated value as a proposed input citing its passage, for a person to validate.
 */
export async function pairToCheck(
  db: Db,
  rowId: string,
  deliverableId: string,
  objectLabel: string,
) {
  const { data: row, error } = await db
    .from("datasheet_row")
    .select("kind, requirement_id, fragment_id, passage, value, unit, comparison_id")
    .eq("id", rowId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (row?.kind !== "pair" || !row.value || !row.unit || !row.requirement_id)
    return { error: { code: "AR001" } };
  const comparison = must(
    await db
      .from("datasheet_comparison")
      .select("project_id, work_package_id")
      .eq("id", row.comparison_id)
      .single(),
  );
  const smoke = await smokePackages(db, comparison.project_id);
  const created = await db.rpc("create_check", {
    p_deliverable_id: deliverableId,
    p_requirement_id: row.requirement_id,
    p_rule:
      comparison.work_package_id && smoke.has(comparison.work_package_id)
        ? "smoke_threshold"
        : "threshold",
    p_object_label: objectLabel,
  });
  if (created.error) return { error: created.error };
  const input = await db.rpc("enter_check_input", {
    p_check_id: created.data,
    p_name: "value",
    p_value: row.value,
    p_unit: row.unit,
    p_source: "passage",
    p_fragment_id: row.fragment_id ?? undefined,
    p_passage: row.passage ?? undefined,
  });
  return { error: input.error, checkId: created.data };
}
