import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { compareReturns, decideNovelty, reRaised } from "./across.server";

/**
 * R37a: the screen of remarks across indices. Internal accounts read it (the database refuses the
 * rest); everyone sees only the remarks it reads.
 */
export const getAcross = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [access, roles, owner] = await Promise.all([
      supabase.rpc("access_level", { p_project_id: data.projectId }),
      supabase.rpc("my_roles", { p_project_id: data.projectId }),
      supabase.rpc("owns_project", { p_project_id: data.projectId }),
    ]);
    for (const r of [access, roles, owner]) if (r.error) throw new Error(r.error.message);
    const internal = access.data === "full" || access.data === "limited";
    if (!internal) return { internal: false as const };
    const myRoles = new Set((roles.data ?? []) as string[]);
    const [compared, raised] = await Promise.all([
      compareReturns(supabase, data.projectId),
      reRaised(supabase, data.projectId),
    ]);
    return {
      internal: true as const,
      canDecide:
        owner.data === true ||
        ["administrator", "change_manager", "checker", "approver", "producer"].some((r) =>
          myRoles.has(r),
        ),
      returns: compared.returns,
      noLongerProposed: compared.noLongerProposed,
      ...raised,
    };
  });

export const decideNoveltyFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      commentId: z.uuid(),
      decision: z.enum(["confirmed", "rejected"]),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await decideNovelty(supabase, data.projectId, data.commentId, data.decision);
    if (!error) return { ok: true as const };
    return {
      ok: false as const,
      error:
        error.code === "42501"
          ? ("forbidden" as const)
          : error.code === "23514"
            ? ("refused" as const)
            : ("invalid" as const),
    };
  });
