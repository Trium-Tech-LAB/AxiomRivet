import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { heldPassage, readFragments } from "../reference/held";
import { all } from "../tags/tags.server";
import { isFireSafetyRule, resultView, ruleInputs } from "./rules";

/**
 * The checks screen's read (listChecks), with the caller's own client: the screen and the API
 * (R120) read the same rows through the same rights.
 */
export async function readChecks(supabase: SupabaseClient<Database>, projectId: string) {
  const [
    deliverables,
    checks,
    inputs,
    results,
    decisions,
    fragments,
    clauses,
    classes,
    packages,
    fireSafety,
  ] = await Promise.all([
    // Paged: PostgREST returns at most max_rows per request (a screen and the API's total alike).
    all((from, to) =>
      supabase
        .from("deliverable")
        .select("id, title, work_package_id, created_at")
        .eq("project_id", projectId)
        .order("created_at")
        .order("id")
        .range(from, to),
    ).then((data) => ({ data, error: null })),
    all((from, to) =>
      supabase
        .from("rule_check")
        .select("id, deliverable_id, requirement_id, rule, object_label, created_at")
        .eq("project_id", projectId)
        .not("deliverable_id", "is", null)
        .order("created_at")
        .order("id")
        .range(from, to),
    ).then((data) => ({ data, error: null })),
    all((from, to) =>
      supabase
        .from("current_check_input")
        .select("*")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ).then((data) => ({ data, error: null })),
    all((from, to) =>
      supabase
        .from("displayed_check_result")
        .select("*")
        .eq("project_id", projectId)
        .eq("is_current", true)
        .order("id")
        .range(from, to),
    ).then((data) => ({ data, error: null })),
    all((from, to) =>
      supabase
        .from("requirement_decision")
        .select("*")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ).then((data) => ({ data, error: null })),
    all((from, to) =>
      supabase
        // The passages to pick from: a fragment cut into parts (pnpm resplit) by its parts.
        .from("live_fragment")
        .select("id, article, text")
        .eq("project_id", projectId)
        .order("document_id")
        .order("ordinal")
        .order("part")
        .order("id")
        .range(from, to),
    ).then((data) => ({ data, error: null })),
    all((from, to) =>
      supabase
        .from("reference_clause")
        .select("id, clause")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ).then((data) => ({ data, error: null })),
    all((from, to) =>
      supabase
        .from("requirement_class")
        .select("requirement_version_id, required, scales")
        .eq("project_id", projectId)
        .order("requirement_version_id")
        .range(from, to),
    ).then((data) => ({ data, error: null })),
    supabase
      .from("work_package")
      .select("id, code, name, trade")
      .eq("project_id", projectId)
      .order("code"),
    all((from, to) =>
      supabase
        .rpc("fire_safety_requirements", { p_project_id: projectId })
        .order("requirement_id")
        .range(from, to),
    ).then((data) => ({ data, error: null })),
  ]);
  for (const r of [
    deliverables,
    checks,
    inputs,
    results,
    decisions,
    fragments,
    clauses,
    classes,
    packages,
    fireSafety,
  ])
    if (r.error) throw new Error(r.error.message);
  // Audit lot 3: fire safety is a matter of the requirement (its work package, a person's mark,
  // or the terms of its text), as the database reads it.
  const fireSafetyOf = new Map(
    (fireSafety.data ?? []).map((f) => [
      f.requirement_id,
      {
        reason: f.reason as "package" | "person" | "term" | null,
        marked: f.marked as boolean | null,
      },
    ]),
  );
  const classOf = new Map(
    (classes.data ?? []).map((k) => [
      k.requirement_version_id,
      { required: k.required, scales: k.scales as string[][] },
    ]),
  );
  // A requirement typed from a clause of a standard cites the clause, not a passage (R17).
  const clauseOf = new Map((clauses.data ?? []).map((c) => [c.id, c.clause]));
  const tradeOf = new Map((packages.data ?? []).map((w) => [w.id, w.trade]));
  const smokePackage = (id: string | null | undefined) =>
    !!id && tradeOf.get(id) === "smoke_control";
  // A sprinkler package is a fire safety one too (R64): its checks screen carries the statement
  // before any check is set up, as a smoke control package's does.
  const sprinklerPackage = (id: string | null | undefined) =>
    !!id && tradeOf.get(id) === "sprinkler";
  // A sprinkler or low-current package takes only fire safety rules (review of 1.5): the
  // database runs a general rule there under its fire safety alias.
  const fireSafetyTrade = (id: string | null | undefined) => {
    const trade = id ? tradeOf.get(id) : undefined;
    return trade === "sprinkler" || trade === "low_current" ? trade : null;
  };
  // The fragments cited, read as the caller: a passage whose fragment is not read is not shown
  // (a standard's outside licensed_text, R17), however many fragments the project holds.
  const fragmentOf = await readFragments(supabase, [
    ...(decisions.data ?? []).map((d) => d.fragment_id),
    ...(inputs.data ?? []).map((i) => i.fragment_id),
  ]);
  const decisionOf = new Map((decisions.data ?? []).map((d) => [d.requirement_id as string, d]));
  const requirementView = (requirementId: string) => {
    const d = decisionOf.get(requirementId);
    if (!d) return null;
    if (d.status !== "validated") return null;
    const fragment = d.fragment_id ? fragmentOf.get(d.fragment_id) : undefined;
    return {
      id: requirementId,
      versionId: d.id as string,
      version: d.version as number,
      text: d.text as string,
      passage: heldPassage(fragmentOf, d.fragment_id, d.passage),
      fragmentId: d.fragment_id,
      article: fragment?.article ?? (d.clause_id ? (clauseOf.get(d.clause_id) ?? null) : null),
      quantityKind: d.quantity_kind,
      comparator: d.comparator,
      threshold: d.threshold,
      tolerance: d.tolerance,
      unit: d.unit,
      requiredClass: classOf.get(d.id as string) ?? null,
      smokeControl: false,
      /** Why it is a fire safety requirement (null: it is not), and a person's current mark. */
      fireSafety: fireSafetyOf.get(requirementId) ?? { reason: null, marked: null },
    };
  };
  const workPackageOf = new Map<string, string | null>();
  for (const d of decisions.data ?? []) workPackageOf.set(d.requirement_id as string, null);
  const requirementPackages = await all((from, to) =>
    supabase
      .from("requirement")
      .select("id, work_package_id")
      .eq("project_id", projectId)
      .order("id")
      .range(from, to),
  );
  for (const r of requirementPackages) workPackageOf.set(r.id, r.work_package_id);
  return {
    deliverables: (deliverables.data ?? []).map((d) => ({
      id: d.id,
      title: d.title,
      /** A smoke control work package: its checks use smoke control rules only. */
      smokeControl: smokePackage(d.work_package_id),
      /** A sprinkler work package: the fire safety statement stands on its screen (R64). */
      fireSafetyPackage:
        smokePackage(d.work_package_id) ||
        sprinklerPackage(d.work_package_id) ||
        fireSafetyTrade(d.work_package_id) !== null,
      /** Sprinkler or low current: its own rules and the fire safety versions of the others. */
      fireSafetyTrade: fireSafetyTrade(d.work_package_id),
      checks: (checks.data ?? [])
        .filter((c) => c.deliverable_id === d.id)
        .map((c) => {
          const result = (results.data ?? []).find((r) => r.check_id === c.id);
          return {
            id: c.id,
            rule: c.rule,
            objectLabel: c.object_label ?? "",
            /**
             * A fire safety rule, or a fire safety requirement whose check was set up before it
             * was one: possible gaps only until validated.
             */
            fireSafetyRule:
              isFireSafetyRule(c.rule) ||
              (result !== undefined && isFireSafetyRule(result.rule)) ||
              (fireSafetyOf.get(c.requirement_id)?.reason ?? null) !== null,
            requirement: requirementView(c.requirement_id),
            spec: ruleInputs(c.rule),
            inputs: (inputs.data ?? [])
              .filter((i) => i.check_id === c.id)
              .map((i) => ({
                id: i.id as string,
                name: i.name as string,
                value: i.value,
                unit: i.unit,
                label: i.label,
                status: i.status as "proposed" | "validated" | "rejected",
                source: i.source as "passage" | "drawing_zone" | "manual",
                passage: heldPassage(fragmentOf, i.fragment_id, i.passage),
                fragmentId: i.fragment_id,
                documentId: i.document_id,
                rect: i.rect as number[] | null,
                article: i.fragment_id ? (fragmentOf.get(i.fragment_id)?.article ?? null) : null,
                page: i.page,
                note: i.note,
              })),
            result: result ? resultView(result) : null,
          };
        }),
    })),
    requirements: (decisions.data ?? [])
      .filter((d) => d.status === "validated" && (d.quantity_kind || classOf.has(d.id as string)))
      .map((d) => requirementView(d.requirement_id as string))
      .filter((r) => r !== null)
      .map((r) => ({ ...r, smokeControl: smokePackage(workPackageOf.get(r.id)) })),
    workPackages: (packages.data ?? []).map((w) => ({
      id: w.id,
      code: w.code,
      name: w.name,
      trade: w.trade,
    })),
    fragments: (fragments.data ?? []).map((f) => ({
      id: f.id,
      article: f.article,
      text: f.text,
    })),
  };
}
