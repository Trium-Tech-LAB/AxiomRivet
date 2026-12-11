// R117: one bounded call rewrites a question into variants. The question itself is always
// searched; a call that fails leaves it searched alone, and the caller says so.
import { CallCapError, NoProviderError, type ReformulationModel } from "../llm";
import { fuse } from "./hybrid.server";
import {
  buildReformulationPrompt,
  cleanVariants,
  REFORMULATION_PROMPT_VERSION,
  type Variants,
} from "./reformulation";

/**
 * The variants of a question. `strict`: a missing provider or the month's cap is thrown, for a
 * caller that needs the model anyway (the assistant); otherwise any failure answers `failed`.
 */
export async function variantsOf(
  resolve: () => Promise<ReformulationModel>,
  question: string,
  options: { strict?: boolean } = {},
): Promise<Variants> {
  let model: string | null = null;
  try {
    const client = await resolve();
    model = client.model;
    const answer = await client.reformulate(buildReformulationPrompt(question), question);
    return {
      outcome: "written",
      texts: cleanVariants(question, answer.variants),
      model,
      prompt_version: REFORMULATION_PROMPT_VERSION,
    };
  } catch (error) {
    if (options.strict && (error instanceof NoProviderError || error instanceof CallCapError))
      throw error;
    // The provider's message is not passed on: it might quote the request.
    console.warn(`reformulation failed: ${(error as Error).name}`);
    return { outcome: "failed", texts: [], model, prompt_version: REFORMULATION_PROMPT_VERSION };
  }
}

/**
 * The question's list and each variant's, merged by reciprocal rank fusion (k = 60, as the hybrid
 * search), read by an id; the question's list first on a tie.
 */
export function fuseById<T>(lists: readonly (readonly T[])[], id: (row: T) => string): T[] {
  const rows = new Map<string, T>();
  for (const list of lists) for (const row of list) if (!rows.has(id(row))) rows.set(id(row), row);
  return fuse(lists.map((list) => list.map(id))).flatMap((key) => rows.get(key) ?? []);
}
