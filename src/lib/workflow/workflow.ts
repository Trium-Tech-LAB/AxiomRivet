import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";

export const PROJECT_ROLES = [
  "change_manager",
  "producer",
  "checker",
  "approver",
  "compliance_officer",
  "management",
  "administrator",
] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

/** A database refusal, as a code the screen translates. */
function refusal(code: string | undefined) {
  switch (code) {
    case "42501":
      return "forbidden" as const;
    case "AR001":
      return "notValidated" as const;
    case "AR002":
      return "separation" as const;
    case "AR003":
      return "stale" as const;
    case "AR004":
      return "blocking" as const;
    case "AR005":
      return "wrongStage" as const;
    case "AR070":
      return "noteNotSettled" as const;
    case "P0002":
      return "noAccount" as const;
    default:
      return "invalid" as const;
  }
}
export const outcome = (error: { code?: string } | null) =>
  error ? { ok: false as const, error: refusal(error.code) } : { ok: true as const };

export const getWorkflow = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase, user } = await requireUser();
    const [roles, members, revisions, stages, deliverables, derogations, shown] = await Promise.all(
      [
        supabase.rpc("my_roles", { p_project_id: data.projectId }),
        supabase.rpc("project_members", { p_project_id: data.projectId }),
        supabase
          .from("revision")
          .select("id, deliverable_id, label, content, content_digest, submitted_by, created_at")
          .eq("project_id", data.projectId)
          .order("seq"),
        supabase.from("revision_stage").select("*").eq("project_id", data.projectId),
        supabase.from("deliverable").select("id").eq("project_id", data.projectId),
        supabase
          .from("derogation")
          .select("revision_id, check_id, reason, author_id")
          .eq("project_id", data.projectId),
        // Results as displayed (fire safety masking, rule status): the frozen content keeps ids.
        supabase
          .from("displayed_check_result")
          .select("id, displayed_state, displayed_computed_state, indicative, computed_indicative")
          .eq("project_id", data.projectId),
      ],
    );
    for (const r of [roles, members, revisions, stages, deliverables, derogations, shown])
      if (r.error) throw new Error(r.error.message);
    const digests = Object.fromEntries(
      await Promise.all(
        (deliverables.data ?? []).map(async (d) => {
          const digest = await supabase.rpc("deliverable_digest", { p_deliverable_id: d.id });
          return [d.id, digest.data ?? null] as const;
        }),
      ),
    );
    const shownOf = new Map((shown.data ?? []).map((d) => [d.id as string, d]));
    return {
      userId: user.id,
      roles: (roles.data ?? []) as ProjectRole[],
      members: members.data ?? [],
      revisions: (revisions.data ?? []).map((r) => {
        const stage = (stages.data ?? []).find((s) => s.revision_id === r.id);
        return {
          id: r.id,
          deliverableId: r.deliverable_id,
          label: r.label,
          digest: r.content_digest,
          submittedBy: r.submitted_by,
          stage: stage?.stage ?? null,
          stale: digests[r.deliverable_id] !== r.content_digest,
          checks: (
            r.content as {
              check_id: string;
              object: string;
              state: string | null;
              assurance: "calculation" | "formal_proof" | null;
              computed_state?: string | null;
              computed_assurance?: "calculation" | "formal_proof" | null;
              result_id: string | null;
            }[]
          ).map((c) => {
            const d = c.result_id ? shownOf.get(c.result_id) : undefined;
            return {
              checkId: c.check_id,
              object: c.object,
              state: d?.displayed_state ?? null,
              assurance: c.assurance,
              indicative: d?.indicative ?? false,
              computedState: d?.displayed_computed_state ?? null,
              computedAssurance: c.computed_assurance ?? null,
              computedIndicative: d?.computed_indicative ?? false,
              derogation:
                (derogations.data ?? []).find(
                  (d) => d.revision_id === r.id && d.check_id === c.check_id,
                )?.reason ?? null,
            };
          }),
        };
      }),
    };
  });

export const grantRole = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), email: z.email(), role: z.enum(PROJECT_ROLES) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("grant_role", {
      p_project_id: data.projectId,
      p_email: data.email,
      p_role: data.role,
    });
    return outcome(error);
  });

/** Removes a role from a member (administrators; nobody removes their own administrator role). */
export const revokeRole = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), userId: z.uuid(), role: z.enum(PROJECT_ROLES) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("revoke_role", {
      p_project_id: data.projectId,
      p_user_id: data.userId,
      p_role: data.role,
    });
    return outcome(error);
  });

export const submitRevision = createServerFn({ method: "POST" })
  .validator(z.object({ deliverableId: z.uuid(), label: z.string().trim().min(1).max(40) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("submit_revision", {
      p_deliverable_id: data.deliverableId,
      p_label: data.label,
    });
    return outcome(error);
  });

export const decideRevision = createServerFn({ method: "POST" })
  .validator(
    z.object({
      revisionId: z.uuid(),
      stage: z.enum(["checking", "approval"]),
      action: z.enum(["validate", "approve", "return"]),
      reason: z.string().trim().max(2000),
      digest: z.string().regex(/^[0-9a-f]{64}$/),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc(
      data.stage === "checking" ? "check_revision" : "approve_revision",
      {
        p_revision_id: data.revisionId,
        p_action: data.action,
        p_reason: data.reason,
        p_content_digest: data.digest,
      },
    );
    return outcome(error);
  });

export const grantDerogation = createServerFn({ method: "POST" })
  .validator(
    z.object({
      revisionId: z.uuid(),
      checkId: z.uuid(),
      reason: z.string().trim().min(1).max(2000),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("grant_derogation", {
      p_revision_id: data.revisionId,
      p_check_id: data.checkId,
      p_reason: data.reason,
    });
    return outcome(error);
  });
