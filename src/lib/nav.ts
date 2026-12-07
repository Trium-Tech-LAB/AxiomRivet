import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Trade } from "./contract/contract";
import { requireUser } from "./supabase.server";

/**
 * The trades whose screens the side menu shows the caller on a project: those of the work packages
 * within its scope. `null` shows every trade screen: a project with no work package yet, where no
 * trade is known. Menu only: what each screen lists is decided by row-level security (R11).
 */
export const getNavTrades = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }): Promise<Trade[] | null> => {
    const { supabase } = await requireUser();
    const [access, packages] = await Promise.all([
      supabase.rpc("my_access", { p_project_id: data.projectId }),
      supabase.from("work_package").select("id, trade").eq("project_id", data.projectId),
    ]);
    if (access.error || packages.error) throw new Error("navigation trades");
    const all = packages.data ?? [];
    if (all.length === 0) return null;
    // The owner may hold no membership row: it reads everything.
    const mine = access.data?.[0];
    const scoped =
      !mine || mine.scope_all ? all : all.filter((p) => mine.work_package_ids.includes(p.id));
    return [...new Set(scoped.map((p) => p.trade))];
  });
