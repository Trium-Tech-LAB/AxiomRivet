import { describe, expect, it } from "vitest";
import { type EngineRequest, runEngine } from "@/lib/checks/engine.server";
import { checkWithLean, type LeanInput, leanInputFor } from "@/lib/checks/lean.server";

// R58 to R60 in Lean: a PoE budget, a battery and a loop, each proved and refuted on the worked
// examples of engine/tests/low_current.rs, a certificate altered by one unit and forged terms
// rejected.

type Q = { value: string; unit: string };
const q = (value: string, unit: string): Q => ({ value, unit });

const request = (
  rule: EngineRequest["rule"],
  inputs: Record<string, Q>,
  threshold: Q,
): EngineRequest => ({
  rule,
  inputs,
  requirement: { comparator: "ge", threshold },
});

/** 12 x 15.4 + 4 x 25.5 + 30 = 316.8 W. */
const switchOf = (budget: string): Record<string, Q> => ({
  budget: q(budget, "W"),
  "device.1.consumption": q("15,4", "W"),
  "device.1.count": q("12", "u"),
  "device.2.consumption": q("25,5", "W"),
  "device.2.count": q("4", "u"),
  "device.3.consumption": q("30", "W"),
});

/** 0.35 A x 72 h + 1.8 A x 30 min = 26.1 Ah. */
const battery = (capacity: string): Record<string, Q> => ({
  capacity: q(capacity, "Ah"),
  "load.1.current": q("350", "mA"),
  "load.1.duration": q("72", "h"),
  "load.2.current": q("1,8", "A"),
  "load.2.duration": q("30", "min"),
});

/** 38 + 42 + 45 = 125 devices. */
const loopOf = (capacity: string): Record<string, Q> => ({
  capacity: q(capacity, "u"),
  "device.1": q("38", "u"),
  "device.2": q("42", "u"),
  "device.3": q("45", "u"),
});

const EXAMPLES: [string, EngineRequest, EngineRequest][] = [
  [
    "PoE budget, relative reserve",
    request("power_budget", switchOf("370"), q("15", "%")),
    request("power_budget", switchOf("360"), q("15", "%")),
  ],
  [
    "power supply in amperes, absolute reserve",
    // 40 x 50 mA + 2 x 0.9 A = 3.8 A, plus 1 A.
    request(
      "power_budget",
      {
        budget: q("5", "A"),
        "device.1.consumption": q("50", "mA"),
        "device.1.count": q("40", "u"),
        "device.2.consumption": q("0,9", "A"),
        "device.2.count": q("2", "u"),
      },
      q("1", "A"),
    ),
    request(
      "power_budget",
      {
        budget: q("4,5", "A"),
        "device.1.consumption": q("50", "mA"),
        "device.1.count": q("40", "u"),
        "device.2.consumption": q("0,9", "A"),
        "device.2.count": q("2", "u"),
      },
      q("1", "A"),
    ),
  ],
  [
    "battery, coefficient as a margin",
    request("battery_autonomy", battery("38"), q("25", "%")),
    request("battery_autonomy", battery("26"), q("25", "%")),
  ],
  [
    "loop, reserve of addresses",
    request("loop_capacity", loopOf("128"), q("3", "u")),
    request("loop_capacity", loopOf("128"), q("10", "%")),
  ],
];

async function leanInput(r: EngineRequest) {
  const outcome = await runEngine(r);
  const input = leanInputFor(r, outcome);
  if (!input) throw new Error(`engine decided nothing: ${outcome.reason}`);
  return { input, outcome };
}

describe("low-current budgets, batteries and loops in Lean (R58 to R60)", () => {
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
          lhs: String(BigInt(ok.input.certificate.lhs) - 1n),
        },
        // Past the server's own comparison of the shown value, so that Lean judges it.
        shown: undefined,
      };
      const rejected = await checkWithLean(altered);
      expect([rejected.status, rejected.reason]).toEqual(["rejected", "not_proved"]);
    });

  it("rejects a product that is not a consumption times a number, or a current times a duration", {
    timeout: 120_000,
  }, async () => {
    const budget = await leanInput(EXAMPLES[0]?.[1] as EngineRequest);
    // A consumption times a number of occupants: not a power.
    const persons: LeanInput = {
      ...budget.input,
      ys: [{ kind: "linear", r: q("15,4", "W"), l: q("12", "pers") }],
      shown: undefined,
    };
    const r1 = await checkWithLean(persons);
    expect([r1.status, r1.reason]).toEqual(["rejected", "not_proved"]);
    const charge = await leanInput(EXAMPLES[2]?.[1] as EngineRequest);
    // A current times a length: not a charge.
    const metres: LeanInput = {
      ...charge.input,
      ys: [{ kind: "linear", r: q("350", "mA"), l: q("72", "m") }],
      shown: undefined,
    };
    const r2 = await checkWithLean(metres);
    expect([r2.status, r2.reason]).toEqual(["rejected", "not_proved"]);
  });
});
