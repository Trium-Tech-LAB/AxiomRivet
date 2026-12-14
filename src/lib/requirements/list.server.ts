import type { SupabaseClient } from "@supabase/supabase-js";
import { REQUIREMENT_PHASES } from "../contract/kinds";
import type { Database } from "../database.types";
import { heldPassage, readFragments } from "../reference/held";
import type { Kind as RegisterKind } from "../register/calibration";
import { all, allIn } from "../tags/tags.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import type { RequirementRow } from "./requirements";

/**
 * The requirements screen's read (listRequirements), with the caller's own client: the screen and
 * the API (R120) read the same rows through the same rights. `asOf` reads them as of a date.
 */
export async function readRequirements(
  supabase: SupabaseClient<Database>,
  projectId: string,
  asOf?: string,
) {
  const [fragments, current, refusedScans, validated, clauses, packages, orders, statuses] =
    await Promise.all([
      // Paged: PostgREST returns at most max_rows per request.
      all((from, to) =>
        supabase
          .from("fragment")
          .select(
            "id, text, article, page, sheet, row_number, section_path, document_id, ordinal, split_from, document(file_name, piece_kind, piece_kind_label)",
          )
          .eq("project_id", projectId)
          .in("phase", REQUIREMENT_PHASES)
          .order("document_id")
          .order("ordinal")
          .order("part")
          .order("id")
          .range(from, to),
      ).then((data) => ({ data, error: null })),
      // Read as of a date: the latest row of each requirement inserted by then.
      all((from, to) =>
        (asOf
          ? supabase.rpc("requirements_as_of", { p_project_id: projectId, p_as_of: asOf })
          : supabase.from("current_requirement").select("*").eq("project_id", projectId)
        )
          .order("id")
          .range(from, to),
      ).then((data) => ({ data, error: null })),
      all((from, to) =>
        supabase
          .from("requirement_scan")
          .select("fragment_id")
          .eq("project_id", projectId)
          .eq("outcome", "citation")
          .order("fragment_id")
          .order("prompt_version")
          .range(from, to),
      ).then((data) => ({ data, error: null })),
      validatedFeatures(supabase),
      all((from, to) =>
        supabase
          .from("reference_clause")
          .select("id, clause, document(reference_code)")
          .eq("project_id", projectId)
          .order("id")
          .range(from, to),
      ).then((data) => ({ data, error: null })),
      supabase.from("work_package").select("id, trade").eq("project_id", projectId),
      supabase.from("change_order").select("document_id, number").eq("project_id", projectId),
      supabase
        .from("change_order_status_entry")
        .select("document_id, status, effective_on")
        .eq("project_id", projectId)
        // Statuses as recorded at the reading time, like the versions.
        .lte("recorded_at", asOf ?? new Date().toISOString())
        .order("seq"),
    ]);
  if (packages.error) throw new Error(packages.error.message);
  if (orders.error) throw new Error(orders.error.message);
  if (statuses.error) throw new Error(statuses.error.message);
  // The latest status of each change order; in force when accepted from the reading day (UTC).
  const latest = new Map(statuses.data.map((e) => [e.document_id, e]));
  const today = (asOf ?? new Date().toISOString()).slice(0, 10);
  const changeOrderOf = new Map(
    orders.data.map((o) => {
      const e = latest.get(o.document_id);
      const inForce = e?.status === "accepted" && (e.effective_on ?? "") <= today;
      return [o.document_id, { number: o.number, inForce }];
    }),
  );
  const tradeOf = new Map(packages.data.map((w) => [w.id, w.trade]));
  const clauseOf = new Map(
    clauses.data.map((c) => [
      c.id,
      { reference: c.document.reference_code ?? "", clause: c.clause },
    ]),
  );
  const requirementIds = (current.data ?? []).map((v) => v.requirement_id as string);
  // By chunks of ids: a long `in` list travels in the URL.
  const owners = {
    data: await allIn(requirementIds, (chunk, from, to) =>
      supabase
        .from("requirement")
        .select("id, fragment_id, work_package_id")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
  };
  const classes = {
    data: await all((from, to) =>
      supabase
        .from("requirement_class")
        .select("requirement_version_id, required, scales")
        .eq("project_id", projectId)
        .order("requirement_version_id")
        .range(from, to),
    ),
  };
  const classOf = new Map(
    classes.data.map((k) => [
      k.requirement_version_id,
      { required: k.required, scales: k.scales as string[][] },
    ]),
  );
  const fragmentOf = new Map(owners.data.map((r) => [r.id, r.fragment_id]));
  const concernRows = await all((from, to) =>
    supabase
      .from("requirement_concern")
      .select("requirement_id, kinds")
      .eq("project_id", projectId)
      .order("seq", { ascending: false })
      .range(from, to),
  );
  const concernsOf = new Map<string, RegisterKind[]>();
  for (const c of concernRows)
    if (!concernsOf.has(c.requirement_id)) concernsOf.set(c.requirement_id, c.kinds);
  const tradesOf = new Map(
    owners.data.map((r) => {
      const own = r.work_package_id ? tradeOf.get(r.work_package_id) : undefined;
      return [r.id, own ? [own] : [...new Set(tradeOf.values())]];
    }),
  );
  // A passage whose fragment the caller does not read is not shown (a standard's outside
  // licensed_text, R17).
  const cited = await readFragments(
    supabase,
    (current.data ?? []).map((v) => v.fragment_id as string | null),
  );
  // Read today only: at a date, the versions listed are already those recorded by then.
  const appliesOf = new Map<string, RequirementRow["applies"]>();
  if (!asOf) {
    const other = await all((from, to) =>
      supabase
        .rpc("requirements_applying_another", { p_project_id: projectId })
        .order("requirement_id")
        .range(from, to),
    );
    const versions = await allIn(
      other.map((o) => o.version_id),
      (chunk, from, to) =>
        supabase
          .from("requirement_version")
          .select("id, requirement_id, status, comparator, threshold, unit, change_order_id")
          .in("id", chunk)
          .order("id")
          .range(from, to),
    );
    // A change order that applies while another decision is listed. (A change order listed
    // while not in force is already said beside it.)
    for (const v of versions) {
      if (!v.change_order_id) continue;
      appliesOf.set(v.requirement_id, {
        number: changeOrderOf.get(v.change_order_id)?.number ?? null,
        withdrawn: v.status === "withdrawn",
        value: v.threshold ? [v.threshold, v.unit].filter(Boolean).join(" ") : null,
      });
    }
  }
  const requirements: RequirementRow[] = (current.data ?? []).map((v) => ({
    applies: appliesOf.get(v.requirement_id as string) ?? null,
    requirementId: v.requirement_id as string,
    concerns: concernsOf.get(v.requirement_id as string) ?? null,
    fragmentId:
      (v.fragment_id as string | null) ?? fragmentOf.get(v.requirement_id as string) ?? null,
    clause: v.clause_id ? (clauseOf.get(v.clause_id) ?? null) : null,
    versionId: v.id as string,
    status: v.status as RequirementRow["status"],
    version: v.version,
    text: v.text as string,
    passage: heldPassage(cited, v.fragment_id as string | null, v.passage),
    quantityKind: v.quantity_kind,
    comparator: v.comparator,
    threshold: v.threshold,
    tolerance: v.tolerance,
    unit: v.unit,
    requiredClass: classOf.get(v.id as string) ?? null,
    trades: tradesOf.get(v.requirement_id as string) ?? [],
    changeOrder: v.change_order_id ? (changeOrderOf.get(v.change_order_id) ?? null) : null,
    origin: v.origin as RequirementRow["origin"],
    indicative:
      v.origin === "llm" &&
      featureIndicative(validated, "requirement_proposal", v.prompt_version as string | null),
    createdAt: v.created_at as string,
  }));
  // A fragment cut into parts (pnpm resplit) is listed by its parts, and itself only while a
  // requirement points at it: the parts follow it, so it sorts at its place.
  const cut = new Set(fragments.data.flatMap((f) => (f.split_from ? [f.split_from] : [])));
  const pointed = new Set(requirements.map((r) => r.fragmentId));
  const listed = fragments.data.filter((f) => !cut.has(f.id) || pointed.has(f.id));
  const order = new Map(listed.map((f, i) => [f.id, i]));
  requirements.sort(
    (a, b) =>
      (order.get(a.fragmentId ?? "") ?? order.size) -
        (order.get(b.fragmentId ?? "") ?? order.size) || a.createdAt.localeCompare(b.createdAt),
  );
  const count = (s: RequirementRow["status"]) => requirements.filter((r) => r.status === s).length;
  return {
    fragments: listed.map((f) => ({
      id: f.id,
      text: f.text,
      article: f.article,
      page: f.page,
      sheet: f.sheet,
      row_number: f.row_number,
      sectionPath: f.section_path,
      piece: f.document,
    })),
    requirements,
    refusedFragmentIds: refusedScans.data.map((r) => r.fragment_id),
    counts: {
      proposed: count("proposed"),
      validated: count("validated"),
      rejected: count("rejected"),
      withdrawn: count("withdrawn"),
    },
  };
}
