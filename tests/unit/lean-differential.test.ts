import { describe, expect, it } from "vitest";
import { type EngineRequest, runEngine } from "@/lib/checks/engine.server";
import { checkWithLean, leanInputFor } from "@/lib/checks/lean.server";

/** Deterministic generator (mulberry32): the same seed gives the same cases on every run. */
function generator(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED = 20261203;
const RANDOM_CASES = 60;
const COMPARATORS = ["le", "lt", "ge", "gt"] as const;
const MAX_COMPARATORS = ["le", "lt"] as const;

function decimal(next: () => number, maxInt: number, decimals: number): string {
  const int = Math.floor(next() * maxInt);
  const frac = Math.floor(next() * 10 ** decimals)
    .toString()
    .padStart(decimals, "0");
  return decimals > 0 ? `${int},${frac}` : String(Math.max(int, 1));
}

function cases(): { name: string; request: EngineRequest }[] {
  const next = generator(SEED);
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T;
  const out: { name: string; request: EngineRequest }[] = [];
  for (let i = 0; i < RANDOM_CASES; i++) {
    const kind = i % 5;
    if (kind === 0)
      out.push({
        name: `duct #${i}`,
        request: {
          rule: "duct_air_velocity_max",
          inputs: {
            flow: { value: decimal(next, 20000, 0), unit: pick(["m3/h", "l/s", "m3/s"]) },
            area: {
              value: `0,${String(1 + Math.floor(next() * 98)).padStart(2, "0")}`,
              unit: "m2",
            },
          },
          requirement: {
            comparator: pick(MAX_COMPARATORS),
            threshold: { value: decimal(next, 8, 1), unit: "m/s" },
          },
        },
      });
    else if (kind === 1)
      out.push({
        name: `pipe #${i}`,
        request: {
          rule: "pipe_water_velocity_max",
          inputs: {
            flow: { value: decimal(next, 30, 2), unit: pick(["l/s", "m3/h"]) },
            diameter: { value: String(15 + Math.floor(next() * 200)), unit: "mm" },
          },
          requirement: {
            comparator: pick(MAX_COMPARATORS),
            threshold: { value: decimal(next, 3, 1), unit: "m/s" },
          },
        },
      });
    else if (kind === 3)
      // Step 31: a minimum air velocity, with a tolerance that lowers it (to zero at most).
      out.push({
        name: `duct minimum with tolerance #${i}`,
        request: {
          rule: "duct_air_velocity_max",
          inputs: {
            flow: { value: decimal(next, 20000, 0), unit: pick(["m3/h", "l/s"]) },
            area: {
              value: `0,${String(1 + Math.floor(next() * 98)).padStart(2, "0")}`,
              unit: "m2",
            },
          },
          requirement: {
            comparator: pick(["ge", "gt"] as const),
            threshold: { value: decimal(next, 8, 1), unit: "m/s" },
            tolerance: { value: decimal(next, 3, 2), unit: "m/s" },
          },
        },
      });
    else if (kind === 4)
      out.push({
        name: `threshold with tolerance #${i}`,
        request: {
          rule: "threshold",
          inputs: { value: { value: decimal(next, 500, 2), unit: pick(["Pa", "kPa"]) } },
          requirement: {
            comparator: pick(COMPARATORS),
            threshold: { value: decimal(next, 500, 1), unit: "Pa" },
            tolerance: { value: decimal(next, 100, 1), unit: pick(["Pa", "kPa"]) },
          },
        },
      });
    else
      out.push({
        name: `threshold #${i}`,
        request: {
          rule: "threshold",
          inputs: { value: { value: decimal(next, 500, 2), unit: pick(["Pa", "kPa"]) } },
          requirement: {
            comparator: pick(COMPARATORS),
            threshold: { value: decimal(next, 500, 1), unit: "Pa" },
          },
        },
      });
  }
  // The boundary: the value equals the threshold exactly, for every comparator.
  for (const comparator of COMPARATORS)
    out.push({
      name: `threshold boundary ${comparator}`,
      request: {
        rule: "threshold",
        inputs: { value: { value: "0,05", unit: "kPa" } },
        requirement: { comparator, threshold: { value: "50", unit: "Pa" } },
      },
    });
  for (const comparator of MAX_COMPARATORS)
    out.push({
      name: `duct boundary ${comparator}`,
      request: {
        rule: "duct_air_velocity_max",
        inputs: { flow: { value: "2160", unit: "m3/h" }, area: { value: "0,20", unit: "m2" } },
        requirement: { comparator, threshold: { value: "3", unit: "m/s" } },
      },
    });
  // The boundary with a tolerance: the value equals the effective bound exactly.
  for (const comparator of MAX_COMPARATORS)
    out.push({
      name: `duct tolerance boundary ${comparator}`,
      request: {
        rule: "duct_air_velocity_max",
        // 2 167,2 m3/h in 0,20 m2 is 3,01 m/s: at most 3 m/s with a tolerance of 0,01 m/s.
        inputs: { flow: { value: "2 167,2", unit: "m3/h" }, area: { value: "0,20", unit: "m2" } },
        requirement: {
          comparator,
          threshold: { value: "3", unit: "m/s" },
          tolerance: { value: "0,01", unit: "m/s" },
        },
      },
    });
  for (const comparator of ["ge", "gt"] as const) {
    out.push({
      name: `duct minimum boundary ${comparator}`,
      request: {
        rule: "duct_air_velocity_max",
        // 1 800 m3/h in 0,25 m2 is 2 m/s: at least 2,5 m/s with a tolerance of 0,5 m/s.
        inputs: { flow: { value: "1 800", unit: "m3/h" }, area: { value: "0,25", unit: "m2" } },
        requirement: {
          comparator,
          threshold: { value: "2,5", unit: "m/s" },
          tolerance: { value: "0,5", unit: "m/s" },
        },
      },
    });
    out.push({
      name: `threshold floored boundary ${comparator}`,
      request: {
        rule: "threshold",
        // A tolerance larger than the minimum stops the effective bound at zero.
        inputs: { value: { value: "0", unit: "Pa" } },
        requirement: {
          comparator,
          threshold: { value: "50", unit: "Pa" },
          tolerance: { value: "0,06", unit: "kPa" },
        },
      },
    });
  }
  for (const comparator of MAX_COMPARATORS)
    out.push({
      name: `sound level boundary ${comparator}`,
      request: {
        rule: "threshold",
        inputs: { value: { value: "36", unit: "dB(A)" } },
        requirement: {
          comparator,
          threshold: { value: "35", unit: "dB(A)" },
          tolerance: { value: "1", unit: "dB(A)" },
        },
      },
    });
  return out;
}

const ALL = cases();
const BOUNDARY = ALL.filter((c) => c.name.includes("boundary")).length;

async function inBatches<T, R>(items: T[], size: number, run: (item: T) => Promise<R>) {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += size)
    results.push(...(await Promise.all(items.slice(i, i + size).map(run))));
  return results;
}

describe("differential test: engine against Lean", () => {
  it(`agrees on ${ALL.length} seeded cases (seed ${SEED}), ${BOUNDARY} of them at the boundary`, {
    timeout: 300_000,
  }, async () => {
    const rows = await inBatches(ALL, 6, async ({ name, request }) => {
      const outcome = await runEngine(request);
      const input = leanInputFor(request, outcome);
      const lean = input ? await checkWithLean(input) : null;
      return { name, engine: outcome.state, lean: lean?.status ?? null, reason: outcome.reason };
    });
    const decided = rows.filter((r) => r.lean !== null);
    const counts = {
      cases: rows.length,
      boundary: BOUNDARY,
      satisfied: rows.filter((r) => r.engine === "satisfied").length,
      violated: rows.filter((r) => r.engine === "violated").length,
      notVerifiable: rows.filter((r) => r.engine === "not_verifiable").length,
      checkedByLean: decided.length,
    };
    console.info(`differential engine/Lean: ${JSON.stringify(counts)}`);
    for (const row of decided)
      expect([row.name, row.lean], row.name).toEqual([
        row.name,
        row.engine === "satisfied" ? "proved" : "refuted",
      ]);
    // Undecided cases are only those the engine itself could not decide (pi bracketing).
    for (const row of rows.filter((r) => r.lean === null))
      expect(row.reason).toBe("pi_bound_inconclusive");
    expect(counts.satisfied).toBeGreaterThan(0);
    expect(counts.violated).toBeGreaterThan(0);
    const boundary = Object.fromEntries(
      rows.filter((r) => r.name.includes("boundary")).map((r) => [r.name, r.lean]),
    );
    expect(boundary).toEqual({
      "threshold boundary le": "proved",
      "threshold boundary lt": "refuted",
      "threshold boundary ge": "proved",
      "threshold boundary gt": "refuted",
      "duct boundary le": "proved",
      "duct boundary lt": "refuted",
      "duct tolerance boundary le": "proved",
      "duct tolerance boundary lt": "refuted",
      "duct minimum boundary ge": "proved",
      "duct minimum boundary gt": "refuted",
      "threshold floored boundary ge": "proved",
      "threshold floored boundary gt": "refuted",
      "sound level boundary le": "proved",
      "sound level boundary lt": "refuted",
    });
    // Tolerances and minimums are decided both ways, not only at the boundary.
    for (const family of ["duct minimum with tolerance", "threshold with tolerance"]) {
      const states = rows.filter((r) => r.name.startsWith(family)).map((r) => r.lean);
      expect(states, family).toContain("proved");
      expect(states, family).toContain("refuted");
    }
  });
});
