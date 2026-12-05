import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { PIECE_KINDS } from "../contract/kinds";
import type { Database } from "../database.types";
import { requireUser } from "../supabase.server";

export const PHASES = [
  "contract",
  "change_order",
  "execution",
  "review",
  "site_meeting",
  "reference",
] as const satisfies readonly Database["public"]["Enums"]["fragment_phase"][];

export const searchSchema = z.object({
  q: z.string().trim().max(500).optional(),
  phase: z.enum(PHASES).optional(),
  wp: z.uuid().optional(),
  kind: z.enum(PIECE_KINDS).optional(),
  on: z.iso.date().optional(),
});
export type SearchFilters = z.infer<typeof searchSchema>;

/**
 * The search screen's query (R9): full text over the project's fragments, filtered in the
 * database before the limit, read with the caller's own rights. No model, no vector index.
 */
export async function searchProject(
  supabase: SupabaseClient<Database>,
  projectId: string,
  filters: SearchFilters,
) {
  if (!filters.q) return [];
  const { data, error } = await supabase.rpc("search_project_fragments", {
    p_project_id: projectId,
    p_query: filters.q,
    p_phase: filters.phase,
    p_work_package_id: filters.wp,
    p_piece_kind: filters.kind,
    p_effective_on: filters.on,
  });
  if (error) throw new Error(error.message);
  return data;
}

export const searchFragmentsFn = createServerFn({ method: "GET" })
  .validator(searchSchema.extend({ projectId: z.uuid() }))
  .handler(async ({ data: { projectId, ...filters } }) => {
    const { supabase } = await requireUser();
    return searchProject(supabase, projectId, filters);
  });
