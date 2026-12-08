import { describe, expect, it } from "vitest";
import { type EngineRequest, runEngine } from "@/lib/checks/engine.server";
import {
  checkWithLean,
  generateData,
  type LeanInput,
  leanInputFor,
} from "@/lib/checks/lean.server";

// R26 with R25b in Lean: the level of a sum of bands, the level in a room and the attenuation
// chain. For each, a fabricated worked example the engine finds satisfied and Lean proves, one it
// finds violated and Lean refutes, a certificate altered by one unit that Lean rejects; an altered
// bracket and an altered level shown rejected; a level too close to its bound left to a person;
// then a differential test on seeded random inputs. The same values as engine/tests/acoustics.rs.

type Q = { value: string; unit: string };
const q = (value: string, unit: string): Q => ({ value, unit });

function request(
  rule: EngineRequest["rule"],
  inputs: Record<string, Q>,
  comparator: "le" | "lt" | "ge" | "gt",
  threshold: Q,
): EngineRequest {
  return { rule, inputs, requirement: { comparator, threshold } };
}

/** 43.8, 56.4, 60 and 56.2 dB: 62.7356 dB(A). */
const octaves = {
  "band.1.level": q("70", "dB"),
  "band.1.weighting": q("-26,2", "dB"),
  "band.2.level": q("65", "dB"),
  "band.2.weighting": q("−8,6", "dB"),
  "band.3.level": q("60", "dB"),
  "band.4.level": q("55", "dB"),
  "band.4.weighting": q("1,2", "dB"),
};

/** 60 + 10 log10(2 / (4 pi 1.5^2) + 4 / 20): 54.325 dB(A). */
const room = {
  "band.1.level": q("60", "dB"),
  directivity: q("2", "1"),
  distance: q("1,5", "m"),
  room_constant: q("20", "m2"),
};

/** 75 - 12 - 20.5: 42.5 dB. */
const path = {
  source_level: q("75", "dB"),
  "attenuation.1": q("12", "dB"),
  "attenuation.2": q("20,5", "dB"),
};

/** The same bands written with zeros past the second decimal, which carry no precision. */
const octavesZeros = {
  ...octaves,
  "band.1.level": q("70,000", "dB"),
  "band.1.weighting": q("-26,200", "dB"),
  "band.3.level": q("60.0000", "dB"),
};

const EXAMPLES: [string, EngineRequest, EngineRequest][] = [
  [
    "A-weighted sum of octave bands",
    request("sound_level_sum", octaves, "le", q("63", "dB(A)")),
    request("sound_level_sum", octaves, "le", q("62", "dB(A)")),
  ],
  [
    "minimum level of a sum",
    request("sound_level_sum", octaves, "ge", q("62,7", "dB(A)")),
    request("sound_level_sum", octaves, "gt", q("62,74", "dB(A)")),
  ],
  [
    "level in a room",
    request("sound_room_level", room, "le", q("55", "dB(A)")),
    request("sound_room_level", room, "le", q("35", "dB(A)")),
  ],
  [
    "attenuation chain",
    request("sound_attenuation_chain", path, "le", q("45", "dB(A)")),
    request("sound_attenuation_chain", path, "le", q("40", "dB(A)")),
  ],
  [
    "zeros past the second decimal (60.000 dB)",
    request("sound_level_sum", octavesZeros, "le", q("63,000", "dB(A)")),
    request("sound_level_sum", octavesZeros, "le", q("62,000", "dB(A)")),
  ],
];

async function leanInput(r: EngineRequest) {
  const outcome = await runEngine(r);
  const input = leanInputFor(r, outcome);
  if (!input) throw new Error(`engine decided nothing: ${outcome.reason}`);
  return { input, outcome };
}

/** The input with one bracket moved by one unit of its last digit. */
function moved(input: LeanInput, index: number, by: bigint): LeanInput {
  const wit = [...(input.wit ?? [])];
  const w = wit[index];
  if (!w) throw new Error("no such bracket");
  wit[index] = { num: String(BigInt(w.num) + by), den: w.den };
  return { ...input, wit };
}

describe("acoustic levels in Lean (R26 with R25b)", () => {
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
      };
      const rejected = await checkWithLean(altered);
      expect([rejected.status, rejected.reason]).toEqual(["rejected", "not_proved"]);
    });

  it("rejects a bracket that does not bracket its power of ten", { timeout: 120_000 }, async () => {
    const { input } = await leanInput(EXAMPLES[0]?.[1] as EngineRequest);
    // The upper end of the first band lowered by one unit: below 10^4.38, no longer an upper
    // bound.
    const result = await checkWithLean(moved(input, 1, -1n));
    expect([result.status, result.reason]).toEqual(["rejected", "not_proved"]);
    // The lower end of the bound raised above 10^6.3.
    const bound = (input.xs?.length ?? 0) * 2;
    const raised = await checkWithLean(
      moved(moved(input, bound, 10n ** 12n), bound + 1, 10n ** 12n),
    );
    expect([raised.status, raised.reason]).toEqual(["rejected", "not_proved"]);
  });

  it("rejects a level shown that is not the level rounded up", { timeout: 120_000 }, async () => {
    const { input } = await leanInput(EXAMPLES[0]?.[1] as EngineRequest);
    expect(input.ins?.[0]).toEqual(q("62,74", "dB(A)"));
    const shown = input.shown as NonNullable<LeanInput["shown"]>;
    // 62.73 is below the level: Lean refuses it even with every other part unchanged.
    const lower = await checkWithLean({
      ...input,
      ins: [q("62,73", "dB(A)")],
      shown: { ...shown, value: { num: "6273", den: "100" } },
    });
    expect([lower.status, lower.reason]).toEqual(["rejected", "not_proved"]);
  });

  it("leaves a level too close to its bound to a person", async () => {
    // One band of 53 dB against at most 53: 10^5.3 is no rational, no bracket decides.
    const r = request("sound_level_sum", { "band.1.level": q("53", "dB") }, "le", q("53", "dB(A)"));
    const outcome = await runEngine(r);
    expect([outcome.state, outcome.reason]).toEqual(["not_verifiable", "too_close_to_decide"]);
    expect(leanInputFor(r, outcome)).toBeNull();
  });

  it("writes a negative weighting as dBNeg, refused anywhere but a band", {
    timeout: 120_000,
  }, async () => {
    const { input } = await leanInput(EXAMPLES[0]?.[1] as EngineRequest);
    const data = generateData(input) ?? "";
    expect(data).toContain("{ num := 262, scale := 1, unit := .dBNeg }");
    expect(data).toContain("{ num := 86, scale := 1, unit := .dBNeg }");
    expect(data).not.toMatch(/[-−]\s*(26|8)/);
    // A negative source level forged into the chain: Lean refuses it.
    const chain = await leanInput(EXAMPLES[3]?.[1] as EngineRequest);
    const forged = await checkWithLean({
      ...chain.input,
      xs: [{ kind: "q", x: q("-75", "dB") }],
    });
    expect([forged.status, forged.reason]).toEqual(["rejected", "not_proved"]);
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

function randomCases(): { name: string; request: EngineRequest }[] {
  const next = generator(SEED);
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T;
  const hundredths = (min: number, max: number) => {
    const x = min + Math.floor(next() * (max - min));
    const sign = x < 0 ? "-" : "";
    return `${sign}${Math.floor(Math.abs(x) / 100)},${String(Math.abs(x) % 100).padStart(2, "0")}`;
  };
  const any = ["le", "lt", "ge", "gt"] as const;
  const out: { name: string; request: EngineRequest }[] = [];
  for (let i = 0; i < 8; i++) {
    const n = 1 + Math.floor(next() * 5);
    const inputs: Record<string, Q> = {};
    for (let b = 1; b <= n; b++) {
      inputs[`band.${b}.level`] = q(hundredths(3000, 9500), "dB");
      if (next() < 0.7) inputs[`band.${b}.weighting`] = q(hundredths(-3000, 300), "dB");
    }
    out.push({
      name: `sum #${i}`,
      request: request("sound_level_sum", inputs, pick(any), q(hundredths(4000, 9500), "dB(A)")),
    });
    out.push({
      name: `room #${i}`,
      request: request(
        "sound_room_level",
        {
          ...inputs,
          directivity: q(pick(["1", "2", "4", "8"]), "1"),
          distance: q(hundredths(50, 1500), "m"),
          room_constant: q(hundredths(500, 20000), "m2"),
        },
        pick(any),
        q(hundredths(2000, 9000), "dB(A)"),
      ),
    });
    out.push({
      name: `chain #${i}`,
      request: request(
        "sound_attenuation_chain",
        {
          source_level: q(hundredths(7000, 10000), "dB"),
          "attenuation.1": q(hundredths(0, 2000), "dB"),
          "attenuation.2": q(hundredths(0, 2000), "dB"),
        },
        pick(any),
        q(hundredths(3000, 7000), "dB(A)"),
      ),
    });
  }
  return out;
}

const RANDOM = randomCases();

describe("differential test of R26: engine against Lean", () => {
  it(`agrees on ${RANDOM.length} seeded cases (seed ${SEED})`, { timeout: 900_000 }, async () => {
    const rows: { name: string; engine: string; reason: string | null; lean: string | null }[] = [];
    for (let i = 0; i < RANDOM.length; i += 4)
      rows.push(
        ...(await Promise.all(
          RANDOM.slice(i, i + 4).map(async ({ name, request: r }) => {
            const outcome = await runEngine(r);
            const input = leanInputFor(r, outcome);
            const lean = input ? await checkWithLean(input) : null;
            return {
              name,
              engine: outcome.state,
              reason: outcome.reason,
              lean: lean?.status ?? null,
            };
          }),
        )),
      );
    for (const row of rows.filter((r) => r.lean !== null))
      expect([row.name, row.lean]).toEqual([
        row.name,
        row.engine === "satisfied" ? "proved" : "refuted",
      ]);
    // Undecided only when too close: never another refusal of a generated input.
    expect(
      rows.filter((r) => r.lean === null && r.reason !== "too_close_to_decide").map((r) => r.name),
    ).toEqual([]);
    expect(rows.some((r) => r.engine === "satisfied")).toBe(true);
    expect(rows.some((r) => r.engine === "violated")).toBe(true);
  });
});
