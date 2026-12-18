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

/**
 * The roles a person is granted, each standing for its bundle (the database writes the bundle,
 * role_bundle): project lead = administrator + change manager, contributor = producer + checker,
 * approver. A member with no role reads. compliance_officer and management are no longer granted.
 */
export const GRANTED_ROLES = ["administrator", "producer", "approver"] as const;
export type GrantedRole = (typeof GRANTED_ROLES)[number];

/** The granted role whose bundle holds this role, or null for a retired role. */
export function bundleOf(role: ProjectRole): GrantedRole | null {
  switch (role) {
    case "administrator":
    case "change_manager":
      return "administrator";
    case "producer":
    case "checker":
      return "producer";
    case "approver":
      return "approver";
    default:
      return null;
  }
}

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
    case "AR113":
      return "listChanged" as const;
    case "AR114":
      return "noteChecksBlocking" as const;
    case "AR115":
      return "noteNotExamined" as const;
    case "AR280":
      return "notOurPackage" as const;
    case "AR281":
      return "additionsUsedUp" as const;
    case "AR282":
      return "codeTaken" as const;
    case "AR283":
      return "notAnAddition" as const;
    case "AR284":
      return "entrySubmitted" as const;
    case "AR285":
      return "notConfirmed" as const;
    case "AR290":
      return "copiedLink" as const;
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
    const [roles, members, revisions, stages, stale, derogations, frozen] = await Promise.all([
      supabase.rpc("my_roles", { p_project_id: data.projectId }),
      supabase.rpc("project_members", { p_project_id: data.projectId }),
      supabase
        .from("revision")
        .select("id, deliverable_id, label, content_digest, submitted_by, created_at")
        .eq("project_id", data.projectId)
        .order("seq"),
      supabase.from("revision_stage").select("*").eq("project_id", data.projectId),
      // The revisions whose deliverable changed since: read by the server, since the digest of
      // a revision has two forms (audit lot 3).
      supabase.rpc("stale_revisions", { p_project_id: data.projectId }),
      supabase
        .from("derogation")
        .select("revision_id, check_id, reason, author_id")
        .eq("project_id", data.projectId),
      // The checks each revision froze, with their results as displayed (fire safety masking,
      // rule status): the stored content itself is not served to an account (audit lot 3).
      supabase.rpc("revision_checks", { p_project_id: data.projectId }),
    ]);
    for (const r of [roles, members, revisions, stages, stale, derogations, frozen])
      if (r.error) throw new Error(r.error.message);
    const changed = new Set(stale.data ?? []);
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
          stale: changed.has(r.id),
          checks: (frozen.data ?? [])
            .filter((c) => c.revision_id === r.id)
            .sort((a, b) => a.ordinal - b.ordinal)
            .map((c) => ({
              checkId: c.check_id,
              object: c.object,
              // The generated types leave out null: a check without a result has no state.
              state: (c.state as string | null) ?? null,
              assurance: (c.assurance as "calculation" | "formal_proof" | null) ?? null,
              indicative: c.indicative,
              computedState: (c.computed_state as string | null) ?? null,
              computedAssurance:
                (c.computed_assurance as "calculation" | "formal_proof" | null) ?? null,
              computedIndicative: c.computed_indicative,
              resultId: (c.result_id as string | null) ?? null,
              // A fire safety check on which the tool states nothing, and whether a signed
              // acknowledgement of the revision covers it.
              unstated: c.unstated,
              acknowledged: c.acknowledged,
              derogation:
                (derogations.data ?? []).find(
                  (d) => d.revision_id === r.id && d.check_id === c.check_id,
                )?.reason ?? null,
            })),
        };
      }),
    };
  });

export const grantRole = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), email: z.email(), role: z.enum(GRANTED_ROLES) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("grant_role", {
      p_project_id: data.projectId,
      p_email: data.email,
      p_role: data.role,
    });
    return outcome(error);
  });

/** Removes a role's bundle from a member (leads; nobody removes their own lead role). */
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

/** Signs, once, the list of the fire safety checks of a revision on which the tool states nothing. */
export const acknowledgeFireSafety = createServerFn({ method: "POST" })
  .validator(z.object({ revisionId: z.uuid(), resultIds: z.array(z.uuid()).min(1).max(5000) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("acknowledge_fire_safety", {
      p_revision_id: data.revisionId,
      p_result_ids: data.resultIds,
    });
    return outcome(error);
  });

/** The caller's own roles on a project: empty for an account that holds none. */
export const getMyRoles = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { data: roles, error } = await supabase.rpc("my_roles", { p_project_id: data.projectId });
    if (error) throw new Error(`roles could not be read: ${error.message}`);
    return (roles ?? []) as ProjectRole[];
  });
