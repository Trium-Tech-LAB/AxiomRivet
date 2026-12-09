import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { reviewerFilterSchema } from "../reviewers/reviewers";
import { requireUser } from "../supabase.server";
import { readSteering } from "./steering.server";

/** R41: the steering view of a project, or `{ allowed: false }` for an account that reads none. */
export const getSteering = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), reviewer: reviewerFilterSchema.optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const steering = await readSteering(supabase, data.projectId, undefined, data.reviewer);
    return steering ? { allowed: true as const, ...steering } : { allowed: false as const };
  });

/** Sets the two windows of the view: "due within N days" and the out-of-scope alert's age. */
export const setSteeringSettingFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      dueSoonDays: z.number().int().min(1).max(90),
      outOfScopeDays: z.number().int().min(1).max(365),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_steering_setting", {
      p_project_id: data.projectId,
      p_due_soon_days: data.dueSoonDays,
      p_out_of_scope_days: data.outOfScopeDays,
    });
    if (!error) return { ok: true as const };
    return {
      ok: false as const,
      error: error.code === "42501" ? ("forbidden" as const) : ("invalid" as const),
    };
  });
