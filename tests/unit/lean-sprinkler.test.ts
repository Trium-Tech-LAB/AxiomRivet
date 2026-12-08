import { describe, expect, it } from "vitest";
import { type EngineRequest, runEngine } from "@/lib/checks/engine.server";
import { checkWithLean, type LeanInput, leanInputFor } from "@/lib/checks/lean.server";

// R65 to R67 in Lean: a design flow, the discharge of a head decided by squaring, the pressure
// along the most remote path, the Hazen-Williams loss bracketed by integer powers, a water supply
// and a tank, each proved and refuted on the worked examples of engine/tests/sprinkler.rs, a
// certificate altered by one unit rejected, forged rounding, brackets and terms rejected.

type Q = { value: string; unit: string };
const q = (value: string, unit: string): Q => ({ value, unit });

function request(
  rule: EngineRequest["rule"],
  inputs: Record<string, Q>,
  threshold: Q,
  comparator: EngineRequest["requirement"]["comparator"] = "ge",
): EngineRequest {
  return { rule, inputs, requirement: { comparator, threshold } };
}

/** 6 mm/min on 150 m2 and a hose allowance of 250 l/min: 1150 l/min. */
const design = (flow: string): Record<string, Q> => ({
  design_flow: q(flow, "l/min"),
  "design_area.1.density": q("6", "mm/min"),
  "design_area.1.area": q("150", "m2"),
  "allowance.1": q("250", "l/min"),
});

/** 151 992 Pa along the most remote path. */
const path = (available: string): Record<string, Q> => ({
  available_pressure: q(available, "bar"),
  density: q("998", "kg/m3"),
  "section.1.loss_per_m": q("1200", "Pa/m"),
  "section.1.length": q("40", "m"),
  "fitting.1.zeta": q("0,5", "1"),
  "fitting.1.velocity": q("4", "m/s"),
  "component.1": q("0,5", "bar"),
  "component.2": q("0,3", "bar"),
  "component.3": q("0,2", "bar"),
});

const head = (k: string, pressure: string): Record<string, Q> => ({
  k_factor: q(k, "l/min/bar^0.5"),
  pressure: q(pressure, "bar"),
});

/** Q = 300 l/min, C = 120, d = 52.5 mm: J = 1382.83 Pa/m. */
const pipe = (stated: string): Record<string, Q> => ({
  flow: q("300", "l/min"),
  diameter: q("52,5", "mm"),
  coefficient: q("120", "1"),
  stated: q(stated, "Pa/m"),
});

const supply = (pressure: string): Record<string, Q> => ({
  supply_pressure: q(pressure, "bar"),
  demand_pressure: q("6,4", "bar"),
});

/** 1200 l/min for 90 min: 108 m3. */
const tank = (volume: string, duration = q("90", "min")): Record<string, Q> => ({
  tank_volume: q(volume, "m3"),
  flow: q("1200", "l/min"),
  duration,
});

const EXAMPLES: [string, EngineRequest, EngineRequest][] = [
  [
    "design flow, relative reserve",
    request("sprinkler_design_flow", design("1210"), q("5", "%")),
    request("sprinkler_design_flow", design("1200"), q("5", "%")),
  ],
  [
    "head discharge, K and pressure",
    request("head_discharge", head("80", "0,5"), q("56", "l/min")),
    request("head_discharge", head("80", "0,5"), q("57", "l/min")),
  ],
  [
    "head discharge, exactly the minimum",
    request("head_discharge", head("80", "1"), q("80", "l/min")),
    request("head_discharge", head("80", "1"), q("80", "l/min"), "gt"),
  ],
  [
    "most remote path, absolute reserve",
    request("sprinkler_pressure_vs_path", path("1,6"), q("0,05", "bar")),
    request("sprinkler_pressure_vs_path", path("1,55"), q("0,05", "bar")),
  ],
  [
    "Hazen-Williams loss, absolute threshold",
    request("hazen_williams_consistency", pipe("1380"), q("5", "Pa/m"), "le"),
    request("hazen_williams_consistency", pipe("1400"), q("5", "Pa/m"), "le"),
  ],
  [
    "Hazen-Williams loss, relative threshold",
    request("hazen_williams_consistency", pipe("1400"), q("2", "%"), "le"),
    request("hazen_williams_consistency", pipe("1400"), q("1", "%"), "lt"),
  ],
  [
    "water supply against its demand",
    request("water_supply_vs_demand", supply("7,2"), q("10", "%")),
    request("water_supply_vs_demand", supply("7"), q("10", "%")),
  ],
  [
    "tank against flow times duration, in minutes",
    request("tank_volume", tank("120"), q("10", "%")),
    request("tank_volume", tank("110"), q("10", "%")),
  ],
  [
    "tank against flow times duration, in hours",
    request("tank_volume", tank("108", q("1,5", "h")), q("0", "m3")),
    request("tank_volume", tank("107", q("1,5", "h")), q("0", "m3")),
  ],
];

async function leanInput(r: EngineRequest) {
  const outcome = await runEngine(r);
  const input = leanInputFor(r, outcome);
  if (!input) throw new Error(`engine decided nothing: ${outcome.reason}`);
  return { input, outcome };
}

describe("sprinkler rules in Lean (R65 to R67)", () => {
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
        // Past the server's own comparison of the shown value, so that Lean judges it.
        shown: undefined,
      };
      const rejected = await checkWithLean(altered);
      expect([rejected.status, rejected.reason]).toEqual(["rejected", "not_proved"]);
    });

  it("rejects a discharge shown rounded up, rounded down by one, or taken for another head", {
    timeout: 180_000,
  }, async () => {
    const { input, outcome } = await leanInput(EXAMPLES[1]?.[1] as EngineRequest);
    const shown = input.ins?.[2];
    if (!shown || !input.ins) throw new Error("no discharge");
    // K 80 at 0.5 bar: 56.5685.../60000 = 0.000942809041582...: twelve decimals, rounded down.
    expect(shown.value).toBe("0,000942809041");
    const ulp = (n: number) => {
      const digits = shown.value.replace(",", "");
      return `0,${String(BigInt(digits) + BigInt(n)).padStart(12, "0")}`;
    };
    for (const forged of [ulp(1), ulp(-1)]) {
      const wrong: LeanInput = {
        ...input,
        ins: [input.ins[0] as Q, input.ins[1] as Q, { ...shown, value: forged }],
        shown: undefined,
      };
      const r = await checkWithLean(wrong);
      expect([r.status, r.reason], forged).toEqual(["rejected", "not_proved"]);
    }
    // The same rounded discharge presented with another K: the rounding does not match.
    const other: LeanInput = {
      ...input,
      ins: [q("81", "l/min/bar^0.5"), input.ins[1] as Q, shown],
      shown: undefined,
    };
    const r = await checkWithLean(other);
    expect([r.status, r.reason]).toEqual(["rejected", "not_proved"]);
    // The displayed value stays the rounded discharge, never the squares of the certificate.
    expect(outcome.value?.unit).toBe("m3/s");
    // A discharge claimed in another unit is refused as well.
    const unit: LeanInput = {
      ...input,
      ins: [input.ins[0] as Q, input.ins[1] as Q, { ...shown, unit: "l/s" }],
      shown: undefined,
    };
    const u = await checkWithLean(unit);
    expect([u.status, u.reason]).toEqual(["rejected", "not_proved"]);
  });

  it("rejects brackets that do not hold, are too wide to check, or belong to other inputs", {
    timeout: 240_000,
  }, async () => {
    const { input } = await leanInput(EXAMPLES[4]?.[1] as EngineRequest);
    const [lo, hi] = input.wit ?? [];
    if (!lo || !hi || !input.ins) throw new Error("no witnesses");
    const status = async (patch: Partial<LeanInput>) => {
      const r = await checkWithLean({ ...input, shown: undefined, ...patch });
      return [r.status, r.reason];
    };
    const rejected = ["rejected", "not_proved"];
    // Swapped: the lower end above the upper.
    expect(await status({ wit: [hi, lo] })).toEqual(rejected);
    // Both ends the same: lo < hi is required.
    expect(await status({ wit: [lo, lo] })).toEqual(rejected);
    // A bracket above the loss: the lower end past J.
    const above = { num: String(BigInt(hi.num) * 2n), den: hi.den };
    expect(
      await status({ wit: [above, { num: String(BigInt(hi.num) * 3n), den: hi.den }] }),
    ).toEqual(rejected);
    // A bracket below the loss: the upper end short of J.
    const half = { num: lo.num, den: String(BigInt(lo.den) * 2n) };
    expect(await status({ wit: [{ num: "1", den: "100000" }, half] })).toEqual(rejected);
    // A bracket of a hundred digits: past the bound Lean checks within a minute.
    const wide = (w: { num: string; den: string }) => ({
      num: `${w.num}${"0".repeat(45)}`,
      den: `${w.den}${"0".repeat(45)}`,
    });
    expect(await status({ wit: [wide(lo), wide(hi)] })).toEqual(rejected);
    // One witness, or three.
    expect(await status({ wit: [lo] })).toEqual(rejected);
    expect(await status({ wit: [lo, hi, hi] })).toEqual(rejected);
    // The bracket of another pipe: a coefficient of 121, the same certificate.
    const [flow, diameter, , stated] = input.ins;
    expect(await status({ ins: [flow as Q, diameter as Q, q("121", "1"), stated as Q] })).toEqual(
      rejected,
    );
    // A coefficient a tenth above: the brackets (12 digits wide) no longer hold for it.
    expect(await status({ ins: [flow as Q, diameter as Q, q("120,1", "1"), stated as Q] })).toEqual(
      rejected,
    );
    // The bracket decides on the wrong end: a minimum does not stand on it.
    expect(await status({ method: "hazenLower" })).toEqual(rejected);
    // A threshold in minimum form.
    expect(await status({ comparator: "ge" })).toEqual(rejected);
  });

  it("leaves a stated loss equal to a rational one to a person", async () => {
    // One litre per minute in a one millimetre pipe with C = 1: 605000 bar/m exactly.
    const r = request(
      "hazen_williams_consistency",
      {
        flow: q("1", "l/min"),
        diameter: q("1", "mm"),
        coefficient: q("1", "1"),
        stated: q("60500000000", "Pa/m"),
      },
      q("0", "Pa/m"),
      "le",
    );
    const outcome = await runEngine(r);
    expect([outcome.state, outcome.reason]).toEqual(["not_verifiable", "too_close_to_decide"]);
    expect(leanInputFor(r, outcome)).toBeNull();
  });

  it("rejects terms that are not what the rule sums", { timeout: 240_000 }, async () => {
    const rejected = ["rejected", "not_proved"];
    const check = async (
      rule: EngineRequest["rule"],
      inputs: Record<string, Q>,
      t: Q,
      patch: Partial<LeanInput>,
    ) => {
      const { input } = await leanInput(request(rule, inputs, t));
      const r = await checkWithLean({ ...input, shown: undefined, ...patch });
      return [r.status, r.reason];
    };
    // A density times a length is no flow.
    expect(
      await check("sprinkler_design_flow", design("1210"), q("5", "%"), {
        ys: [{ kind: "linear", r: q("6", "mm/min"), l: q("150", "m") }],
      }),
    ).toEqual(rejected);
    // A flow times an area is no flow: the flow of a design area is a density times it.
    expect(
      await check("sprinkler_design_flow", design("1210"), q("5", "%"), {
        ys: [{ kind: "linear", r: q("250", "l/min"), l: q("150", "m2") }],
      }),
    ).toEqual(rejected);
    // A flow times a length is no volume; a density times a duration neither.
    expect(
      await check("tank_volume", tank("120"), q("10", "%"), {
        ys: [{ kind: "linear", r: q("1200", "l/min"), l: q("90", "m") }],
      }),
    ).toEqual(rejected);
    expect(
      await check("tank_volume", tank("120"), q("10", "%"), {
        ys: [{ kind: "linear", r: q("6", "mm/min"), l: q("90", "min") }],
      }),
    ).toEqual(rejected);
    // The hour is the base unit of a duration: a tank checked against flow times seconds read as
    // hours would be 3600 times too small a demand; the same demand written plainly does not fit
    // the certificate of the engine.
    expect(
      await check("tank_volume", tank("120"), q("10", "%"), {
        ys: [{ kind: "q", x: q("1200", "l/min") }],
      }),
    ).toEqual(rejected);
  });
});

/** The loss in pascals per metre in floating point: only to place the cases. */
const loss = (flow: number, diameter: number, c: number) =>
  ((605000 * flow ** 1.85) / (c ** 1.85 * diameter ** 4.87)) * 1e5;

describe("the Hazen-Williams bracket of 24 digits, and a differential test", () => {
  it("proves a deviation within 1e-14 of its threshold on the refined bracket", {
    timeout: 240_000,
  }, async () => {
    // 30 % above the loss, written to nine decimals, against 30 %: the first bracket (12 digits)
    // cannot decide, the second (24) does.
    const r = request(
      "hazen_williams_consistency",
      pipe((loss(300, 52.5, 120) * 1.3).toFixed(9)),
      q("30", "%"),
      "le",
    );
    const { input, outcome } = await leanInput(r);
    const [lo, hi] = input.wit ?? [];
    if (!lo || !hi) throw new Error("no witnesses");
    expect(BigInt(lo.den)).toBeGreaterThan(10n ** 20n);
    const result = await checkWithLean(input);
    expect([result.status, result.reason], result.output).toEqual([
      outcome.state === "satisfied" ? "proved" : "refuted",
      null,
    ]);
  });

  it("agrees with the engine on seeded random pipes", { timeout: 900_000 }, async () => {
    let a = 20261207;
    const next = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const int = (min: number, max: number) => min + Math.floor(next() * (max - min));
    const cases: EngineRequest[] = [];
    for (let i = 0; i < 6; i++) {
      const [flow, diameter, c] = [int(20, 2500), int(20, 300), int(80, 150)];
      const stated = Math.max(1, loss(flow, diameter, c) * (0.8 + 0.4 * next()));
      cases.push(
        request(
          "hazen_williams_consistency",
          {
            flow: q(String(flow), "l/min"),
            diameter: q(String(diameter), "mm"),
            coefficient: q(String(c), "1"),
            stated: q(stated.toFixed(4).replace(".", ","), "Pa/m"),
          },
          q(String(int(2, 20)), "%"),
          next() < 0.5 ? "le" : "lt",
        ),
      );
    }
    for (const r of cases) {
      const outcome = await runEngine(r);
      const input = leanInputFor(r, outcome);
      if (!input) {
        expect(outcome.reason).toBe("too_close_to_decide");
        continue;
      }
      const lean = await checkWithLean(input);
      expect(lean.status, `${JSON.stringify(r.inputs)} ${lean.output}`).toBe(
        outcome.state === "satisfied" ? "proved" : "refuted",
      );
    }
  });
});
