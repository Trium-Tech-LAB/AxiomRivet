import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { PIECE_KINDS } from "../contract/kinds";
import type { Database } from "../database.types";
import { requireUser } from "../supabase.server";
import { type SearchMode, searchMode } from "./config";
import {
  type FallbackReason,
  fuse,
  VectorSearchUnavailable,
  vectorCandidates,
} from "./hybrid.server";
import type { IndexDeps } from "./index.server";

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

type Client = SupabaseClient<Database>;
export type SearchHit =
  Database["public"]["Functions"]["search_project_fragments"]["Returns"][number];
/** How a search ran: the mode, and why a hybrid search answered with full text alone. */
export type ScreenSearch = { mode: SearchMode; fallback: FallbackReason | null };

/** The phases the vector index holds (the contract and its change orders). */
const VECTOR_PHASES: readonly string[] = ["contract", "change_order"];

/**
 * The search screen's query (R9): full text over the project's fragments, filtered in the
 * database before the limit, read with the caller's own rights. No model. In hybrid mode
 * (SEARCH_MODE=hybrid, off by default: step 28 did not measure it better), the vector index
 * proposes the nearest fragments of the contract and its change orders; they are read back by id
 * through the same filters and rights, and both lists are merged by reciprocal rank fusion. A
 * vector search that fails answers with full text alone, and says so.
 */
export async function searchProjectWith(
  supabase: Client,
  projectId: string,
  filters: SearchFilters,
  options: { mode?: SearchMode; deps?: IndexDeps } = {},
): Promise<{ hits: SearchHit[]; search: ScreenSearch }> {
  const mode = options.mode ?? searchMode();
  const search: ScreenSearch = { mode, fallback: null };
  if (!filters.q) return { hits: [], search };
  const where = {
    p_project_id: projectId,
    p_phase: filters.phase,
    p_work_package_id: filters.wp,
    p_piece_kind: filters.kind,
    p_effective_on: filters.on,
  };
  const { data, error } = await supabase.rpc("search_project_fragments", {
    ...where,
    p_query: filters.q,
  });
  if (error) throw new Error(error.message);
  if (mode !== "hybrid" || (filters.phase && !VECTOR_PHASES.includes(filters.phase)))
    return { hits: data, search };
  let vector: string[];
  try {
    // The read-back by id applies the screen's own date: a change order accepted with a future
    // effective date is a hit when the date filter reaches it, and flagged when none is set.
    vector = (
      await vectorCandidates(supabase, projectId, filters.q, options.deps, {
        changeOrders: "all",
      })
    ).map((r) => r.id);
  } catch (failure) {
    if (!(failure instanceof VectorSearchUnavailable)) throw failure;
    console.warn(`search screen fell back to full text (${failure.reason}): ${failure.message}`);
    return { hits: data, search: { mode, fallback: failure.reason } };
  }
  const known = new Set(data.map((h) => h.id));
  const missing = vector.filter((id) => !known.has(id));
  const extra = missing.length
    ? await supabase.rpc("search_project_fragments_by_ids", { ...where, p_ids: missing })
    : { data: [], error: null };
  if (extra.error) throw new Error(extra.error.message);
  const rows = new Map([...extra.data, ...data].map((h) => [h.id, h]));
  // Ids the filters left out of the read-back are simply not there.
  const order = fuse([data.map((h) => h.id), vector.filter((id) => rows.has(id))]);
  return { hits: order.flatMap((id) => rows.get(id) ?? []), search };
}

/** The search screen's hits, as searchProjectWith in the deployment's mode. */
export async function searchProject(
  supabase: Client,
  projectId: string,
  filters: SearchFilters,
  options: { mode?: SearchMode; deps?: IndexDeps } = {},
) {
  return (await searchProjectWith(supabase, projectId, filters, options)).hits;
}

export const searchFragmentsFn = createServerFn({ method: "GET" })
  .validator(searchSchema.extend({ projectId: z.uuid() }))
  .handler(async ({ data: { projectId, ...filters } }) => {
    const { supabase } = await requireUser();
    return searchProjectWith(supabase, projectId, filters);
  });
