// R118 live layer (evals/RETRIEVAL.md, sections 3.1, 3.3 and 3.4): the deployment's model answers
// through the real pipeline. Pure functions here (majority, pairs, the fall rules); the run itself
// is `pnpm eval:retrieval live` (evals/retrieval.ts). Fabricated data only.

/** A question's outcome over its repeats: right in the majority of them. */
export function majority(outcomes: readonly boolean[]): boolean {
  if (outcomes.length === 0) throw new Error("no outcome");
  return outcomes.filter(Boolean).length * 2 > outcomes.length;
}

/** Discordant pairs between a baseline and a config, keyed by item id. */
export type Pair = {
  /** Right under the baseline, wrong under the config. */
  b: number;
  /** Wrong under the baseline, right under the config. */
  c: number;
  lost: string[];
  won: string[];
};

/** Pairs over the ids of `ids`, both maps holding each of them. */
export function pairs(
  ids: readonly string[],
  base: ReadonlyMap<string, boolean>,
  other: ReadonlyMap<string, boolean>,
): Pair {
  const out: Pair = { b: 0, c: 0, lost: [], won: [] };
  for (const id of ids) {
    const x = base.get(id);
    const y = other.get(id);
    if (x === undefined || y === undefined) throw new Error(`no outcome for ${id}`);
    if (x && !y) {
      out.b++;
      out.lost.push(id);
    } else if (!x && y) {
      out.c++;
      out.won.push(id);
    }
  }
  return out;
}

/** Rule 3 of section 3.1: a net loss of 2 or more falls; one net flip is tolerated. */
export const netLossFalls = (p: Pair) => p.b - p.c >= 2;

/** Section 3.1: `none` against itself (A against A') differing by 2 or more is inconclusive. */
export const inconclusive = (p: Pair) => Math.abs(p.b - p.c) >= 2;

/** Runs tasks with at most `limit` at once; the first error stops new tasks and is thrown. */
export async function pool<T>(tasks: readonly (() => Promise<T>)[], limit: number): Promise<T[]> {
  const out: T[] = new Array(tasks.length);
  let next = 0;
  let failed: unknown = null;
  const worker = async () => {
    while (failed === null && next < tasks.length) {
      const i = next++;
      try {
        out[i] = await (tasks[i] as () => Promise<T>)();
      } catch (error) {
        failed ??= error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, tasks.length)) }, worker));
  if (failed !== null) throw failed;
  return out;
}

/** Calls of an item asked under some changed configs: A, each changed config and A', per repeat. */
export const itemCalls = (changedConfigs: number, repeats: number) =>
  changedConfigs === 0 ? 0 : repeats * (2 + changedConfigs);
