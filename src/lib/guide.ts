import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { guideProgress } from "./guide.server";
import { requireUser } from "./supabase.server";

/**
 * The first-project guide (R32, step 52 of docs/PLAN-v3.md): one review cycle in five steps. A
 * step is done when the project holds what it produces; the last one, the export, is done when
 * the person closes the guide.
 */
export const GUIDE_STEPS = ["pieces", "sheet", "proposals", "decisions", "export"] as const;
export type GuideStep = (typeof GUIDE_STEPS)[number];

export const getGuideProgress = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return guideProgress(supabase, data.projectId);
  });
