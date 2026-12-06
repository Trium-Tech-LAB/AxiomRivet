import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { CallCapError, type ModelClient, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import { assessProject } from "./assess.server";

/** One bounded run (MAX_COMMENTS_PER_RUN comments); the caller repeats while `remaining > 0`. */
export const runAssessment = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), reassess: z.boolean().optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    let model: ModelClient;
    try {
      model = await resolveModel("reply_proposal");
    } catch (error) {
      if (error instanceof NoProviderError)
        return { ok: false as const, error: "noProvider" as const };
      throw error;
    }
    try {
      return {
        ok: true as const,
        ...(await assessProject(supabase, model, data.projectId, { reassess: data.reassess })),
      };
    } catch (error) {
      // The comments assessed before the cap keep their rows; the next run resumes after them.
      if (error instanceof CallCapError) return { ok: false as const, error: "callCap" as const };
      throw error;
    }
  });
