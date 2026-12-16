import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { CallCapError, type ModelClient, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import { all } from "../tags/tags.server";
import { readSiteDecisions } from "./decisions.server";
import { proposeSiteDecisions } from "./propose.server";

export type SiteDecisionError = "forbidden" | "refused" | "invalid" | "rule" | "stale";

const outcome = (error: { code?: string; message?: string } | null) =>
  !error
    ? { ok: true as const }
    : {
        ok: false as const,
        error: (error.code === "42501"
          ? "forbidden"
          : error.code === "23514"
            ? "refused"
            : error.code === "AR261" && /later version/.test(error.message ?? "")
              ? "stale"
              : error.code === "AR261"
                ? "rule"
                : "invalid") as SiteDecisionError,
      };

/** R141: the site decisions of a project. An external account reads none of them. */
export const getSiteDecisions = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const level = await supabase.rpc("access_level", { p_project_id: data.projectId });
    if (level.error) throw new Error(level.error.message);
    if (level.data !== "full" && level.data !== "limited") return { readable: false as const };
    const roles = await supabase.rpc("my_roles", { p_project_id: data.projectId });
    if (roles.error) throw new Error(roles.error.message);
    return {
      readable: true as const,
      canWrite: roles.data.some((r) => r === "change_manager" || r === "approver"),
      ...(await readSiteDecisions(supabase, data.projectId)),
    };
  });

/** The passages of one dated minutes, to record a decision by hand from one of them. */
export const getMinutesPassages = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), documentId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const rows = await all((from, to) =>
      supabase
        .from("live_fragment")
        .select("id, text")
        .eq("project_id", data.projectId)
        .eq("document_id", data.documentId)
        .order("ordinal")
        .order("part")
        .range(from, to),
    );
    return rows.flatMap((r) => (r.id && r.text ? [{ id: r.id, text: r.text }] : []));
  });

export const runSiteDecisionProposal = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    let model: ModelClient;
    try {
      model = await resolveModel("site_decision_proposal");
    } catch (error) {
      if (error instanceof NoProviderError)
        return { ok: false as const, error: "noProvider" as const };
      throw error;
    }
    try {
      return {
        ok: true as const,
        ...(await proposeSiteDecisions(supabase, model, data.projectId)),
      };
    } catch (error) {
      if (error instanceof CallCapError) return { ok: false as const, error: "callCap" as const };
      throw error;
    }
  });

const citations = z
  .array(z.object({ fragmentId: z.uuid(), passage: z.string().min(1).max(4000) }))
  .max(20);

const content = {
  kind: z.enum(["decision", "action"]),
  // A typed line break becomes a space: the stored text is one line.
  text: z
    .string()
    .transform((v) => v.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1).max(1000)),
  workPackageId: z.uuid().nullable(),
  citations,
};

const asCitations = (list: z.infer<typeof citations>) =>
  list.map((c) => ({ fragment_id: c.fragmentId, passage: c.passage }));

export const decideSiteDecisionFn = createServerFn({ method: "POST" })
  .validator(
    z.object({ versionId: z.uuid(), review: z.enum(["validated", "rejected"]), ...content }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("decide_site_decision", {
      p_revises_id: data.versionId,
      p_review: data.review,
      p_kind: data.kind,
      p_text: data.text,
      p_citations: asCitations(data.citations),
      ...(data.workPackageId ? { p_work_package_id: data.workPackageId } : {}),
    });
    return outcome(error);
  });

export const createSiteDecisionFn = createServerFn({ method: "POST" })
  .validator(z.object({ documentId: z.uuid(), ...content }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("create_site_decision", {
      p_document_id: data.documentId,
      p_kind: data.kind,
      p_text: data.text,
      p_citations: asCitations(data.citations),
      ...(data.workPackageId ? { p_work_package_id: data.workPackageId } : {}),
    });
    return outcome(error);
  });

export const setSiteDecisionStatusFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      itemId: z.uuid(),
      status: z.enum(["open", "done", "cancelled"]),
      reason: z.string().trim().max(2000),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_site_decision_status", {
      p_item_id: data.itemId,
      p_status: data.status,
      p_reason: (data.reason || null) as string,
    });
    return outcome(error);
  });

export const setSiteDecisionDueFn = createServerFn({ method: "POST" })
  .validator(z.object({ itemId: z.uuid(), dueOn: z.iso.date().nullable() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_site_decision_due", {
      p_item_id: data.itemId,
      p_due_on: data.dueOn as string,
    });
    return outcome(error);
  });
