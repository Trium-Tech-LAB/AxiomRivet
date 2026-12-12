// R118 live layer (evals/RETRIEVAL.md, sections 3.1 to 3.4): the majority of the repeats, the
// discordant pairs, the fall and inconclusive rules, the call count and the concurrency pool.
import { describe, expect, it } from "vitest";
import {
  inconclusive,
  itemCalls,
  majority,
  netLossFalls,
  pairs,
  pool,
} from "../../evals/lib/retrieval/live";

describe("majority", () => {
  it("is right in more than half of the repeats", () => {
    expect(majority([true, true, true, false, false])).toBe(true);
    expect(majority([true, true, false, false, false])).toBe(false);
    expect(majority([true, false])).toBe(false);
    expect(() => majority([])).toThrow();
  });
});

describe("pairs", () => {
  const base = new Map([
    ["a", true],
    ["b", true],
    ["c", false],
    ["d", false],
  ]);
  it("counts b (lost) and c (won) over the ids given", () => {
    const other = new Map([
      ["a", false],
      ["b", true],
      ["c", true],
      ["d", false],
    ]);
    expect(pairs(["a", "b", "c", "d"], base, other)).toEqual({
      b: 1,
      c: 1,
      lost: ["a"],
      won: ["c"],
    });
    expect(pairs(["b", "d"], base, other)).toEqual({ b: 0, c: 0, lost: [], won: [] });
  });
  it("refuses an id with no outcome", () => {
    expect(() => pairs(["e"], base, base)).toThrow(/no outcome for e/);
  });
});

describe("rules", () => {
  const p = (b: number, c: number) => ({ b, c, lost: [], won: [] });
  it("falls on a net loss of 2 or more, one net flip tolerated", () => {
    expect(netLossFalls(p(1, 0))).toBe(false);
    expect(netLossFalls(p(2, 0))).toBe(true);
    expect(netLossFalls(p(3, 1))).toBe(true);
    expect(netLossFalls(p(0, 5))).toBe(false);
  });
  it("calls A against A' inconclusive at a net difference of 2 either way", () => {
    expect(inconclusive(p(1, 0))).toBe(false);
    expect(inconclusive(p(0, 2))).toBe(true);
    expect(inconclusive(p(2, 0))).toBe(true);
  });
  it("asks an item A, each changed config and A' per repeat, nothing when unchanged", () => {
    expect(itemCalls(0, 5)).toBe(0);
    expect(itemCalls(1, 5)).toBe(15);
    expect(itemCalls(6, 5)).toBe(40);
  });
});

describe("pool", () => {
  it("keeps the order and at most `limit` tasks at once", async () => {
    let running = 0;
    let peak = 0;
    const tasks = Array.from({ length: 9 }, (_, i) => async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return i * 2;
    });
    expect(await pool(tasks, 3)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16]);
    expect(peak).toBe(3);
  });
  it("stops starting tasks after the first error and throws it", async () => {
    const started: number[] = [];
    const tasks = Array.from({ length: 6 }, (_, i) => async () => {
      started.push(i);
      if (i === 1) throw new Error("boom");
      return i;
    });
    await expect(pool(tasks, 1)).rejects.toThrow("boom");
    expect(started).toEqual([0, 1]);
  });
});
