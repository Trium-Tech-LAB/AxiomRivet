import { describe, expect, it } from "vitest";
import { type EngineRequest, runEngine } from "@/lib/checks/engine.server";
import { checkWithLean, type LeanInput, leanInputFor } from "@/lib/checks/lean.server";

// R25a with R25b in Lean: the linear pressure loss recomputed through Colebrook's equation, or 64
// / Re in laminar flow. Worked examples proved and refuted, a certificate and witnesses altered
// and rejected, a deviation too close to its threshold left to a person, then a differential test
// on seeded random inputs. The same values as engine/tests/friction.rs.

type Q = { value: string; unit: string };
const q = (value: string, unit: string): Q => ({ value, unit });

const water = (stated: string, extra: Record<string, Q> = {}) => ({
  velocity: q("1,5", "m/s"),
  diameter: q("100", "mm"),
  roughness: q("0,045", "mm"),
  viscosity: q("1", "mm2/s"),
  density: q("998", "kg/m3"),
  stated: q(stated, "Pa/m"),
  laminar_limit: q("2300", "1"),
  ...extra,
});

const air = (stated: string) => ({
  velocity: q("5", "m/s"),
  diameter: q("400", "mm"),
  roughness: q("0,15", "mm"),
  viscosity: q("15", "mm2/s"),
  density: q("1,2", "kg/m3"),
  stated: q(stated, "Pa/m"),
  laminar_limit: q("2300", "1"),
});

/** Air whose Colebrook root is exactly x = 6 (J = 1.5 Pa/m). */
const exactRoot = (stated: string) => ({
  velocity: q("3", "m/s"),
  diameter: q("0,1", "m"),
  roughness: q("0,00009139", "m"),
  viscosity: q("0,000015", "m2/s"),
  density: q("1,2", "kg/m3"),
  stated: q(stated, "Pa/m"),
  laminar_limit: q("2300", "1"),
});
const laminar = { velocity: q("0,1", "m/s"), diameter: q("20", "mm") };

function request(inputs: Record<string, Q>, comparator: "le" | "lt", threshold: Q): EngineRequest {
  return { rule: "friction_loss_consistency", inputs, requirement: { comparator, threshold } };
}

const EXAMPLES: [string, EngineRequest, EngineRequest][] = [
  [
    "water, relative threshold",
    request(water("215"), "le", q("2", "%")),
    request(water("230"), "le", q("2", "%")),
  ],
  [
    "air, absolute threshold",
    request(air("0,72"), "le", q("0,05", "Pa/m")),
    request(air("0,8"), "lt", q("0,05", "Pa/m")),
  ],
  [
    // x = 6 exactly on the witness grid: the engine widens the bracket around the root.
    "a root exactly on the witness grid",
    request(exactRoot("1,5"), "le", q("5", "%")),
    request(exactRoot("1,6"), "le", q("5", "%")),
  ],
  [
    "laminar flow",
    request(water("8", laminar), "le", q("1", "%")),
    request(water("8,2", laminar), "le", q("1", "%")),
  ],
];

async function leanInput(r: EngineRequest) {
  const outcome = await runEngine(r);
  const input = leanInputFor(r, outcome);
  if (!input) throw new Error(`engine decided nothing: ${outcome.reason}`);
  return { input, outcome };
}

describe("the friction loss in Lean (R25a with R25b)", () => {
  for (const [name, satisfied, violated] of EXAMPLES)
    it(`proves, refutes and rejects: ${name}`, { timeout: 180_000 }, async () => {
      const ok = await leanInput(satisfied);
      expect(ok.outcome.state).toBe("satisfied");
      const proved = await checkWithLean(ok.input);
      expect([proved.status, proved.reason], proved.output).toEqual(["proved", null]);
      const ko = await leanInput(violated);
      expect(ko.outcome.state).toBe("violated");
      const refuted = await checkWithLean(ko.input);
      expect([refuted.status, refuted.reason], refuted.output).toEqual(["refuted", null]);
      const altered = {
        ...ok.input,
        certificate: {
          ...ok.input.certificate,
          lhs: String(BigInt(ok.input.certificate.lhs) + 1n),
        },
        shown: undefined,
      };
      const rejected = await checkWithLean(altered);
      expect([rejected.status, rejected.reason]).toEqual(["rejected", "not_proved"]);
    });

  it("rejects witnesses that do not bracket the root", { timeout: 180_000 }, async () => {
    const { input } = await leanInput(EXAMPLES[0]?.[1] as EngineRequest);
    const [lo, hi] = input.wit ?? [];
    if (!lo || !hi) throw new Error("no witnesses");
    // Both witnesses below the root: g(x_hi) < 0, refused whatever the certificate says.
    const below: LeanInput = { ...input, wit: [{ num: "1", den: "1" }, lo] };
    const r1 = await checkWithLean(below);
    expect([r1.status, r1.reason]).toEqual(["rejected", "not_proved"]);
    // A denominator past 5000, which would make Lean raise to a power past 10000.
    const fine: LeanInput = {
      ...input,
      wit: [lo, { num: String(BigInt(hi.num) * 100n), den: String(BigInt(hi.den) * 100n) }],
    };
    const r2 = await checkWithLean(fine);
    expect([r2.status, r2.reason]).toEqual(["rejected", "not_proved"]);
    // A laminar claim on a turbulent flow.
    const r3 = await checkWithLean({ ...input, method: "frictionLaminar", wit: undefined });
    expect([r3.status, r3.reason]).toEqual(["rejected", "not_proved"]);
  });

  it("leaves a deviation too close to its threshold to a person", async () => {
    const r = request(water("219,07"), "le", q("2", "%"));
    const outcome = await runEngine(r);
    expect([outcome.state, outcome.reason]).toEqual(["not_verifiable", "too_close_to_decide"]);
    expect(leanInputFor(r, outcome)).toBeNull();
  });
});

/** Deterministic generator (mulberry32). */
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

const SEED = 20261207;

/** The loss in floating point (laminar, or Colebrook by bisection): only to place the cases. */
function floatLoss(v: number, d: number, eps: number, nu: number, rho: number) {
  if ((v * d) / nu < 2300) return (32 * nu * rho * v) / (d * d);
  const [a, b] = [eps / (3.7 * d), (2.51 * nu) / (v * d)];
  let [lo, hi] = [1e-6, 1e4];
  for (let k = 0; k < 200; k++) {
    const m = (lo + hi) / 2;
    if (m + 2 * Math.log10(a + b * m) < 0) lo = m;
    else hi = m;
  }
  const x = (lo + hi) / 2;
  return (rho * v * v) / (2 * d * x * x);
}

function randomCases(): EngineRequest[] {
  const next = generator(SEED);
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min));
  const hundredths = (x: number) => `${Math.floor(x / 100)},${String(x % 100).padStart(2, "0")}`;
  const out: EngineRequest[] = [];
  for (let i = 0; i < 16; i++) {
    const [v, d, eps, nu, rho] = [
      int(5, 600),
      int(15, 600),
      int(0, 500),
      int(50, 2000),
      int(1, 1000),
    ];
    // A stated loss within 15 % of the loss floating point finds, so that both outcomes occur.
    const j = floatLoss(v / 100, d / 1000, eps / 1e6, nu / 1e8, rho);
    const stated = Math.max(1, Math.round(j * (0.85 + 0.3 * next()) * 100));
    out.push(
      request(
        {
          velocity: q(hundredths(v), "m/s"),
          diameter: q(String(d), "mm"),
          roughness: q(`0,${String(eps).padStart(3, "0")}`, "mm"),
          viscosity: q(hundredths(nu), "mm2/s"),
          density: q(String(rho), "kg/m3"),
          stated: q(hundredths(stated), "Pa/m"),
          laminar_limit: q("2300", "1"),
        },
        next() < 0.5 ? "le" : "lt",
        q(String(int(1, 15)), "%"),
      ),
    );
  }
  return out;
}

const RANDOM = randomCases();

describe("differential test of R25a: engine against Lean", () => {
  it(`agrees on ${RANDOM.length} seeded cases (seed ${SEED})`, { timeout: 900_000 }, async () => {
    const rows: { engine: string; reason: string | null; lean: string | null }[] = [];
    for (let i = 0; i < RANDOM.length; i += 4)
      rows.push(
        ...(await Promise.all(
          RANDOM.slice(i, i + 4).map(async (r) => {
            const outcome = await runEngine(r);
            const input = leanInputFor(r, outcome);
            const lean = input ? await checkWithLean(input) : null;
            return { engine: outcome.state, reason: outcome.reason, lean: lean?.status ?? null };
          }),
        )),
      );
    for (const row of rows.filter((r) => r.lean !== null))
      expect(row.lean).toBe(row.engine === "satisfied" ? "proved" : "refuted");
    expect(
      rows
        .filter((r) => r.lean === null && r.reason !== "too_close_to_decide")
        .map((r) => r.reason),
    ).toEqual([]);
    expect(rows.some((r) => r.engine === "satisfied")).toBe(true);
    expect(rows.some((r) => r.engine === "violated")).toBe(true);
  });
});
