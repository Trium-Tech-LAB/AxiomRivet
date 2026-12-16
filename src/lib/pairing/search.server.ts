import type { SupabaseClient } from "@supabase/supabase-js";
import { searchCandidates } from "../assessment/assess.server";
import type { Database } from "../database.types";
import { databaseArms, type SearchArm } from "../search/arms";
import { searchArmsInForce } from "../search/arms.server";
import { type SearchMode, searchMode } from "../search/config";
import {
  type FallbackReason,
  fuse,
  VectorSearchUnavailable,
  vectorCandidates,
} from "../search/hybrid.server";
import type { IndexDeps } from "../search/index.server";

type Client = SupabaseClient<Database>;

/** Passages of the contract proposed for one passage of a deliverable, as a remark's candidates. */
export const CONTRACT_PROPOSALS = 8;
/** Passages of the reference texts (R17) proposed for one passage of a deliverable. */
export const REFERENCE_PROPOSALS = 5;

/** What one search found, best first on each side, and how each side was searched. */
export type PairingSearch = {
  mode: SearchMode;
  contract: string[];
  reference: string[];
  contractFallback: FallbackReason | null;
  referenceFallback: FallbackReason | null;
};

type Options = { mode?: SearchMode; deps?: IndexDeps; arms?: readonly SearchArm[] };

/**
 * R140: the passages of the contract and of the standards that deal with the subject of a
 * passage of a deliverable, searched with the caller's own rights. No model is called.
 *
 * - The contract side is searched exactly as a remark's candidates (`searchCandidates`): the
 *   articles the passage quotes, then any word of the passage in full text, merged with the
 *   vector index by reciprocal rank fusion in hybrid mode.
 * - The standards side is searched the same way over the reference texts: any word of the
 *   passage in full text (`search_reference_passages`), merged in hybrid mode with the vector
 *   index of the reference texts. A side whose vector search cannot answer (Qdrant down, the
 *   model missing, the reference texts not indexed yet) answers with full text alone and says why.
 *
 * Similarity is all this finds: two passages about the same flow read alike whatever their
 * figures. Nothing here says whether the deliverable meets a passage.
 */
export async function searchSourcesFor(
  supabase: Client,
  projectId: string,
  text: string,
  options: Options = {},
): Promise<PairingSearch> {
  const mode = options.mode ?? searchMode();
  const arms = options.arms ?? (await searchArmsInForce(supabase));
  const contract = await searchCandidates(supabase, projectId, text, null, {
    mode,
    deps: options.deps,
    arms,
  });
  const { data, error } = await supabase.rpc("search_reference_passages", {
    p_project_id: projectId,
    p_query: text,
    p_limit: REFERENCE_PROPOSALS,
    p_arms: databaseArms(arms),
  });
  if (error) throw new Error(error.message);
  let reference = (data ?? []).map((r) => r.id);
  let referenceFallback: FallbackReason | null = null;
  if (mode === "hybrid") {
    try {
      const vector = await vectorCandidates(supabase, projectId, text, options.deps, {
        scope: "reference",
      });
      reference = fuse([reference, vector.map((r) => r.id)]).slice(0, REFERENCE_PROPOSALS);
    } catch (failure) {
      if (!(failure instanceof VectorSearchUnavailable)) throw failure;
      referenceFallback = failure.reason;
      console.warn(
        `pairing search fell back to full text for the standards (${failure.reason}): ${failure.message}`,
      );
    }
  }
  return {
    mode,
    contract: contract.candidates.map((c) => c.id).slice(0, CONTRACT_PROPOSALS),
    reference,
    contractFallback: contract.search.fallback,
    referenceFallback,
  };
}
