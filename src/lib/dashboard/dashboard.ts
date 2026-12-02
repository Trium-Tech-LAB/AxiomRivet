import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";

export const METRICS = [
  "remarks_by_signal",
  "checks_by_state",
  "revisions_by_stage",
  "to_revalidate",
] as const;
export type Metric = (typeof METRICS)[number];

/**
 * Deterministic counts and the lists they count, from the database. No score and no percentage:
 * each figure is the number of rows of the list it opens.
 */
export const getDashboard = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [counts, items] = await Promise.all([
      supabase.rpc("dashboard_counts", { p_project_id: data.projectId }),
      supabase.rpc("dashboard_items", { p_project_id: data.projectId }),
    ]);
    if (counts.error?.code === "42501" || items.error?.code === "42501")
      return { allowed: false as const };
    if (counts.error) throw new Error(counts.error.message);
    if (items.error) throw new Error(items.error.message);
    return {
      allowed: true as const,
      counts: (counts.data ?? []).map((c) => ({
        metric: c.metric as Metric,
        key: c.key,
        count: Number(c.count),
      })),
      items: (items.data ?? []).map((i) => ({
        metric: i.metric as Metric,
        key: i.key as string,
        id: i.item_id as string,
        label: i.label as string,
        detail: i.detail as string,
      })),
    };
  });
