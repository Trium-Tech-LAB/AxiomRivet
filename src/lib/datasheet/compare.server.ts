// The database side of the datasheet comparison (R22): reads what compare.ts needs with the
// caller's client, so that RLS bounds it, and records the result through
// record_datasheet_comparison, which checks every citation again.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import type { ModelClient } from "../llm";
import { compareDatasheet, type RegisterRequirement, selectRequirements } from "./compare";
import { type FireSafetyReason, fireSafetyReason } from "./fire-safety";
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
export async function readRegister(db: Db, projectId: string): Promise<RegisterRequirement[]> {
  const [requirements, versions, decisions] = await Promise.all([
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
    // The decision that applies today, change orders in force included (R35).
    readAll((from, to) =>
      db
        .from("requirement_decision")
        .select("id, requirement_id")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
  ]);
  const decisionOf = new Map(decisions.map((d) => [d.requirement_id, d.id]));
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
  // Only a fragment of a contract piece or of a change order; whether it is in force is read
  // from the baseline in force.
  const documentOf = new Map(
    fragments
      .filter((f) => f.phase === "contract" || f.phase === "change_order")
      .map((f) => [f.id, f.document_id]),
  );
  const byRequirement = new Map<string, typeof versions>();
  for (const v of versions)
    byRequirement.set(v.requirement_id, [...(byRequirement.get(v.requirement_id) ?? []), v]);
  return requirements.map((r) => ({
    id: r.id,
    workPackageId: r.work_package_id,
    decisionId: decisionOf.get(r.id) ?? null,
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

/**
 * Compares one datasheet of the register with the baseline in force and records the result. With
 * `arrival` (R143), `db` is the server's client and the run records under its lease, as the
 * analysis on the design office's deposit, never as a person.
 */
export async function runComparison(
  db: Db,
  model: ModelClient,
  documentId: string,
  arrival?: { analysisId: string; token: string },
) {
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
  let inBaseline = must(baseline).map((b) => b.document_id);
  // On arrival, only the requirements resting on a piece the design office reads (maintainer,
  // 2026-12-16): its document is judged on what it reads, and it reads every difference.
  if (arrival) {
    const readable = await db.rpc("arrival_readable_documents", {
      p_analysis_id: arrival.analysisId,
      p_token: arrival.token,
      p_document_ids: inBaseline,
    });
    if (readable.error) throw new Error(readable.error.code);
    const ids = new Set(readable.data ?? []);
    inBaseline = inBaseline.filter((id) => ids.has(id));
  }
  const requirements = selectRequirements(register, {
    inBaseline: new Set(inBaseline),
    workPackageId: entry.work_package_id,
    datasheetText: text.map((f) => f.text).join("\n"),
  });
  const result = await compareDatasheet(model, {
    language: document.language,
    fragments: text,
    requirements,
  });
  const record = {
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
  };
  const recorded = arrival
    ? await db.rpc("record_arrival_datasheet_comparison", {
        p_analysis_id: arrival.analysisId,
        p_token: arrival.token,
        ...record,
      })
    : await db.rpc("record_datasheet_comparison", { p_document_id: documentId, ...record });
  return { error: recorded.error, outcome: result.outcome, rows: result.rows.length };
}

/**
 * The smoke control packages, a fire safety trade (R28), the sprinkler ones, another (R69), and the
 * low-current ones, where the bare "ECS" names a fire alarm panel (R62).
 */
async function packagesOf(db: Db, projectId: string) {
  const packages = must(
    await db.from("work_package").select("id, trade").eq("project_id", projectId),
  );
  const of = (trade: string) => new Set(packages.filter((p) => p.trade === trade).map((p) => p.id));
  return {
    smoke: of("smoke_control"),
    sprinkler: of("sprinkler"),
    lowCurrent: of("low_current"),
  };
}

export type FireSafety = {
  reason: FireSafetyReason | null;
  /** The latest person's marking of this datasheet document, if any. */
  marking: { equipment: boolean | null; author_id: string; created_at: string } | null;
};

/**
 * R28: whether each datasheet document follows the fire safety exception, and why. A document
 * this cannot read is left out of the map: callers read a missing one as fire safety (fail closed).
 */
export async function fireSafetyOf(
  db: Db,
  projectId: string,
  documentIds: string[],
): Promise<Map<string, FireSafety>> {
  if (documentIds.length === 0) return new Map();
  const [{ smoke, sprinkler, lowCurrent }, documents, fragments, markings] = await Promise.all([
    packagesOf(db, projectId),
    db.from("document").select("id, file_name, register_entry_id").in("id", documentIds),
    readAll((from, to) =>
      db
        .from("fragment")
        .select("document_id, text")
        .in("document_id", documentIds)
        .order("document_id")
        .order("ordinal")
        .range(from, to),
    ),
    readAll((from, to) =>
      db
        .from("datasheet_fire_safety")
        .select("document_id, equipment, author_id, created_at")
        .in("document_id", documentIds)
        .order("seq", { ascending: false })
        .range(from, to),
    ),
  ]);
  const entryIds = [...new Set(must(documents).flatMap((d) => d.register_entry_id ?? []))];
  const entries = must(
    await db.from("register_entry").select("id, title, work_package_id").in("id", entryIds),
  );
  const entryOf = new Map(entries.map((e) => [e.id, e]));
  const markingOf = new Map<string, FireSafety["marking"]>();
  for (const m of markings) if (!markingOf.has(m.document_id)) markingOf.set(m.document_id, m);
  const textOf = new Map<string, string[]>();
  for (const f of fragments)
    textOf.set(f.document_id, [...(textOf.get(f.document_id) ?? []), f.text]);
  return new Map(
    must(documents).map((d) => {
      const entry = d.register_entry_id ? entryOf.get(d.register_entry_id) : undefined;
      const marking = markingOf.get(d.id) ?? null;
      const reason = fireSafetyReason({
        workPackageId: entry?.work_package_id ?? null,
        smokePackages: smoke,
        sprinklerPackages: sprinkler,
        lowCurrentPackages: lowCurrent,
        marked: marking?.equipment ?? null,
        text: [entry?.title ?? "", d.file_name, ...(textOf.get(d.id) ?? [])].join("\n"),
      });
      return [d.id, { reason, marking }];
    }),
  );
}

/** Whether a document follows the fire safety exception; one this could not read does (fail closed). */
export const isFireSafety = (map: Map<string, FireSafety>, documentId: string) => {
  const read = map.get(documentId);
  return read ? read.reason !== null : true;
};

/**
 * A person turns a quantified pair into a check of the requirement on a deliverable (steps 20
 * and 23 of v2): the threshold rule, or its smoke control version for a fire safety datasheet,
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
      .select("project_id, document_id")
      .eq("id", row.comparison_id)
      .single(),
  );
  const fireSafety = await fireSafetyOf(db, comparison.project_id, [comparison.document_id]);
  const created = await db.rpc("create_check", {
    p_deliverable_id: deliverableId,
    p_requirement_id: row.requirement_id,
    p_rule: isFireSafety(fireSafety, comparison.document_id) ? "smoke_threshold" : "threshold",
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
