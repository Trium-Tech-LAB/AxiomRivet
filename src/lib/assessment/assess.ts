import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getAssessmentModel } from "../llm";
import { requireUser } from "../supabase.server";
import { assessProject } from "./assess.server";

export const runAssessment = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), reassess: z.boolean().optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return assessProject(supabase, getAssessmentModel(), data.projectId, {
      reassess: data.reassess,
    });
  });
