import { describe, expect, it } from "vitest";
import { type EngineRequest, runEngine } from "@/lib/checks/engine.server";
import { checkWithLean, type LeanInput, leanInputFor } from "@/lib/checks/lean.server";

// R29a in Lean: the heat loss of a room recomputed, proved and refuted on the worked examples of
// engine/tests/heat_loss.rs, a certificate altered by one unit and a forged term rejected.

type Q = { value: string; unit: string };
const q = (value: string, unit: string): Q => ({ value, unit });

/** 39.5 W/K x 26 K = 1027 W. */
const room = (stated: string, air = true): Record<string, Q> => ({
  temperature_inside: q("19", "°C"),
  temperature_outside: q("-7", "°C"),
  stated: q(stated, "W"),
  "wall.1.transmittance": q("0,25", "W/(m2.K)"),
  "wall.1.area": q("30", "m2"),
  "wall.2.transmittance": q("1,4", "W/(m²·K)"),
  "wall.2.area": q("4", "m2"),
  "bridge.1.transmittance": q("0,6", "W/(m.K)"),
  "bridge.1.length": q("10", "m"),
  ...(air && { air_flow: q("60", "m3/h"), air_heat_capacity: q("0,34", "Wh/(m3.K)") }),
});

const request = (inputs: Record<string, Q>, threshold: Q): EngineRequest => ({
  rule: "heat_loss_consistency",
  inputs,
  requirement: { comparator: "le", threshold },
});

const EXAMPLES: [string, EngineRequest, EngineRequest][] = [
  [
    "relative threshold, with air",
    request(room("1050"), q("5", "%")),
    request(room("1100"), q("5", "%")),
  ],
  [
    "absolute threshold, without air",
    // 19.1 W/K x 26 K = 496.6 W.
    request(room("500", false), q("10", "W")),
    request(room("520", false), q("10", "W")),
  ],
];

async function leanInput(r: EngineRequest) {
  const outcome = await runEngine(r);
  const input = leanInputFor(r, outcome);
  if (!input) throw new Error(`engine decided nothing: ${outcome.reason}`);
  return { input, outcome };
}

describe("the heat loss of a room in Lean (R29a)", () => {
  for (const [name, satisfied, violated] of EXAMPLES)
    it(`proves, refutes and rejects: ${name}`, { timeout: 120_000 }, async () => {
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

  it("rejects a term that is no conductance and an air term without its capacity", {
    timeout: 120_000,
  }, async () => {
    const { input } = await leanInput(EXAMPLES[0]?.[1] as EngineRequest);
    // A wall's U times a length: not W/K.
    const forged: LeanInput = {
      ...input,
      xs: [{ kind: "linear", r: q("0,25", "W/(m2.K)"), l: q("30", "m") }],
      shown: undefined,
    };
    const r1 = await checkWithLean(forged);
    expect([r1.status, r1.reason]).toEqual(["rejected", "not_proved"]);
    const r2 = await checkWithLean({ ...input, ins: input.ins?.slice(0, 4), shown: undefined });
    expect([r2.status, r2.reason]).toEqual(["rejected", "not_proved"]);
  });
});
