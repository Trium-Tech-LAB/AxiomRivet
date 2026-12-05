// R44 (step 56 of docs/PLAN-v3.md): one cell of the interface matrix, counted from the list it
// opens, so that a count never differs from its list. Pure.

export type Pair = [string, string];

type Sided = { sideA: string; sideB: string; review: string; flag?: unknown };

/** Whether an item lies between the two packages of the pair, in either order. */
export const inPair = (item: Sided, [a, b]: Pair) =>
  (item.sideA === a && item.sideB === b) || (item.sideA === b && item.sideB === a);

/**
 * The cell of a pair: the items it lists (validated and still proposed, never rejected), their
 * counts by review, the flagged ones among them, and the rejected ones counted apart.
 */
export function cellOf<T extends Sided>(items: T[], pair: Pair) {
  const between = items.filter((i) => inPair(i, pair));
  const listed = between.filter((i) => i.review !== "rejected");
  return {
    listed,
    validated: listed.filter((i) => i.review === "validated").length,
    proposed: listed.filter((i) => i.review === "proposed").length,
    flagged: listed.filter((i) => Boolean(i.flag)).length,
    rejected: between.length - listed.length,
  };
}
