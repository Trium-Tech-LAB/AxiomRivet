import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";

/** The validated feature versions of the deployment, as "key/version" (current_validation). */
export async function validatedFeatures(db: SupabaseClient<Database>): Promise<Set<string>> {
  const { data, error } = await db
    .from("current_validation")
    .select("key, version")
    .eq("kind", "feature")
    .eq("status", "validated");
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((v) => `${v.key}/${v.version}`));
}

/**
 * A model proposal is indicative unless the version of its feature is validated. The version is
 * the number of the prompt version ("assess-5" is 5, as public.prompt_number reads it); a prompt
 * version without one is indicative.
 */
export function featureIndicative(
  validated: Set<string>,
  key:
    | "assessment"
    | "requirement_proposal"
    | "piece_classification"
    | "datasheet_comparison"
    | "datasheet_comparison_fire_safety"
    | "interface_proposal"
    | "site_decision_proposal"
    | "assistant"
    | "assistant_preset"
    | "remark_sort"
    | "tender_offer_items"
    | "tender_priced_equipment"
    | "tender_assistant"
    | "deliverable_pairing",
  promptVersion: string | null,
): boolean {
  const number = /^[a-z]+-([0-9]{1,6})$/.exec(promptVersion ?? "")?.[1];
  return !(number && validated.has(`${key}/${Number(number)}`));
}
