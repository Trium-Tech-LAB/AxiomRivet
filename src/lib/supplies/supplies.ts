import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { parisToday } from "../register/rank";
import { DEFAULT_DUE_SOON_DAYS } from "../steering/steering.server";
import { requireUser } from "../supabase.server";
import { type Supply, type SupplyList, supplyLists } from "./build";
import { readSupplies } from "./supplies.server";

export type { Supply, SupplyList } from "./build";

export type SupplyRefusal = "forbidden" | "futureOrder" | "invalid";

export type SuppliesRead = {
  today: string;
  dueSoonDays: number;
  supplies: Supply[];
  lists: Record<SupplyList, Supply[]>;
};

/** The supplies the caller reads and the two lists, in the project's "due soon" window. */
export const getSupplies = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }): Promise<SuppliesRead | null> => {
    const { supabase } = await requireUser();
    const level = await supabase.rpc("access_level", { p_project_id: data.projectId });
    if (level.error) throw new Error(level.error.message);
    // R11: a design office reads none of it.
    if (level.data !== "full" && level.data !== "limited") return null;
    const [supplies, setting] = await Promise.all([
      readSupplies(supabase, data.projectId),
      supabase
        .from("steering_setting")
        .select("due_soon_days")
        .eq("project_id", data.projectId)
        .order("seq", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (setting.error) throw new Error(setting.error.message);
    const today = parisToday();
    const dueSoonDays = setting.data?.due_soon_days ?? DEFAULT_DUE_SOON_DAYS;
    return { today, dueSoonDays, supplies, lists: supplyLists(supplies, today, dueSoonDays) };
  });

const day = z.iso.date();

/** A person records the supply dates of a piece of equipment: inserted, the latest in force. */
export const recordSupply = createServerFn({ method: "POST" })
  .validator(
    z.object({
      equipmentId: z.uuid(),
      neededOn: day,
      leadWeeks: z.number().int().min(1).max(260),
      orderedOn: day.nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("record_equipment_supply", {
      p_equipment_id: data.equipmentId,
      p_needed_on: data.neededOn,
      p_lead_weeks: data.leadWeeks,
      p_ordered_on: data.orderedOn ?? undefined,
    });
    if (!error) return { ok: true as const };
    const refusal: SupplyRefusal =
      error.code === "42501" ? "forbidden" : error.code === "AR220" ? "futureOrder" : "invalid";
    return { ok: false as const, error: refusal };
  });
