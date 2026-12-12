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

/** Variants already written, by question and model: a screen reloads its search often. */
const CACHE_MS = 10 * 60 * 1000;
const CACHE_SIZE = 500;
const written = new Map<string, { at: number; variants: Variants }>();

/**
 * The variants of a question, read again from the last ten minutes' when the same model wrote
 * them for the same words. `strict`: a missing provider or the month's cap is thrown, for a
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
    const key = `${REFORMULATION_PROMPT_VERSION}\u0000${client.model}\u0000${question}`;
    const known = written.get(key);
    if (known && Date.now() - known.at < CACHE_MS) return known.variants;
    const answer = await client.reformulate(buildReformulationPrompt(question), question);
    const variants: Variants = {
      outcome: "written",
      texts: cleanVariants(question, answer.variants),
      model,
      prompt_version: REFORMULATION_PROMPT_VERSION,
    };
    written.delete(key);
    written.set(key, { at: Date.now(), variants });
    if (written.size > CACHE_SIZE) written.delete(written.keys().next().value as string);
    return variants;
  } catch (error) {
    if (options.strict && (error instanceof NoProviderError || error instanceof CallCapError))
      throw error;
    // The provider's message is not passed on: it might quote the request.
    console.warn(`reformulation failed: ${(error as Error).name}`);
    return { outcome: "failed", texts: [], model, prompt_version: REFORMULATION_PROMPT_VERSION };
  }
}

/** At most `cap` of the rows kept come from one group (a piece), while another group has rows. */
export type GroupCap<T> = { group: (row: T) => string; cap: number };

/**
 * The question's list (first) and each variant's, merged by reciprocal rank fusion (k = 60, as the
 * hybrid search), read by an id, `limit` kept. The question's own first half-limit hits always
 * keep their place: variants that agree on a loose passage never push out the question's best.
 * With `perGroup`, the free places go first to rows whose group holds fewer than `cap` rows kept,
 * then, only when none is left, to the others in the fused order (the assistant with reverse
 * questions: both sides of a contradiction stay sent, migration 20270211101100).
 */
export function fuseById<T>(
  lists: readonly (readonly T[])[],
  id: (row: T) => string,
  limit: number,
  perGroup?: GroupCap<T>,
): T[] {
  const rows = new Map<string, T>();
  for (const list of lists) for (const row of list) if (!rows.has(id(row))) rows.set(id(row), row);
  const order = fuse(lists.map((list) => list.map(id)));
  const kept = new Set((lists[0] ?? []).slice(0, Math.ceil(limit / 2)).map(id));
  const rest = order.filter((key) => !kept.has(key));
  if (perGroup) {
    const groupOf = (key: string) => perGroup.group(rows.get(key) as T);
    const count = new Map<string, number>();
    for (const key of kept) count.set(groupOf(key), (count.get(groupOf(key)) ?? 0) + 1);
    const over: string[] = [];
    for (const key of rest) {
      if (kept.size >= limit) break;
      const n = count.get(groupOf(key)) ?? 0;
      if (n >= perGroup.cap) {
        over.push(key);
        continue;
      }
      kept.add(key);
      count.set(groupOf(key), n + 1);
    }
    for (const key of over) if (kept.size < limit) kept.add(key);
  } else for (const key of rest.slice(0, limit - kept.size)) kept.add(key);
  return order.filter((key) => kept.has(key)).flatMap((key) => rows.get(key) ?? []);
}
