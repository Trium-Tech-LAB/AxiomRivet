// The exact one-sided McNemar test shared by the search measurements. No import: the server's
// image runs it (scripts/measure-questions.ts) without the test helpers.

/** P(X >= c) for X ~ Binomial(b + c, 1/2): the chance of c or more hybrid-only wins by luck. */
export function mcnemarOneSided(b: number, c: number): number {
  const n = b + c;
  if (n === 0) return 1;
  let tail = 0n;
  let choose = 1n; // C(n, 0)
  for (let i = 0; i <= n; i++) {
    if (i >= c) tail += choose;
    choose = (choose * BigInt(n - i)) / BigInt(i + 1);
  }
  // Exact to 15 digits whatever n: 2 ** n overflows a double beyond 1023 pairs.
  const SCALE = 10n ** 15n;
  return Number((tail * SCALE) / 2n ** BigInt(n)) / 1e15;
}
