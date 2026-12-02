import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { serviceClient } from "../service.server";
import { requireUser } from "../supabase.server";
import { RULE_INPUTS, RULES } from "./rules";
import { runCheck } from "./run.server";

const DECIMAL = /^[0-9]{1,12}([.,][0-9]{1,12})?$/;

/** Maps a database refusal to a code the screen translates. */
function refusal(code: string | undefined) {
  if (code === "AR001") return "notValidated" as const;
  if (code === "AR003") return "stale" as const;
  if (code === "23514") return "invalid" as const;
  if (code === "42501") return "forbidden" as const;
  return null;
}

export const listChecks = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [deliverables, checks, inputs, results, decisions, fragments] = await Promise.all([
      supabase
        .from("deliverable")
        .select("id, title, created_at")
        .eq("project_id", data.projectId)
        .order("created_at"),
      supabase
        .from("rule_check")
        .select("id, deliverable_id, requirement_id, rule, object_label, created_at")
        .eq("project_id", data.projectId)
        .not("deliverable_id", "is", null)
        .order("created_at"),
      supabase.from("current_check_input").select("*").eq("project_id", data.projectId),
      supabase.from("current_check_result").select("*").eq("project_id", data.projectId),
      supabase.from("requirement_decision").select("*").eq("project_id", data.projectId),
      supabase
        .from("fragment")
        .select("id, article, text")
        .eq("project_id", data.projectId)
        .order("document_id")
        .order("ordinal"),
    ]);
    for (const r of [deliverables, checks, inputs, results, decisions, fragments])
      if (r.error) throw new Error(r.error.message);
    const fragmentOf = new Map((fragments.data ?? []).map((f) => [f.id, f]));
    const decisionOf = new Map((decisions.data ?? []).map((d) => [d.requirement_id as string, d]));
    const requirementView = (requirementId: string) => {
      const d = decisionOf.get(requirementId);
      if (!d) return null;
      if (d.status !== "validated") return null;
      const fragment = fragmentOf.get(d.fragment_id as string);
      return {
        id: requirementId,
        versionId: d.id as string,
        version: d.version as number,
        text: d.text as string,
        passage: d.passage as string,
        article: fragment?.article ?? null,
        quantityKind: d.quantity_kind,
        comparator: d.comparator,
        threshold: d.threshold,
        unit: d.unit,
      };
    };
    return {
      deliverables: (deliverables.data ?? []).map((d) => ({
        id: d.id,
        title: d.title,
        checks: (checks.data ?? [])
          .filter((c) => c.deliverable_id === d.id)
          .map((c) => {
            const result = (results.data ?? []).find((r) => r.check_id === c.id);
            return {
              id: c.id,
              rule: c.rule,
              objectLabel: c.object_label ?? "",
              requirement: requirementView(c.requirement_id),
              inputNames: [...RULE_INPUTS[c.rule]],
              inputs: (inputs.data ?? [])
                .filter((i) => i.check_id === c.id)
                .map((i) => ({
                  id: i.id as string,
                  name: i.name as string,
                  value: i.value as string,
                  unit: i.unit as string,
                  status: i.status as "proposed" | "validated" | "rejected",
                  source: i.source as "passage" | "drawing_zone" | "manual",
                  passage: i.passage,
                  article: i.fragment_id ? (fragmentOf.get(i.fragment_id)?.article ?? null) : null,
                  page: i.page,
                  note: i.note,
                })),
              result: result
                ? {
                    state: result.state as
                      | "satisfied"
                      | "violated"
                      | "not_verifiable"
                      | "not_checked"
                      | "not_applicable",
                    reason: result.reason,
                    assurance: result.assurance,
                    valueNum: result.value_num,
                    valueDen: result.value_den,
                    valueDecimal: result.value_decimal,
                    unit: result.unit,
                    ruleVersion: result.rule_version,
                    certificate: result.certificate as {
                      comparator: string;
                      lhs: string;
                      rhs: string;
                    } | null,
                    proof: result.proof as {
                      status: string;
                      reason: string | null;
                      toolchain: string | null;
                    } | null,
                    snapshotDigest: result.snapshot_digest,
                    createdAt: result.created_at as string,
                  }
                : null,
            };
          }),
      })),
      requirements: (decisions.data ?? [])
        .filter((d) => d.status === "validated" && d.quantity_kind)
        .map((d) => requirementView(d.requirement_id as string))
        .filter((r) => r !== null),
      fragments: (fragments.data ?? []).map((f) => ({
        id: f.id,
        article: f.article,
        text: f.text,
      })),
    };
  });

export const createDeliverable = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), title: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("create_deliverable", {
      p_project_id: data.projectId,
      p_title: data.title,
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
      value: z.string().trim().regex(DECIMAL),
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
