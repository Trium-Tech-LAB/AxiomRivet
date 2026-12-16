import type { SupabaseClient } from "@supabase/supabase-js";
import { quotedArticles, searchCandidates } from "../assessment/assess.server";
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

/** Distinct words of a passage searched in full text, at most. */
export const FULL_TEXT_WORDS = 48;

/**
 * The full-text query of a passage: its first distinct words, in order, up to FULL_TEXT_WORDS
 * (numbers and article numbers kept). A deliverable's passage can hold hundreds of words, and the
 * cover-density rank of an OR of all of them over thousands of passages runs past the statement
 * timeout; a remark, which the same search was built for, holds a few dozen.
 */
export function fullTextQuery(text: string, words = FULL_TEXT_WORDS): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const word of text.match(/[\p{L}\p{N}](?:[\p{L}\p{N}.'’-]*[\p{L}\p{N}])?/gu) ?? []) {
    const key = word.toLocaleLowerCase("fr");
    // A one-letter word is noise; a one-digit number may be an article ("article 4").
    if ((key.length < 2 && !/^\p{N}$/u.test(key)) || seen.has(key)) continue;
    seen.add(key);
    kept.push(word);
    if (kept.length >= words) break;
  }
  return kept.join(" ");
}

/**
 * R142: the passages of the contract and of the standards that deal with the subject of a
 * passage of a deliverable, searched with the caller's own rights. No model is called.
 *
 * - The contract side is searched exactly as a remark's candidates (`searchCandidates`): the
 *   articles the passage quotes, then any of its first distinct words in full text
 *   (`fullTextQuery`), merged with the vector index, which reads the whole passage, by reciprocal
 *   rank fusion in hybrid mode.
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
  const query = fullTextQuery(text);
  const contract = await searchCandidates(supabase, projectId, query, null, {
    mode,
    deps: options.deps,
    arms,
    vectorQuery: text,
    // The articles the whole passage quotes, not only its first distinct words.
    articles: quotedArticles(text),
  });
  const { data, error } = await supabase.rpc("search_reference_passages", {
    p_project_id: projectId,
    p_query: query,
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
