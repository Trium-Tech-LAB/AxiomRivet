import { describe, expect, it } from "vitest";
import { type EngineRequest, runEngine } from "@/lib/checks/engine.server";
import { checkWithLean, type LeanInput, leanInputFor } from "@/lib/checks/lean.server";

// R107 to R114 in Lean: the specific fan power, a coil by enthalpy, the drop cumulated from the
// origin, a valve's drop from its Kv, the sprinkler demand from its heads, NR bands, the thermal
// withstand of a conductor and its section against a table, each proved and refuted on the worked
// examples of engine/tests/audit_models.rs, a certificate altered by one unit rejected, and forged
// terms rejected. Every value is fabricated and every table invented.

type Q = { value: string; unit: string };
const q = (value: string, unit: string): Q => ({ value, unit });

function request(
  rule: EngineRequest["rule"],
  inputs: Record<string, Q>,
  threshold: Q,
  comparator: EngineRequest["requirement"]["comparator"],
): EngineRequest {
  return { rule, inputs, requirement: { comparator, threshold } };
}

/** 1.5 kW over 2000 m3/h: 2700 W/(m3/s). */
const fan = { numerator: q("1,5", "kW"), denominator: q("2000", "m3/h") };

/** 1 m3/s x 1.2 kg/m3 x 20 kJ/kg = 24 kW. */
const coil = (stated: string): Record<string, Q> => ({
  flow: q("3600", "m3/h"),
  density: q("1,2", "kg/m3"),
  enthalpy_in: q("50", "kJ/kg"),
  enthalpy_out: q("30", "kJ/kg"),
  stated: q(stated, "kW"),
});

/** 1.2 + 1.5 + 0.8 = 3.5 %. */
const drops = {
  "section.1": q("1,2", "%"),
  "section.2": q("1,5", "%"),
  "section.3": q("0,8", "%"),
};

/** (2.5 / 5)^2 bar = 25 kPa. */
const valve = (stated: Q): Record<string, Q> => ({
  flow: q("2,5", "m3/h"),
  kv: q("5", "m3/h"),
  stated,
});

/** 12 x 80 + 200 = 1160 l/min. */
const heads = (design: string): Record<string, Q> => ({
  design_flow: q(design, "l/min"),
  "head_group.1.flow": q("80", "l/min"),
  "head_group.1.heads": q("12", "u"),
  "allowance.1": q("200", "l/min"),
});

/** Largest excess 1 dB, in the second band. */
const bands = {
  "band.1.level": q("45", "dB"),
  "band.1.limit": q("47", "dB"),
  "band.2.level": q("40", "dB"),
  "band.2.limit": q("39", "dB"),
  "band.3.level": q("35", "dB"),
  "band.3.limit": q("34,5", "dB"),
};

/** An invented k (FAB-STD): (101 x 2.5)^2 = 63 756.25 A2s against 1000 A for 0.04 s, 40 000 A2s. */
const conductor = {
  adiabatic_factor: q("101", "A.s^0.5/mm2"),
  cross_section: q("2,5", "mm2"),
  fault_current: q("1000", "A"),
  breaking_time: q("0,04", "s"),
};
const deviceEnergy = {
  adiabatic_factor: q("101", "A.s^0.5/mm2"),
  cross_section: q("2,5", "mm2"),
  let_through_energy: q("0,062", "kA²s"),
};

const section = (s: string) => ({
  cross_section: q(s, "mm2"),
  minimum_section: q("16", "mm²"),
});

const EXAMPLES: [string, EngineRequest, EngineRequest][] = [
  [
    "specific fan power (R107)",
    request("ratio_max", fan, q("3000", "W/(m3/s)"), "le"),
    request("ratio_max", fan, q("2,5", "kW/(m3/s)"), "le"),
  ],
  [
    "coil by enthalpy (R108)",
    request("coil_enthalpy_consistency", coil("25"), q("5", "%"), "le"),
    request("coil_enthalpy_consistency", coil("25"), q("500", "W"), "le"),
  ],
  [
    "cumulated drop (R109)",
    request("cumulated_voltage_drop", drops, q("4", "%"), "le"),
    request("cumulated_voltage_drop", drops, q("3", "%"), "le"),
  ],
  [
    "valve drop from its Kv (R110)",
    request("valve_pressure_drop_consistency", valve(q("26", "kPa")), q("10", "%"), "le"),
    request("valve_pressure_drop_consistency", valve(q("30", "kPa")), q("10", "%"), "le"),
  ],
  [
    "sprinkler demand from its heads (R111)",
    request("sprinkler_heads_flow", heads("1200"), q("0", "l/min"), "ge"),
    request("sprinkler_heads_flow", heads("1200"), q("5", "%"), "ge"),
  ],
  [
    "NR bands (R112)",
    request("nr_band_limit", bands, q("1", "dB"), "le"),
    request("nr_band_limit", bands, q("0,5", "dB"), "le"),
  ],
  [
    "thermal withstand from the current and the time (R113)",
    request("conductor_thermal_withstand", conductor, q("50", "%"), "ge"),
    request("conductor_thermal_withstand", conductor, q("60", "%"), "ge"),
  ],
  [
    "thermal withstand from the let-through energy (R113)",
    request("conductor_thermal_withstand", deviceEnergy, q("0", "%"), "ge"),
    request("conductor_thermal_withstand", deviceEnergy, q("4", "%"), "ge"),
  ],
  [
    "section against the table (R114)",
    request("conductor_section_vs_table", section("16"), q("0", "mm2"), "ge"),
    request("conductor_section_vs_table", section("10"), q("0", "mm2"), "ge"),
  ],
];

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

const status = async (input: LeanInput) => {
  const r = await checkWithLean({ ...input, shown: undefined });
  return [r.status, r.reason];
};
const rejected = ["rejected", "not_proved"];

describe("calculation models after the 1.7 audit in Lean (R107 to R114)", () => {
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
      expect(await status(altered)).toEqual(rejected);
    });

  it("rejects forged terms: drops of two kinds, a weighted band, a group as one head", {
    timeout: 300_000,
  }, async () => {
    const cumulated = (await leanInput(example("cumulated drop (R109)"))).input;
    const xs = cumulated.xs ?? [];
    // A drop in volts among drops in percent.
    expect(
      await status({ ...cumulated, xs: [...xs.slice(0, 2), { kind: "q", x: q("0,8", "V") }] }),
    ).toEqual(rejected);
    // A maximum only.
    expect(await status({ ...cumulated, comparator: "ge" })).toEqual(rejected);

    const nr = (await leanInput(example("NR bands (R112)"))).input;
    const levels = nr.xs ?? [];
    // An A-weighted level is no band level; a limit missing; a strict comparison.
    expect(
      await status({ ...nr, xs: [{ kind: "q", x: q("45", "dB(A)") }, ...levels.slice(1)] }),
    ).toEqual(rejected);
    expect(await status({ ...nr, ys: (nr.ys ?? []).slice(1) })).toEqual(rejected);
    expect(await status({ ...nr, comparator: "lt" })).toEqual(rejected);

    const sprinkler = (await leanInput(example("sprinkler demand from its heads (R111)"))).input;
    // The group taken for a single head: 80 + 200 l/min, another certificate.
    expect(
      await status({
        ...sprinkler,
        ys: (sprinkler.ys ?? []).map((t) => (t.kind === "linear" ? { kind: "q", x: t.r } : t)),
      }),
    ).toEqual(rejected);

    const thermal = (
      await leanInput(example("thermal withstand from the current and the time (R113)"))
    ).input;
    const ins = thermal.ins ?? [];
    // The time dropped, a zero section, and a maximum.
    expect(await status({ ...thermal, ins: ins.slice(0, 3) })).toEqual(rejected);
    expect(
      await status({ ...thermal, ins: [ins[0] as Q, q("0", "mm2"), ...ins.slice(2)] }),
    ).toEqual(rejected);
    expect(await status({ ...thermal, comparator: "le" })).toEqual(rejected);

    // A breaking time in milliseconds proves the same (40 ms is 0.04 s).
    expect(await status({ ...thermal, ins: [...ins.slice(0, 3), q("40", "ms")] })).toEqual([
      "proved",
      null,
    ]);

    const valve = (await leanInput(example("valve drop from its Kv (R110)"))).input;
    const vins = valve.ins ?? [];
    // A Kv of zero.
    expect(await status({ ...valve, ins: [vins[0] as Q, q("0", "m3/h"), vins[2] as Q] })).toEqual(
      rejected,
    );
    // A minimum on a deviation.
    expect(await status({ ...valve, comparator: "ge" })).toEqual(rejected);
  });
});
