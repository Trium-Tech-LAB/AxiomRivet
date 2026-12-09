import { describe, expect, it } from "vitest";
import { type EngineRequest, runEngine } from "@/lib/checks/engine.server";
import { checkWithLean, type LeanInput, leanInputFor } from "@/lib/checks/lean.server";

// R72 to R77 in Lean: the power a flow carries against its emitters, the pump's pressure, the
// volume of an expansion vessel, the probable flow of domestic outlets decided by squaring, a
// gravity pipe decided by sixth powers and the loss of an insulated pipe bracketed with integer
// powers of e, each proved and refuted on the worked examples of engine/tests/piping.rs, a
// certificate altered by one unit rejected, forged rounding, witnesses and terms rejected.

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

/** 2.4 l/s of water cooled by 17 K carries 167 644.752 W. */
const network = (...emitters: string[]): Record<string, Q> => ({
  flow: q("2,4", "l/s"),
  density: q("983", "kg/m3"),
  heat_capacity: q("4,18", "kJ/(kg.K)"),
  temperature_difference: q("17", "K"),
  ...Object.fromEntries(emitters.map((e, i) => [`emitter.${i + 1}`, q(e, "W")])),
});

/** 66 396.4 Pa along the network. */
const pump = (available: Q): Record<string, Q> => ({
  pump_available: available,
  density: q("998", "kg/m3"),
  "section.1.loss_per_m": q("220", "Pa/m"),
  "section.1.length": q("180", "m"),
  "fitting.1.zeta": q("2,5", "1"),
  "fitting.1.velocity": q("1,2", "m/s"),
  "component.1": q("25", "kPa"),
});

/** V = 0.85 x 0.0312 x 4.7 / 2.4 m3 = 51.935 l, absolute pressures (an atmospheric pressure of 0). */
const vessel = (volume: string, extra: Record<string, Q> = {}): Record<string, Q> => ({
  vessel_volume: q(volume, "l"),
  water_volume: q("850", "l"),
  expansion: q("0,0312", "1"),
  initial_pressure: q("2,3", "bar"),
  final_pressure: q("4,7", "bar"),
  atmospheric_pressure: q("0", "bar"),
  ...extra,
});

/** 0.7 x 1.1 / sqrt(5) = 0.344354 l/s. */
const outlets = (design: string): Record<string, Q> => ({
  design_flow: q(design, "l/s"),
  coefficient: q("0,7", "1"),
  count: q("6", "u"),
  "outlet.1": q("0,21", "l/s"),
  "outlet.2": q("0,21", "l/s"),
  "outlet.3": q("0,15", "l/s"),
  "outlet.4": q("0,1", "l/s"),
  "outlet.5": q("0,1", "l/s"),
  "outlet.6": q("0,33", "l/s"),
});

/** K = 71, 0.0314 m2, Rh = 0.0393 m, 12 mm/m: 28.2297 l/s. */
const gravity = (flow: string): Record<string, Q> => ({
  flow: q(flow, "l/s"),
  strickler: q("71", "1"),
  wetted_area: q("0,0314", "m2"),
  hydraulic_radius: q("0,0393", "m"),
  slope: q("12", "mm/m"),
});

const precise: Record<string, Q> = {
  flow: q("28,1255", "l/s"),
  strickler: q("71,5", "1"),
  wetted_area: q("0,0314", "m2"),
  hydraulic_radius: q("0,0393", "m"),
  slope: q("12,55", "mm/m"),
};

/** 2 pi x 0.037 x 48 / ln(114 / 60.3) = 17.52163 W/m. */
const insulated = (stated: string): Record<string, Q> => ({
  conductivity: q("0,037", "W/(m.K)"),
  temperature_difference: q("48", "K"),
  outer_diameter: q("114", "mm"),
  inner_diameter: q("60,3", "mm"),
  stated: q(stated, "W/m"),
});

/**
 * R106: the case of the audit, a 60.3 mm pipe under 30 mm of insulation of 0.035 W/(m.K), 50 K and
 * h = 9 W/(m2.K): pi x 50 / (ln(120.3 / 60.3) / 0.07 + 1 / (9 x 0.1203)) = 14.5577 W/m.
 */
const surface = (stated: string): Record<string, Q> => ({
  conductivity: q("0,035", "W/(m.K)"),
  temperature_difference: q("50", "K"),
  outer_diameter: q("120,3", "mm"),
  inner_diameter: q("60,3", "mm"),
  stated: q(stated, "W/m"),
  surface_coefficient: q("9", "W/(m2.K)"),
});

/** R106: 150 outlets in two groups and one apart: 0.7 x 20.15 / sqrt(150) = 1.15167 l/s. */
const groups = (design: string): Record<string, Q> => ({
  design_flow: q(design, "l/s"),
  coefficient: q("0,7", "1"),
  count: q("151", "u"),
  "outlet.1": q("0,15", "l/s"),
  "group.1.flow": q("0,1", "l/s"),
  "group.1.outlets": q("100", "u"),
  "group.2.flow": q("0,2", "l/s"),
  "group.2.outlets": q("50", "u"),
});

const EXAMPLES: [string, EngineRequest, EngineRequest][] = [
  [
    "transported power, absolute reserve",
    request("transported_power_vs_emitters", network("52000", "61000", "38500"), q("16", "kW")),
    request("transported_power_vs_emitters", network("52000", "61000", "38500"), q("16,2", "kW")),
  ],
  [
    "transported power, exactly the emitters",
    request("transported_power_vs_emitters", network("100000", "67644,752"), q("0", "W")),
    request("transported_power_vs_emitters", network("100000", "67644,752"), q("0", "W"), "gt"),
  ],
  [
    "transported power, difference in degrees Celsius, relative reserve",
    request(
      "transported_power_vs_emitters",
      { ...network("52000", "61000"), temperature_difference: q("17", "°C") },
      q("10", "%"),
    ),
    request(
      "transported_power_vs_emitters",
      { ...network("52000", "61000", "38500"), temperature_difference: q("17", "°C") },
      q("11", "%"),
    ),
  ],
  [
    "pump pressure in metres of water column",
    request("pump_pressure_vs_network", pump(q("8", "mCE")), q("10", "kPa")),
    request("pump_pressure_vs_network", pump(q("6", "m WC")), q("0", "Pa")),
  ],
  [
    "expansion vessel, absolute pressures",
    request("expansion_vessel", vessel("56,94"), q("5", "l")),
    request("expansion_vessel", vessel("56,9"), q("5", "l")),
  ],
  [
    "expansion vessel, gauge pressures and an atmospheric pressure, relative reserve",
    request(
      "expansion_vessel",
      vessel("57,2", {
        initial_pressure: q("1,2867", "bar"),
        final_pressure: q("3,6867", "bar"),
        atmospheric_pressure: q("1,0133", "bar"),
      }),
      q("10", "%"),
    ),
    request(
      "expansion_vessel",
      vessel("57,1", {
        initial_pressure: q("1,2867", "bar"),
        final_pressure: q("3,6867", "bar"),
        atmospheric_pressure: q("1,0133", "bar"),
      }),
      q("10", "%"),
    ),
  ],
  [
    "domestic simultaneity, absolute reserve",
    request("domestic_simultaneity", outlets("0,35"), q("0,005", "l/s")),
    request("domestic_simultaneity", outlets("0,35"), q("0,01", "l/s")),
  ],
  [
    "domestic simultaneity, relative reserve",
    request("domestic_simultaneity", outlets("0,35"), q("1", "%")),
    request("domestic_simultaneity", outlets("0,35"), q("2", "%")),
  ],
  [
    "domestic simultaneity, a reserve above the design flow",
    request("domestic_simultaneity", outlets("0,35"), q("0", "l/s"), "ge"),
    request("domestic_simultaneity", outlets("0,35"), q("1", "l/s")),
  ],
  [
    "gravity flow, absolute reserve",
    request("gravity_flow", gravity("28"), q("0,2", "l/s")),
    request("gravity_flow", gravity("28"), q("0,3", "l/s")),
  ],
  [
    "gravity flow, relative reserve",
    request("gravity_flow", gravity("25"), q("12", "%")),
    request("gravity_flow", gravity("25"), q("13", "%")),
  ],
  [
    // Sixth powers of values written with four decimals: integers of 82 digits.
    "gravity flow, values with four decimals",
    request("gravity_flow", precise, q("0,25", "l/s")),
    request("gravity_flow", precise, q("50", "l/s")),
  ],
  [
    "insulation loss, absolute threshold",
    request("insulation_heat_loss_consistency", insulated("17,5"), q("0,1", "W/m"), "le"),
    request("insulation_heat_loss_consistency", insulated("22"), q("1", "W/m"), "le"),
  ],
  [
    "insulation loss, relative threshold",
    request("insulation_heat_loss_consistency", insulated("17,5"), q("1", "%"), "le"),
    request("insulation_heat_loss_consistency", insulated("17,5"), q("0,1", "%"), "lt"),
  ],
  [
    "insulation loss, refined bracket",
    request("insulation_heat_loss_consistency", insulated("17,53"), q("0,011", "W/m"), "le"),
    request("insulation_heat_loss_consistency", insulated("17,53"), q("0,005", "W/m"), "le"),
  ],
  [
    "insulation loss with the surface resistance (R106)",
    request("insulation_heat_loss_consistency", surface("14,56"), q("5", "%"), "le"),
    request("insulation_heat_loss_consistency", surface("15,92"), q("5", "%"), "le"),
  ],
  [
    "domestic simultaneity, groups of outlets beyond a hundred (R106)",
    request("domestic_simultaneity", groups("1,16"), q("0", "l/s")),
    request("domestic_simultaneity", groups("1,15"), q("0", "l/s")),
  ],
];

/** The satisfied request of a named example (never by index: examples are added in the middle). */
function example(name: string): EngineRequest {
  const found = EXAMPLES.find(([n]) => n === name);
  if (!found) throw new Error(`no example ${name}`);
  return found[1];
}

async function leanInput(r: EngineRequest) {
  const outcome = await runEngine(r);
  const input = leanInputFor(r, outcome);
  if (!input) throw new Error(`engine decided nothing: ${outcome.reason}`);
  return { input, outcome };
}

describe("piping rules in Lean (R72 to R77)", () => {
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

  it("rejects a probable flow shown rounded down, up by one, or taken for other outlets", {
    timeout: 180_000,
  }, async () => {
    const { input } = await leanInput(example("domestic simultaneity, absolute reserve"));
    const shown = input.ins?.[3];
    if (!shown || !input.ins) throw new Error("no probable flow");
    // 0.7 x 0.0011 / sqrt(5) = 0.000344354468535... m3/s, rounded up to twelve decimals.
    expect(shown.value).toBe("0,000344354469");
    const ulp = (n: number) => {
      const digits = shown.value.replace(",", "");
      return `0,${String(BigInt(digits) + BigInt(n)).padStart(12, "0")}`;
    };
    for (const forged of [ulp(1), ulp(-1)]) {
      const wrong: LeanInput = {
        ...input,
        ins: [...input.ins.slice(0, 3), { ...shown, value: forged }],
        shown: undefined,
      };
      const r = await checkWithLean(wrong);
      expect([r.status, r.reason], forged).toEqual(["rejected", "not_proved"]);
    }
    // The same rounded flow with one outlet fewer: the rounding no longer matches.
    const fewer: LeanInput = { ...input, xs: input.xs?.slice(0, 5), shown: undefined };
    const f = await checkWithLean(fewer);
    expect([f.status, f.reason]).toEqual(["rejected", "not_proved"]);
    // A count that is not the number of outlets listed, and a count of one.
    for (const count of [q("7", "u"), q("1", "u"), q("5,5", "u"), q("6", "1")]) {
      const r = await checkWithLean({
        ...input,
        ins: [input.ins[0] as Q, input.ins[1] as Q, count, shown],
        shown: undefined,
      });
      expect([r.status, r.reason], count.value).toEqual(["rejected", "not_proved"]);
    }
    // The shown flow in another unit.
    const unit = await checkWithLean({
      ...input,
      ins: [...input.ins.slice(0, 3), { ...shown, unit: "l/s" }],
      shown: undefined,
    });
    expect([unit.status, unit.reason]).toEqual(["rejected", "not_proved"]);
  });

  it("rejects a capacity shown rounded up, or by one, and a bare slope", {
    timeout: 180_000,
  }, async () => {
    const { input } = await leanInput(example("gravity flow, absolute reserve"));
    const shown = input.ins?.[5];
    if (!shown || !input.ins) throw new Error("no capacity");
    // 0.0282297470515... m3/s, rounded down to twelve decimals.
    expect(shown.value).toBe("0,028229747051");
    const ulp = (n: number) => {
      const digits = shown.value.replace(",", "");
      return `0,${String(BigInt(digits) + BigInt(n)).padStart(12, "0")}`;
    };
    for (const forged of [ulp(1), ulp(-1)]) {
      const r = await checkWithLean({
        ...input,
        ins: [...input.ins.slice(0, 5), { ...shown, value: forged }],
        shown: undefined,
      });
      expect([r.status, r.reason], forged).toEqual(["rejected", "not_proved"]);
    }
    // Another slope with the same rounded capacity: the rounding does not match.
    const other = await checkWithLean({
      ...input,
      ins: [...input.ins.slice(0, 4), q("13", "mm/m"), shown],
      shown: undefined,
    });
    expect([other.status, other.reason]).toEqual(["rejected", "not_proved"]);
    // A bare number is no slope; neither is a unit that is not a ratio.
    for (const slope of [q("0,012", "1"), q("12", "m")]) {
      const r = await checkWithLean({
        ...input,
        ins: [...input.ins.slice(0, 4), slope, shown],
        shown: undefined,
      });
      expect([r.status, r.reason], slope.unit).toEqual(["rejected", "not_proved"]);
    }
    // A zero Strickler coefficient.
    const zero = await checkWithLean({
      ...input,
      ins: [input.ins[0] as Q, q("0", "1"), ...input.ins.slice(2)],
      shown: undefined,
    });
    expect([zero.status, zero.reason]).toEqual(["rejected", "not_proved"]);
  });

  it("rejects a surface coefficient dropped or changed, and a group counted as one outlet (R106)", {
    timeout: 300_000,
  }, async () => {
    const insulation = (
      await leanInput(example("insulation loss with the surface resistance (R106)"))
    ).input;
    const ins = insulation.ins ?? [];
    const status = async (input: LeanInput) => {
      const r = await checkWithLean({ ...input, shown: undefined });
      return [r.status, r.reason];
    };
    const rejected = ["rejected", "not_proved"];
    expect(await status(insulation)).toEqual(["proved", null]);
    // Without h the model of version 1 expects 15.92 W/m: 14.56 W/m is 8.5 % off.
    expect(await status({ ...insulation, ins: ins.slice(0, 5) })).toEqual(rejected);
    // h of zero, or of another dimension.
    expect(await status({ ...insulation, ins: [...ins.slice(0, 5), q("0", "W/(m2.K)")] })).toEqual(
      rejected,
    );
    expect(await status({ ...insulation, ins: [...ins.slice(0, 5), q("9", "W/(m.K)")] })).toEqual(
      rejected,
    );
    const simultaneity = (
      await leanInput(example("domestic simultaneity, groups of outlets beyond a hundred (R106)"))
    ).input;
    expect(await status(simultaneity)).toEqual(["proved", null]);
    // A group taken as one outlet: the count no longer matches.
    const xs = simultaneity.xs ?? [];
    expect(
      await status({
        ...simultaneity,
        xs: xs.map((t) => (t.kind === "linear" ? { kind: "q", x: t.r } : t)),
      }),
    ).toEqual(rejected);
    // A group of a fractional number of outlets.
    expect(
      await status({
        ...simultaneity,
        xs: xs.map((t) => (t.kind === "linear" ? { ...t, l: q("49,5", "u") } : t)),
      }),
    ).toEqual(rejected);
  });

  it("rejects witnesses that do not hold, are too large, or belong to other diameters", {
    timeout: 300_000,
  }, async () => {
    const { input } = await leanInput(example("insulation loss, absolute threshold"));
    const [lo, hi] = input.wit ?? [];
    if (!lo || !hi || !input.ins) throw new Error("no witnesses");
    const status = async (patch: Partial<LeanInput>) => {
      const r = await checkWithLean({ ...input, shown: undefined, ...patch });
      return [r.status, r.reason];
    };
    const rejected = ["rejected", "not_proved"];
    // The engine's own witnesses are accepted (the altered ones below differ by one thing).
    expect(await status({})).toEqual(["proved", null]);
    // Swapped; both ends the same.
    expect(await status({ wit: [hi, lo] })).toEqual(rejected);
    expect(await status({ wit: [lo, lo] })).toEqual(rejected);
    // A lower end above ln r: 0.8 (ln 1.89 = 0.6369); an upper end below it: 0.6.
    expect(await status({ wit: [{ num: "4", den: "5" }, hi] })).toEqual(rejected);
    expect(await status({ wit: [lo, { num: "3", den: "5" }] })).toEqual(rejected);
    // A lower end of zero has no upper loss.
    expect(await status({ wit: [{ num: "0", den: "1" }, hi] })).toEqual(rejected);
    // A denominator of zero is refused before Lean runs: never proved.
    expect(await status({ wit: [lo, { num: "7", den: "0" }] })).toEqual([
      "proof_unavailable",
      "unsupported_input",
    ]);
    // Past the bounds Lean accepts: a denominator above 10000, a numerator above 50000.
    expect(
      await status({
        wit: [
          { num: "6368", den: "10001" },
          { num: "6370", den: "10001" },
        ],
      }),
    ).toEqual(rejected);
    expect(
      await status({
        wit: [
          { num: "50001", den: "10000" },
          { num: "50002", den: "10000" },
        ],
      }),
    ).toEqual(rejected);
    // One witness, or three.
    expect(await status({ wit: [lo] })).toEqual(rejected);
    expect(await status({ wit: [lo, hi, hi] })).toEqual(rejected);
    // The brackets of another pair of diameters: 120 mm over 60.3 mm.
    const [lambda, dt, , inner, stated] = input.ins;
    expect(
      await status({ ins: [lambda as Q, dt as Q, q("120", "mm"), inner as Q, stated as Q] }),
    ).toEqual(rejected);
    // An outer diameter that is not above the inner one, a temperature difference below zero.
    expect(
      await status({ ins: [lambda as Q, dt as Q, inner as Q, inner as Q, stated as Q] }),
    ).toEqual(rejected);
    expect(await status({ ins: [lambda as Q, q("-48", "°C"), ...input.ins.slice(2)] })).toEqual(
      rejected,
    );
    // The bracket decides on the wrong end: a maximum that fails does not stand on the upper loss.
    expect(await status({ method: "insulationLower" })).toEqual(rejected);
    // A minimum.
    expect(await status({ comparator: "ge" })).toEqual(rejected);
  });

  it("rejects an expansion vessel whose pressures do not rise, and a power with no difference", {
    timeout: 240_000,
  }, async () => {
    const rejected = ["rejected", "not_proved"];
    const check = async (r: EngineRequest, patch: Partial<LeanInput>) => {
      const { input } = await leanInput(r);
      const lean = await checkWithLean({ ...input, shown: undefined, ...patch });
      return [lean.status, lean.reason];
    };
    const v = request("expansion_vessel", vessel("56,94"), q("5", "l"));
    const { input } = await leanInput(v);
    const ins = input.ins as Q[];
    // The final pressure at the initial one, below it.
    expect(
      await check(v, { ins: [ins[0], ins[1], ins[2], ins[3], ins[3], ins[5]] as Q[] }),
    ).toEqual(rejected);
    expect(
      await check(v, { ins: [ins[0], ins[1], ins[2], ins[4], ins[3], ins[5]] as Q[] }),
    ).toEqual(rejected);
    // The atmospheric pressure is required: five inputs are refused, an explicit zero is proved.
    expect(await check(v, { ins: ins.slice(0, 5) })).toEqual(rejected);
    expect((await check(v, { ins }))[0]).not.toEqual(rejected[0]);
    // The atmospheric pressure in another dimension, a seventh input.
    expect(await check(v, { ins: [...ins.slice(0, 5), q("1", "l")] as Q[] })).toEqual(rejected);
    expect(await check(v, { ins: [...ins, q("0", "bar")] })).toEqual(rejected);
    expect(await check(v, { ins: [...ins, q("1", "bar"), q("1", "bar")] })).toEqual(rejected);
    // A zero expansion coefficient.
    expect(
      await check(v, { ins: [ins[0], ins[1], q("0", "1"), ins[3], ins[4], ins[5]] as Q[] }),
    ).toEqual(rejected);
    const p = request("transported_power_vs_emitters", network("52000", "61000"), q("0", "W"));
    const power = await leanInput(p);
    const pins = power.input.ins as Q[];
    for (const dt of [q("0", "K"), q("-17", "°C")])
      expect(await check(p, { ins: [pins[0], pins[1], pins[2], dt] as Q[] }), dt.value).toEqual(
        rejected,
      );
    // A negative difference is never taken as its absolute value: the engine refuses it first.
    const negative = await runEngine({
      ...p,
      inputs: { ...p.inputs, temperature_difference: q("-17", "K") },
    });
    expect([negative.state, negative.reason]).toEqual([
      "not_verifiable",
      "invalid_value:temperature_difference",
    ]);
    // An emitter that is not a power.
    expect(await check(p, { ys: [{ kind: "q", x: q("52", "m") }] })).toEqual(rejected);
  });

  it("leaves a ratio of diameters too close to one to a person", async () => {
    const r = request(
      "insulation_heat_loss_consistency",
      { ...insulated("17,5"), outer_diameter: q("60,301", "mm") },
      q("0,1", "W/m"),
      "le",
    );
    const outcome = await runEngine(r);
    expect([outcome.state, outcome.reason]).toEqual(["not_verifiable", "too_close_to_decide"]);
    expect(leanInputFor(r, outcome)).toBeNull();
  });
});
