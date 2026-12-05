import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";

type Citation = { fragment_id: string; passage: string };

/**
 * R47 (step 66): the citations of a reply copied from the library that the new reply keeps. A
 * citation is kept only if its fragment belongs to the remark's own project, read by the caller;
 * one of another project is dropped, never carried over. Those already cited are not repeated.
 * The database checks each passage again when the assessment is recorded (invariant 2).
 */
export async function copiedCitations(
  supabase: SupabaseClient<Database>,
  projectId: string,
  copied: { fragmentId: string; passage: string }[],
  existing: Citation[],
): Promise<Citation[]> {
  if (copied.length === 0) return [];
  const own = await supabase
    .from("fragment")
    .select("id")
    .eq("project_id", projectId)
    .in(
      "id",
      copied.map((c) => c.fragmentId),
    );
  if (own.error) throw new Error(own.error.message);
  const ids = new Set((own.data ?? []).map((f) => f.id));
  const kept: Citation[] = [];
  for (const c of copied) {
    const citation = { fragment_id: c.fragmentId, passage: c.passage };
    const seen = (k: Citation) => k.fragment_id === c.fragmentId && k.passage === c.passage;
    if (ids.has(c.fragmentId) && !existing.some(seen) && !kept.some(seen)) kept.push(citation);
  }
  return kept;
}
