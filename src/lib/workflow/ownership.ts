import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/supabase.server";

export type Transferable = {
  projectId: string;
  name: string;
  ownerId: string;
  ownerEmail: string;
  candidates: { userId: string; email: string }[];
};

/** Rows per request: the API serves at most 1000. */
const PAGE = 1000;

const candidates = z.array(z.object({ user_id: z.uuid(), email: z.string() }));

/**
 * The projects whose ownership the caller may pass on (audit lot 2b): the ones it owns, and for a
 * deployment administrator every project of the deployment, by name and owner only.
 */
export const listTransferable = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  // Paged: a deployment administrator sees every project, past the API's 1000-row page.
  const data = [];
  for (let from = 0; ; from += PAGE) {
    const page = await supabase.rpc("transferable_projects").range(from, from + PAGE - 1);
    if (page.error) throw new Error(page.error.message);
    data.push(...(page.data ?? []));
    if ((page.data ?? []).length < PAGE) break;
  }
  return data.map(
    (p): Transferable => ({
      projectId: p.project_id,
      name: p.name,
      ownerId: p.owner_id,
      ownerEmail: p.owner_email,
      candidates: candidates
        .parse(p.candidates)
        .map((c) => ({ userId: c.user_id, email: c.email })),
    }),
  );
});

export type OwnerChange = {
  id: string;
  createdAt: string;
  fromEmail: string;
  toEmail: string;
  authorEmail: string;
  byDeploymentAdmin: boolean;
  reason: string;
};

/** The changes of owner of a project, latest first: for accounts that read every work package. */
export const listOwnerChanges = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { data: rows, error } = await supabase.rpc("project_owner_changes", {
      p_project_id: data.projectId,
    });
    if (error) throw new Error(error.message);
    return (rows ?? []).map(
      (c): OwnerChange => ({
        id: c.id,
        createdAt: c.created_at,
        fromEmail: c.from_email,
        toEmail: c.to_email,
        authorEmail: c.author_email,
        byDeploymentAdmin: c.by_deployment_admin,
        reason: c.reason,
      }),
    );
  });

function refusal(code: string | undefined) {
  if (code === "42501") return "forbidden" as const;
  if (code === "AR030") return "notEligible" as const;
  return "invalid" as const;
}

/** Passes a project to another account, with a reason: its owner or a deployment administrator. */
export const transferOwnership = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      to: z.uuid(),
      reason: z.string().trim().min(1).max(2000),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("transfer_project_ownership", {
      p_project_id: data.projectId,
      p_to: data.to,
      p_reason: data.reason,
    });
    return error ? { ok: false as const, error: refusal(error.code) } : { ok: true as const };
  });
