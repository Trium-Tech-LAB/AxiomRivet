import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import type { ReformulationModel } from "../llm";
import { databaseArms, type SearchArm } from "./arms";
import { searchArmsInForce } from "./arms.server";
import { type SearchMode, searchMode } from "./config";
import { fuse, VectorSearchUnavailable, vectorCandidates } from "./hybrid.server";
import { INDEXED_PHASES, type IndexDeps } from "./index.server";
import { keepsItsWording } from "./reformulation";
import { fuseById, variantsOf } from "./reformulation.server";
import type { ScreenSearch, SearchFilters, SearchHit } from "./screen";

// Server only: the vector search reaches Qdrant and the embedder, which a client bundle cannot hold.
type Client = SupabaseClient<Database>;

/** The screen's limit, as search_project_fragments' default. */
const SCREEN_LIMIT = 50;

type Options = {
  mode?: SearchMode;
  deps?: IndexDeps;
  arms?: readonly SearchArm[];
  /** The model of the reformulation (R117), resolved only when that arm is on. */
  reformulate?: () => Promise<ReformulationModel>;
};

/**
 * Whether the caller is a member of the project, at any level (`access_level`): the reformulation
 * is a model call, made only for the people of the project searched.
 */
async function membersOf(supabase: Client, projectId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("access_level", { p_project_id: projectId });
  if (error) throw new Error(error.message);
  return data !== null;
}

/**
 * The search screen's query (R9): full text over the project's fragments, filtered in the
 * database before the limit, read with the caller's own rights. No model. In hybrid mode
 * (SEARCH_MODE=hybrid, off by default: step 28 did not measure it better), the vector index
 * proposes the nearest fragments of the contract, its change orders and the regulations and
 * standards held as text (R17, maintainer 2026-12-16); they are read back by id
 * through the same filters and rights, and both lists are merged by reciprocal rank fusion. A
 * vector search that fails answers with full text alone, and says so. With the reformulation on
 * (R117) and the caller a member of the project, the query and each of its variants are searched
 * and the lists merged by the same fusion (anyone else gets the query alone, with no model call);
 * a query asking for a phrase or excluding a word is searched as written, and a failed call
 * answers with the query alone and says so. The vector search reads the query alone.
 */
export async function searchProjectWith(
  supabase: Client,
  projectId: string,
  filters: SearchFilters,
  options: Options = {},
): Promise<{ hits: SearchHit[]; search: ScreenSearch }> {
  const mode = options.mode ?? searchMode();
  const search: ScreenSearch = { mode, fallback: null, variants: null };
  if (!filters.q) return { hits: [], search };
  const where = {
    p_project_id: projectId,
    p_phase: filters.phase,
    p_work_package_id: filters.wp,
    p_piece_kind: filters.kind,
    p_effective_on: filters.on,
  };
  // R115-R117: the arms switched on for the deployment, unless the caller names them.
  const inForce = options.arms ?? (await searchArmsInForce(supabase));
  const arms = databaseArms(inForce);
  const query = async (text: string) => {
    const { data, error } = await supabase.rpc("search_project_fragments", {
      ...where,
      p_query: text,
      p_arms: arms,
    });
    if (error) throw new Error(error.message);
    return data;
  };
  let data = await query(filters.q);
  if (
    inForce.includes("reformulation") &&
    !keepsItsWording(filters.q) &&
    (await membersOf(supabase, projectId))
  ) {
    if (!options.reformulate) throw new Error("the reformulation needs its model");
    search.variants = await variantsOf(options.reformulate, filters.q);
    const lists = [data];
    for (const text of search.variants.texts) lists.push(await query(text));
    if (lists.length > 1) data = fuseById(lists, (h) => h.id, SCREEN_LIMIT);
  }
  const phases: readonly string[] = INDEXED_PHASES;
  if (mode !== "hybrid" || (filters.phase && !phases.includes(filters.phase)))
    return { hits: data, search };
  let vector: string[];
  try {
    // The read-back by id applies the screen's own date: a change order accepted with a future
    // effective date is a hit when the date filter reaches it, and flagged when none is set.
    vector = (
      await vectorCandidates(supabase, projectId, filters.q, options.deps, {
        changeOrders: "all",
        // The scope of the phase filter, so that the nearest passages of that phase fill the
        // vector depth; a search filtered on the contract or a change order does not wait for
        // the reference texts' points.
        scope: !filters.phase
          ? "with_reference"
          : filters.phase === "reference"
            ? "reference"
            : "contract",
      })
    ).map((r) => r.id);
  } catch (failure) {
    if (!(failure instanceof VectorSearchUnavailable)) throw failure;
    console.warn(`search screen fell back to full text (${failure.reason}): ${failure.message}`);
    return { hits: data, search: { ...search, fallback: failure.reason } };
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
  options: Options = {},
) {
  return (await searchProjectWith(supabase, projectId, filters, options)).hits;
}
