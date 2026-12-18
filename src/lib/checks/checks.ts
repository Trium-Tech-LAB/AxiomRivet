import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { THRESHOLD_PATTERN } from "../requirements/values";
import { serviceClient } from "../service.server";
import { requireUser } from "../supabase.server";
import { readChecks } from "./list.server";
import { RULES } from "./rules";
import { runCheck } from "./run.server";

/** Maps a database refusal to a code the screen translates. */
export function checkRefusal(code: string | undefined) {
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
    return readChecks(supabase, data.projectId);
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
      ? { ok: false as const, error: checkRefusal(error.code) ?? "invalid" }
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
      ? { ok: false as const, error: checkRefusal(error.code) ?? "invalid" }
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
      ? { ok: false as const, error: checkRefusal(error.code) ?? "invalid" }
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
      ? { ok: false as const, error: checkRefusal(error.code) ?? "invalid" }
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
      ? { ok: false as const, error: checkRefusal(error.code) ?? "invalid" }
      : { ok: true as const };
  });

export const runCheckFn = createServerFn({ method: "POST" })
  .validator(z.object({ checkId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase, user } = await requireUser();
    const run = await runCheck(supabase, serviceClient(), user.id, data.checkId);
    return run.ok
      ? { ok: true as const }
      : { ok: false as const, error: checkRefusal(run.code) ?? "invalid" };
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
      ? { ok: false as const, error: checkRefusal(error.code) ?? "invalid" }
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
      ? { ok: false as const, error: checkRefusal(error.code) ?? "invalid" }
      : { ok: true as const };
  });

/**
 * The checks of a project whose last result no longer holds, counted as the simple screen lists
 * them (`checks_as_of` now): the To do card's figure equals its list, whatever the caller's access.
 */
export const countChecksToRevalidate = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const checks = await supabase.rpc("checks_as_of", { p_project_id: data.projectId });
    if (checks.error) throw new Error(checks.error.message);
    return (checks.data ?? []).filter((c) => c.state === "to_revalidate").length;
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
