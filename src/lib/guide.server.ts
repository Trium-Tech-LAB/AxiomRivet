import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import type { GuideStep } from "./guide";

/** How far the project is in the first review cycle guide (R32): what each step produced. */
export async function guideProgress(supabase: SupabaseClient<Database>, projectId: string) {
  const count = async (query: PromiseLike<{ count: number | null; error: unknown }>) => {
    const { count, error } = await query;
    if (error) throw new Error("guide progress");
    return count ?? 0;
  };
  const documents = (types: ("specification" | "review_sheet")[]) =>
    supabase
      .from("document")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId)
      .in("type", types)
      .neq("phase", "reference");
  const assessments = () =>
    supabase
      .from("assessment")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId);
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
}
