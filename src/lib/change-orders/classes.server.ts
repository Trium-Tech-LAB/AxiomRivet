// A class requirement (R20) a change order withdraws keeps its classes: the withdrawal is a
// version of status `withdrawn` written by `decide_requirement`, which carries no class row, so
// a later change order that brings it back reads the required class and the scales of the
// decision the withdrawal ended. A requirement whose decision before the withdrawal was a
// quantity or a text has no class to bring back, even if an older decision had one.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { allIn } from "../tags/tags.server";

type Client = SupabaseClient<Database>;

export type RequiredClass = { required: string[]; scales: string[][] };

/**
 * For each withdrawn requirement, the class of the validated decision its latest withdrawal
 * ended, when that decision was a class requirement.
 */
export async function classesBeforeWithdrawal(
  db: Client,
  requirementIds: string[],
): Promise<Map<string, RequiredClass>> {
  const rows = await allIn(requirementIds, (chunk, from, to) =>
    db
      .from("requirement_version")
      .select("requirement_id, seq, status, requirement_class(required, scales)")
      .in("requirement_id", chunk)
      .order("requirement_id")
      .order("seq", { ascending: false })
      .range(from, to),
  );
  const out = new Map<string, RequiredClass>();
  // Walking each requirement from its latest version: past its latest withdrawal, the first
  // validated version is the decision that withdrawal ended.
  const withdrawn = new Set<string>();
  const settled = new Set<string>();
  for (const r of rows) {
    const id = r.requirement_id;
    if (settled.has(id)) continue;
    // A requirement whose latest version is not a withdrawal has nothing to bring back.
    if (!withdrawn.has(id) && r.status !== "withdrawn") {
      settled.add(id);
      continue;
    }
    if (r.status === "withdrawn") {
      withdrawn.add(id);
      continue;
    }
    if (r.status !== "validated") continue;
    settled.add(id);
    const c = Array.isArray(r.requirement_class) ? r.requirement_class[0] : r.requirement_class;
    if (c) out.set(id, { required: c.required, scales: c.scales as string[][] });
  }
  return out;
}
