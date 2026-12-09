import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { heldPassage, readFragments } from "../reference/held";
import { THRESHOLD_PATTERN } from "../requirements/values";
import { serviceClient } from "../service.server";
import { requireUser } from "../supabase.server";
import { isFireSafetyRule, RULES, resultView, ruleInputs } from "./rules";
import { runCheck } from "./run.server";

/** Maps a database refusal to a code the screen translates. */
function refusal(code: string | undefined) {
  if (code === "AR001") return "notValidated" as const;
  if (code === "AR002") return "markSeparation" as const;
  if (code === "AR003") return "stale" as const;
  if (code === "23514") return "invalid" as const;
  if (code === "42501") return "forbidden" as const;
  if (code === "AR040") return "workPackage" as const;
  if (code === "AR041") return "emergencyLighting" as const;
  return null;
}

export const listChecks = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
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
      supabase
        .from("deliverable")
        .select("id, title, work_package_id, created_at")
        .eq("project_id", data.projectId)
        .order("created_at"),
      supabase
        .from("rule_check")
        .select("id, deliverable_id, requirement_id, rule, object_label, created_at")
        .eq("project_id", data.projectId)
        .not("deliverable_id", "is", null)
        .order("created_at"),
      supabase.from("current_check_input").select("*").eq("project_id", data.projectId),
      supabase
        .from("displayed_check_result")
        .select("*")
        .eq("project_id", data.projectId)
        .eq("is_current", true),
      supabase.from("requirement_decision").select("*").eq("project_id", data.projectId),
      supabase
        .from("fragment")
        .select("id, article, text")
        .eq("project_id", data.projectId)
        .order("document_id")
        .order("ordinal"),
      supabase.from("reference_clause").select("id, clause").eq("project_id", data.projectId),
      supabase
        .from("requirement_class")
        .select("requirement_version_id, required, scales")
        .eq("project_id", data.projectId),
      supabase
        .from("work_package")
        .select("id, code, name, trade")
        .eq("project_id", data.projectId)
        .order("code"),
      supabase.rpc("fire_safety_requirements", { p_project_id: data.projectId }),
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
    const requirementPackages = await supabase
      .from("requirement")
      .select("id, work_package_id")
      .eq("project_id", data.projectId);
    if (requirementPackages.error) throw new Error(requirementPackages.error.message);
    for (const r of requirementPackages.data) workPackageOf.set(r.id, r.work_package_id);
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
  });

export const createDeliverable = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      title: z.string().trim().min(1).max(200),
      workPackageId: z.uuid().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("create_deliverable", {
      p_project_id: data.projectId,
      p_title: data.title,
      ...(data.workPackageId && { p_work_package_id: data.workPackageId }),
    });
    return error
      ? { ok: false as const, error: refusal(error.code) ?? "invalid" }
      : { ok: true as const };
  });

export const createCheck = createServerFn({ method: "POST" })
  .validator(
    z.object({
      deliverableId: z.uuid(),
      requirementId: z.uuid(),
      rule: z.enum(RULES),
      objectLabel: z.string().trim().min(1).max(200),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("create_check", {
      p_deliverable_id: data.deliverableId,
      p_requirement_id: data.requirementId,
      p_rule: data.rule,
      p_object_label: data.objectLabel,
    });
    return error
      ? { ok: false as const, error: refusal(error.code) ?? "invalid" }
      : { ok: true as const };
  });

export const enterInput = createServerFn({ method: "POST" })
  .validator(
    z.object({
      checkId: z.uuid(),
      name: z.string().min(1).max(40),
      /** A temperature in degrees Celsius may be negative; the database checks it again. */
      value: z
        .string()
        .trim()
        .refine((v) => THRESHOLD_PATTERN.test(v.replace(/^[-\u2212]/, ""))),
      unit: z.string().trim().min(1).max(20),
      source: z.enum(["passage", "manual"]),
      fragmentId: z.uuid().optional(),
      passage: z.string().max(4000).optional(),
      note: z.string().trim().max(1000).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("enter_check_input", {
      p_check_id: data.checkId,
      p_name: data.name,
      p_value: data.value,
      p_unit: data.unit,
      p_source: data.source,
      ...(data.source === "passage" && {
        p_fragment_id: data.fragmentId,
        p_passage: data.passage?.normalize("NFC"),
      }),
      ...(data.note && { p_note: data.note }),
    });
    return error
      ? { ok: false as const, error: refusal(error.code) ?? "invalid" }
      : { ok: true as const };
  });

/** A label (a component of a stated class), with its source, proposed until validated. */
export const enterLabel = createServerFn({ method: "POST" })
  .validator(
    z.object({
      checkId: z.uuid(),
      name: z.string().regex(/^stated_class\.([1-9][0-9]?|100)$/),
      label: z.string().trim().min(1).max(40),
      source: z.enum(["passage", "manual"]),
      fragmentId: z.uuid().optional(),
      passage: z.string().max(4000).optional(),
      note: z.string().trim().max(1000).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("enter_check_label", {
      p_check_id: data.checkId,
      p_name: data.name,
      p_label: data.label,
      p_source: data.source,
      ...(data.source === "passage" && {
        p_fragment_id: data.fragmentId,
        p_passage: data.passage?.normalize("NFC"),
      }),
      ...(data.note && { p_note: data.note }),
    });
    return error
      ? { ok: false as const, error: refusal(error.code) ?? "invalid" }
      : { ok: true as const };
  });

export const decideInput = createServerFn({ method: "POST" })
  .validator(z.object({ inputId: z.uuid(), status: z.enum(["validated", "rejected"]) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("decide_check_input", {
      p_revises_id: data.inputId,
      p_status: data.status,
    });
    return error
      ? { ok: false as const, error: refusal(error.code) ?? "invalid" }
      : { ok: true as const };
  });

export const runCheckFn = createServerFn({ method: "POST" })
  .validator(z.object({ checkId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase, user } = await requireUser();
    const run = await runCheck(supabase, serviceClient(), user.id, data.checkId);
    return run.ok
      ? { ok: true as const }
      : { ok: false as const, error: refusal(run.code) ?? "invalid" };
  });

export const decideNotApplicable = createServerFn({ method: "POST" })
  .validator(z.object({ checkId: z.uuid(), reason: z.string().trim().min(1).max(2000) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("decide_not_applicable", {
      p_check_id: data.checkId,
      p_reason: data.reason,
    });
    return error
      ? { ok: false as const, error: refusal(error.code) ?? "invalid" }
      : { ok: true as const };
  });

/**
 * Audit lot 3: a person marks a requirement as a fire safety one (true), as not (false), or gives
 * it back to the reading of its terms (null).
 */
export const markRequirementFireSafety = createServerFn({ method: "POST" })
  .validator(
    z.object({
      requirementId: z.uuid(),
      fireSafety: z.boolean().nullable(),
      // Asked for a lift: saying it is not one, or taking back a person's "yes".
      reason: z.string().trim().max(2000).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_requirement_fire_safety", {
      p_requirement_id: data.requirementId,
      // The generated type leaves out null, which the function takes: back to the terms.
      p_fire_safety: data.fireSafety as boolean,
      p_reason: data.reason || undefined,
    });
    return error
      ? { ok: false as const, error: refusal(error.code) ?? "invalid" }
      : { ok: true as const };
  });

/** Checks and decisions of a project as they stood at a date, and the impact of each requirement. */
export const readAsOf = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), asOf: z.iso.datetime({ offset: true }).optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const at = data.asOf ?? new Date().toISOString();
    const [checks, decisions, requirementIds] = await Promise.all([
      supabase.rpc("checks_as_of", { p_project_id: data.projectId, p_as_of: at }),
      supabase.rpc("decisions_as_of", { p_project_id: data.projectId, p_as_of: at }),
      supabase.from("rule_check").select("requirement_id").eq("project_id", data.projectId),
    ]);
    for (const r of [checks, decisions, requirementIds])
      if (r.error) throw new Error(r.error.message);
    const impacts = await Promise.all(
      [...new Set((requirementIds.data ?? []).map((r) => r.requirement_id))].map(async (id) => {
        const impact = await supabase.rpc("change_impact", { p_requirement_id: id });
        if (impact.error) throw new Error(impact.error.message);
        return { requirementId: id, items: impact.data ?? [] };
      }),
    );
    return { at, checks: checks.data ?? [], decisions: decisions.data ?? [], impacts };
  });
