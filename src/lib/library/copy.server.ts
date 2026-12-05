import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";

type Citation = { fragment_id: string; passage: string };

/**
 * R47 (step 66): the citations of a reply copied from the library that the new reply keeps. They
 * are read again here, as the caller, from the source assessment, never taken from the browser:
 * that assessment must be readable, validated by a person and still the latest of its remark. A
 * citation is kept only if its fragment belongs to the remark's own project; one of another
 * project is dropped, never carried over. Those already cited are not repeated. The database
 * checks each passage again when the assessment is recorded (invariant 2).
 */
export async function copiedCitations(
  supabase: SupabaseClient<Database>,
  projectId: string,
  sourceAssessmentId: string | undefined,
  existing: Citation[],
): Promise<Citation[]> {
  if (!sourceAssessmentId) return [];
  const source = await supabase
    .from("assessment")
    .select("id, comment_id, status, origin, citation(ordinal, fragment_id, passage, project_id)")
    .eq("id", sourceAssessmentId)
    .maybeSingle();
  if (source.error) throw new Error(source.error.message);
  if (!source.data) throw new Error("Copied reply not readable");
  const latest = await supabase
    .from("current_assessment")
    .select("id")
    .eq("comment_id", source.data.comment_id)
    .maybeSingle();
  if (latest.error) throw new Error(latest.error.message);
  if (
    latest.data?.id !== source.data.id ||
    source.data.status !== "validated" ||
    source.data.origin !== "human"
  )
    throw new Error("Copied reply is not a current validated reply");
  const kept: Citation[] = [];
  for (const c of [...source.data.citation].sort((a, b) => a.ordinal - b.ordinal)) {
    if (c.project_id !== projectId) continue;
    const seen = (k: Citation) => k.fragment_id === c.fragment_id && k.passage === c.passage;
    if (!existing.some(seen) && !kept.some(seen))
      kept.push({ fragment_id: c.fragment_id, passage: c.passage });
  }
  return kept;
}
