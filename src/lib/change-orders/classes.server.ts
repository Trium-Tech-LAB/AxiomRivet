// A class requirement (R20) a change order withdraws keeps its classes: the withdrawal is a
// version of status `withdrawn` written by `decide_requirement`, which carries no class row, so
// a later change order that brings it back reads the required class and the scales of the
// latest version that had them.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { allIn } from "../tags/tags.server";

type Client = SupabaseClient<Database>;

export type RequiredClass = { required: string[]; scales: string[][] };

/** The class of the latest version that has one, for each requirement that ever had one. */
export async function latestClasses(
  db: Client,
  requirementIds: string[],
): Promise<Map<string, RequiredClass>> {
  const rows = await allIn(requirementIds, (chunk, from, to) =>
    db
      .from("requirement_version")
      .select("requirement_id, seq, requirement_class!inner(required, scales)")
      .in("requirement_id", chunk)
      .order("seq", { ascending: false })
      .range(from, to),
  );
  const out = new Map<string, RequiredClass>();
  for (const r of rows) {
    const c = Array.isArray(r.requirement_class) ? r.requirement_class[0] : r.requirement_class;
    if (!c || out.has(r.requirement_id)) continue;
    out.set(r.requirement_id, { required: c.required, scales: c.scales as string[][] });
  }
  return out;
}
