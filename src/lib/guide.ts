import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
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
    const count = async (query: PromiseLike<{ count: number | null; error: unknown }>) => {
      const { count, error } = await query;
      if (error) throw new Error("guide progress");
      return count ?? 0;
    };
    const documents = (types: ("specification" | "review_sheet")[]) =>
      supabase
        .from("document")
        .select("id", { count: "exact", head: true })
        .eq("project_id", data.projectId)
        .in("type", types)
        .neq("phase", "reference");
    const assessments = () =>
      supabase
        .from("assessment")
        .select("id", { count: "exact", head: true })
        .eq("project_id", data.projectId);
    const [pieces, sheet, proposals, decisions] = await Promise.all([
      count(documents(["specification"])),
      count(documents(["review_sheet"])),
      count(assessments()),
      count(assessments().eq("origin", "human")),
    ]);
    return { pieces, sheet, proposals, decisions } satisfies Record<
      Exclude<GuideStep, "export">,
      number
    >;
  });
