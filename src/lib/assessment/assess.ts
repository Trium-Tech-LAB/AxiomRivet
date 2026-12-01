import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getAssessmentModel, NoProviderError } from "../llm";
import { requireUser } from "../supabase.server";
import { assessProject } from "./assess.server";

/** One bounded run (MAX_COMMENTS_PER_RUN comments); the caller repeats while `remaining > 0`. */
export const runAssessment = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), reassess: z.boolean().optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    let model: ReturnType<typeof getAssessmentModel>;
    try {
      model = getAssessmentModel();
    } catch (error) {
      if (error instanceof NoProviderError)
        return { ok: false as const, error: "noProvider" as const };
      throw error;
    }
    return {
      ok: true as const,
      ...(await assessProject(supabase, model, data.projectId, { reassess: data.reassess })),
    };
  });
