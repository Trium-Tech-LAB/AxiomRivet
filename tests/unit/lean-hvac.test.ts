import { describe, expect, it } from "vitest";
import { type EngineRequest, runEngine } from "@/lib/checks/engine.server";
import {
  checkWithLean,
  classRanks,
  generateData,
  type LeanInput,
  leanInputFor,
} from "@/lib/checks/lean.server";

// R20, R24, R25, R27 and R29 in Lean: for each rule, a fabricated worked example the engine finds
// satisfied and Lean proves, one it finds violated and Lean refutes, and a certificate altered by
// one unit that Lean rejects. Then a differential test on seeded random inputs, boundary included.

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

const network = (fan: string) => ({
  fan_available: q(fan, "Pa"),
  density: q("1,2", "kg/m3"),
  "section.1.loss_per_m": q("1,2", "Pa/m"),
  "section.1.length": q("25", "m"),
  "section.2.loss_per_m": q("0,8", "Pa/m"),
  "section.2.length": q("40", "m"),
  "fitting.1.zeta": q("0,5", "1"),
  "fitting.1.velocity": q("5", "m/s"),
  "fitting.2.zeta": q("1,2", "1"),
  "fitting.2.velocity": q("4", "m/s"),
  "component.1": q("150", "Pa"),
  "component.2": q("30", "Pa"),
});

const coil = (stated: string) => ({
  flow: q("3600", "m3/h"),
  density: q("1,2", "kg/m3"),
  heat_capacity: q("1006", "J/(kg.K)"),
  temperature_in: q("-5", "°C"),
  temperature_out: q("18", "°C"),
  stated: q(stated, "kW"),
});

const water = (stated: string) => ({
  power: q("20", "kW"),
  density: q("1000", "kg/m3"),
  heat_capacity: q("4,186", "kJ/(kg.K)"),
  temperature_supply: q("45", "°C"),
  temperature_return: q("35", "°C"),
  stated: q(stated, "m3/h"),
});

const recovery = {
  temperature_outdoor: q("-7", "°C"),
  temperature_extract: q("20", "°C"),
  temperature_supply: q("13,6", "°C"),
};

const classes = (stated: string[]): EngineRequest => ({
  rule: "classification_match",
  inputs: {},
  stated_class: stated,
  requirement: {
    comparator: "ge",
    required_class: ["F300", "60"],
    scales: [
      ["F200", "F300", "F400", "F600"],
      ["30", "60", "90", "120"],
    ],
    scales_validated: true,
  },
});

/** [rule, satisfied example, violated example], the same fabricated values as engine/tests. */
const EXAMPLES: [string, EngineRequest, EngineRequest][] = [
  [
    "flow per occupant",
    request(
      "ratio_min",
      { numerator: q("750", "m3/h"), denominator: q("30", "pers") },
      "ge",
      q("25", "m3/h/pers"),
    ),
    request(
      "ratio_min",
      { numerator: q("750", "m3/h"), denominator: q("32", "pers") },
      "ge",
      q("25", "m3/h/pers"),
    ),
  ],
  [
    "make-up air against extraction",
    request(
      "ratio_max",
      { numerator: q("6", "m3/s"), denominator: q("10", "m3/s") },
      "le",
      q("60", "%"),
    ),
    request(
      "ratio_max",
      { numerator: q("6,5", "m3/s"), denominator: q("10", "m3/s") },
      "le",
      q("60", "%"),
    ),
  ],
  [
    "network balance",
    request(
      "sum_balance",
      {
        "part.1": q("100", "l/s"),
        "part.2": q("150", "l/s"),
        "part.3": q("250", "l/s"),
        total: q("0,5", "m3/s"),
      },
      "le",
      q("5", "%"),
    ),
    request(
      "sum_balance",
      {
        "part.1": q("100", "l/s"),
        "part.2": q("150", "l/s"),
        "part.3": q("200", "l/s"),
        total: q("0,5", "m3/s"),
      },
      "le",
      q("30", "l/s"),
    ),
  ],
  [
    "balancing report",
    request(
      "sum_balance",
      { "part.1": q("920", "m3/h"), total: q("1000", "m3/h") },
      "le",
      q("10", "%"),
    ),
    request(
      "sum_balance",
      { "part.1": q("880", "m3/h"), total: q("1000", "m3/h") },
      "le",
      q("10", "%"),
    ),
  ],
  [
    "overpressure of a zone",
    request(
      "supply_extract_overpressure",
      {
        "supply.1": q("1000", "m3/h"),
        "supply.2": q("500", "m3/h"),
        "extract.1": q("1200", "m3/h"),
      },
      "ge",
      q("10", "%"),
    ),
    request(
      "supply_extract_overpressure",
      {
        "supply.1": q("1000", "m3/h"),
        "supply.2": q("500", "m3/h"),
        "extract.1": q("1200", "m3/h"),
      },
      "ge",
      q("30", "%"),
    ),
  ],
  [
    "underpressure of a zone",
    request(
      "supply_extract_underpressure",
      { "supply.1": q("1000", "m3/h"), "extract.1": q("1200", "m3/h") },
      "ge",
      q("100", "m3/h"),
    ),
    request(
      "supply_extract_underpressure",
      { "supply.1": q("1000", "m3/h"), "extract.1": q("1200", "m3/h") },
      "ge",
      q("300", "m3/h"),
    ),
  ],
  [
    "installed power against load",
    request(
      "installed_power_vs_load",
      { "installed.1": q("2", "kW"), "installed.2": q("1,5", "kW"), "load.1": q("3000", "W") },
      "ge",
      q("10", "%"),
    ),
    request(
      "installed_power_vs_load",
      { "installed.1": q("2", "kW"), "installed.2": q("1,5", "kW"), "load.1": q("3300", "W") },
      "ge",
      q("10", "%"),
    ),
  ],
  [
    "fan pressure against the index circuit",
    request("fan_pressure_vs_network", network("400"), "ge", q("10", "%")),
    request("fan_pressure_vs_network", network("280"), "ge", q("10", "%")),
  ],
  [
    "stated duct velocity",
    request(
      "stated_duct_velocity",
      { flow: q("2000", "m3/h"), area: q("0,2", "m2"), stated: q("2,78", "m/s") },
      "le",
      q("0,01", "m/s"),
    ),
    request(
      "stated_duct_velocity",
      { flow: q("2000", "m3/h"), area: q("0,2", "m2"), stated: q("3,1", "m/s") },
      "le",
      q("1", "%"),
    ),
  ],
  [
    "coil power",
    request("coil_power_consistency", coil("27,8"), "le", q("2", "%")),
    request("coil_power_consistency", coil("30"), "le", q("2", "%")),
  ],
  [
    "water flow",
    request("water_flow_consistency", water("1,72"), "le", q("3", "%")),
    request("water_flow_consistency", water("2"), "le", q("3", "%")),
  ],
  [
    "heat recovery efficiency",
    request("heat_recovery_efficiency", recovery, "ge", q("75", "%")),
    request("heat_recovery_efficiency", recovery, "ge", q("80", "%")),
  ],
  ["fan and damper class", classes(["F400", "120"]), classes(["F400", "30"])],
  [
    "minimum pipe velocity",
    request(
      "pipe_water_velocity_max",
      { flow: q("10", "l/s"), diameter: q("10", "cm") },
      "ge",
      q("1", "m/s"),
    ),
    request(
      "pipe_water_velocity_max",
      { flow: q("10", "l/s"), diameter: q("10", "cm") },
      "ge",
      q("2", "m/s"),
    ),
  ],
];

async function leanInput(r: EngineRequest): Promise<{ input: LeanInput; state: string }> {
  const outcome = await runEngine(r);
  const input = leanInputFor(r, outcome);
  if (!input) throw new Error(`engine decided nothing: ${outcome.reason}`);
  return { input, state: outcome.state };
}

describe("HVAC and smoke control rules in Lean (R20 to R29)", () => {
  for (const [name, satisfied, violated] of EXAMPLES)
    it(`proves, refutes and rejects: ${name}`, { timeout: 120_000 }, async () => {
      const ok = await leanInput(satisfied);
      expect(ok.state).toBe("satisfied");
      const proved = await checkWithLean(ok.input);
      expect([proved.status, proved.reason], proved.output).toEqual(["proved", null]);
      const ko = await leanInput(violated);
      expect(ko.state).toBe("violated");
      const refuted = await checkWithLean(ko.input);
      expect([refuted.status, refuted.reason], refuted.output).toEqual(["refuted", null]);
      // A certificate altered by one unit, without the display that would refuse it first.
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

  it("rejects swapped sides of a zone balance", { timeout: 60_000 }, async () => {
    const { input } = await leanInput(EXAMPLES[4]?.[1] as EngineRequest);
    const swapped = { ...input, xs: input.ys, ys: input.xs, shown: undefined };
    const result = await checkWithLean(swapped);
    expect([result.status, result.reason]).toEqual(["rejected", "not_proved"]);
  });

  it("rejects a class claim whose ranks do not reach the required ones", {
    timeout: 60_000,
  }, async () => {
    const { input } = await leanInput(classes(["F400", "120"]));
    // Same certificate (2 of 2), ranks of a class short on its duration.
    const forged = {
      ...input,
      ranks: [
        [2, 1],
        [0, 1],
      ] as [number, number][],
      shown: undefined,
    };
    const result = await checkWithLean(forged);
    expect([result.status, result.reason]).toEqual(["rejected", "not_proved"]);
  });

  it("computes class ranks independently and refuses labels outside a scale", () => {
    const scales = [
      ["F200", "F300", "F400"],
      ["30", "60", "120"],
    ];
    expect(classRanks(["F 400", "120"], ["F300", "60"], scales)).toEqual([
      [2, 1],
      [2, 1],
    ]);
    expect(classRanks(["F842", "120"], ["F300", "60"], scales)).toBeNull();
    expect(classRanks(["F400"], ["F300", "60"], scales)).toBeNull();
    expect(classRanks(["F400", "60"], ["F300", "60"], [["F300", "f 300"], ["60"]])).toBeNull();
  });

  it("reads a tolerance in degrees Celsius as a difference (expert review)", {
    timeout: 60_000,
  }, async () => {
    const celsius = (value: string, cmp: "le" | "ge", tolerance: string): EngineRequest => ({
      rule: "threshold",
      inputs: { value: q(value, "°C") },
      requirement: { comparator: cmp, threshold: q("20", "°C"), tolerance: q(tolerance, "°C") },
    });
    const hot = await leanInput(celsius("200", "le", "0"));
    expect(hot.state).toBe("violated");
    expect((await checkWithLean(hot.input)).status).toBe("refuted");
    const cold = await leanInput(celsius("5", "ge", "2"));
    expect(cold.state).toBe("violated");
    expect((await checkWithLean(cold.input)).status).toBe("refuted");
    const within = await leanInput(celsius("21", "le", "2"));
    expect(within.state).toBe("satisfied");
    expect((await checkWithLean(within.input)).status).toBe("proved");
    // A tolerance written below zero is refused by Lean too, whatever the engine said.
    const negative = await checkWithLean({
      ...within.input,
      tolerance: q("-2", "°C"),
      shown: undefined,
    });
    expect([negative.status, negative.reason]).toEqual(["rejected", "not_proved"]);
  });

  it("refuses a supply temperature outside outdoor and extract (expert review)", {
    timeout: 60_000,
  }, async () => {
    const outside: EngineRequest = request(
      "heat_recovery_efficiency",
      {
        temperature_outdoor: q("-5", "°C"),
        temperature_extract: q("20", "°C"),
        temperature_supply: q("-10", "°C"),
      },
      "ge",
      q("15", "%"),
    );
    const outcome = await runEngine(outside);
    expect([outcome.state, outcome.reason]).toEqual([
      "not_verifiable",
      "temperature_outside_range:temperature_supply",
    ]);
    // The claim the old definition made (|-10 - -5| / 25 = 20 % >= 15 %), forged: Lean refuses it.
    const forged = await checkWithLean({
      method: "heatRecovery",
      expected: "holds",
      a: null,
      b: null,
      bound: q("15", "%"),
      ins: [q("-5", "°C"), q("20", "°C"), q("-10", "°C")],
      comparator: "ge",
      certificate: { lhs: "20", rhs: "15" },
    });
    expect([forged.status, forged.reason]).toEqual(["rejected", "not_proved"]);
  });

  it("refuses a relative margin on a zero side, in the engine and in Lean (expert review)", {
    timeout: 60_000,
  }, async () => {
    const zero = request(
      "supply_extract_overpressure",
      { "supply.1": q("0", "m3/h"), "extract.1": q("0", "m3/h") },
      "ge",
      q("10", "%"),
    );
    expect((await runEngine(zero)).reason).toBe("non_positive_input:extract");
    const forged = await checkWithLean({
      method: "covers",
      expected: "holds",
      a: null,
      b: null,
      bound: q("10", "%"),
      xs: [{ kind: "q", x: q("0", "m3/h") }],
      ys: [{ kind: "q", x: q("0", "m3/h") }],
      comparator: "ge",
      certificate: { lhs: "0", rhs: "0" },
    });
    expect([forged.status, forged.reason]).toEqual(["rejected", "not_proved"]);
  });

  it("rejects a displayed A and B that are not the values Lean computes (expert review)", {
    timeout: 60_000,
  }, async () => {
    // 1/144 against 1/144, displayed as 144 against 144: the cross products are the same.
    const { input } = await leanInput(EXAMPLES[0]?.[1] as EngineRequest);
    const forged = {
      ...input,
      shown: { value: { num: "144", den: "1" }, bound: { num: "144", den: "1" } },
    };
    const result = await checkWithLean(forged);
    expect([result.status, result.reason]).toEqual(["rejected", "not_proved"]);
  });

  it("writes only allowed term kinds into the module (expert review)", async () => {
    const { input } = await leanInput(EXAMPLES[4]?.[1] as EngineRequest);
    // A forged kind, as only a caller of the exported function could pass it.
    const forged = {
      ...input,
      xs: [{ kind: "q #eval 1 --", x: q("1", "m3/h") }],
    } as unknown as LeanInput;
    expect(generateData(forged)).toBeNull();
  });

  it("writes a negative temperature as degCNeg and nothing else into the module", async () => {
    const { input } = await leanInput(EXAMPLES[11]?.[1] as EngineRequest);
    const data = generateData(input) ?? "";
    expect(data).toContain("{ num := 7, scale := 0, unit := .degCNeg }");
    expect(data).not.toMatch(/[-−]\s*7/);
    expect(
      generateData({ ...input, ins: [q("-7", "K"), ...(input.ins ?? []).slice(1)] }),
    ).toBeNull();
    expect(generateData({ ...input, ranks: [[1, 1e9]] })).toBeNull();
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

const SEED = 20261204;
const PER_RULE = 4;

function randomCases(): { name: string; request: EngineRequest }[] {
  const next = generator(SEED);
  const int = (max: number) => 1 + Math.floor(next() * max);
  const dec = (max: number) => `${Math.floor(next() * max)},${String(int(99)).padStart(2, "0")}`;
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T;
  const any = ["le", "lt", "ge", "gt"] as const;
  const celsius = () => {
    const t = Math.floor(next() * 600) - 200;
    return `${t < 0 ? "-" : ""}${Math.floor(Math.abs(t) / 10)},${Math.abs(t) % 10}`;
  };
  const out: { name: string; request: EngineRequest }[] = [];
  for (let i = 0; i < PER_RULE; i++) {
    out.push({
      name: `ratio #${i}`,
      request: request(
        pick(["ratio_min", "ratio_max"] as const),
        { numerator: q(String(int(5000)), "m3/h"), denominator: q(String(int(80)), "pers") },
        "ge",
        q(String(int(60)), "m3/h/pers"),
      ),
    });
    const ratio = out.at(-1)?.request as EngineRequest;
    if (ratio.rule === "ratio_max") ratio.requirement.comparator = pick(["le", "lt"] as const);
    else ratio.requirement.comparator = pick(["ge", "gt"] as const);
    const parts = Object.fromEntries(
      Array.from({ length: int(5) }, (_, k) => [`part.${k + 1}`, q(String(int(400)), "l/s")]),
    );
    out.push({
      name: `sum balance #${i}`,
      request: request(
        "sum_balance",
        { ...parts, total: q(dec(1), "m3/s") },
        pick(["le", "lt"] as const),
        pick([q(String(int(20)), "%"), q(String(int(100)), "l/s")]),
      ),
    });
    const side = (prefix: string, unit: string) =>
      Object.fromEntries(
        Array.from({ length: int(4) }, (_, k) => [
          `${prefix}.${k + 1}`,
          q(String(int(3000)), unit),
        ]),
      );
    out.push({
      name: `zone #${i}`,
      request: request(
        pick(["supply_extract_overpressure", "supply_extract_underpressure"] as const),
        { ...side("supply", "m3/h"), ...side("extract", "m3/h") },
        pick(any),
        pick([q(String(int(20)), "%"), q(String(int(300)), "m3/h")]),
      ),
    });
    out.push({
      name: `installed power #${i}`,
      request: request(
        "installed_power_vs_load",
        { ...side("installed", "W"), ...side("load", "W") },
        pick(any),
        q(String(int(20)), "%"),
      ),
    });
    out.push({
      name: `fan #${i}`,
      request: request(
        "fan_pressure_vs_network",
        {
          fan_available: q(String(int(600)), "Pa"),
          density: q("1,2", "kg/m3"),
          "section.1.loss_per_m": q(dec(3), "Pa/m"),
          "section.1.length": q(String(int(80)), "m"),
          "fitting.1.zeta": q(dec(2), "1"),
          "fitting.1.velocity": q(dec(8), "m/s"),
          "component.1": q(String(int(250)), "Pa"),
        },
        pick(any),
        q(String(int(20)), "%"),
      ),
    });
    out.push({
      name: `stated duct velocity #${i}`,
      request: request(
        "stated_duct_velocity",
        {
          flow: q(String(int(10000)), "m3/h"),
          area: q(`0,${String(int(98)).padStart(2, "0")}`, "m2"),
          stated: q(dec(10), "m/s"),
        },
        pick(["le", "lt"] as const),
        pick([q(String(int(10)), "%"), q(dec(1), "m/s")]),
      ),
    });
    out.push({
      name: `coil power #${i}`,
      request: request(
        "coil_power_consistency",
        {
          flow: q(String(int(20000)), "m3/h"),
          density: q("1,2", "kg/m3"),
          heat_capacity: q("1006", "J/kg/K"),
          temperature_in: q(celsius(), "°C"),
          temperature_out: q(celsius(), "°C"),
          stated: q(String(int(200)), "kW"),
        },
        pick(["le", "lt"] as const),
        q(String(int(30)), "%"),
      ),
    });
    const supply = celsius();
    let back = celsius();
    while (back === supply) back = celsius();
    out.push({
      name: `water flow #${i}`,
      request: request(
        "water_flow_consistency",
        {
          power: q(String(int(100)), "kW"),
          density: q("1000", "kg/m3"),
          heat_capacity: q("4,186", "kJ/kg/K"),
          temperature_supply: q(supply, "°C"),
          temperature_return: q(back, "°C"),
          stated: q(dec(20), "m3/h"),
        },
        pick(["le", "lt"] as const),
        q(String(int(30)), "%"),
      ),
    });
    // The supply after recovery lies between outdoor and extract (the engine refuses otherwise).
    const tenths = (t: number) =>
      `${t < 0 ? "-" : ""}${Math.floor(Math.abs(t) / 10)},${Math.abs(t) % 10}`;
    const outdoor = Math.floor(next() * 300) - 200;
    const extract = outdoor + 1 + Math.floor(next() * 300);
    const between = outdoor + Math.floor(next() * (extract - outdoor + 1));
    out.push({
      name: `heat recovery #${i}`,
      request: request(
        "heat_recovery_efficiency",
        {
          temperature_outdoor: q(tenths(outdoor), "°C"),
          temperature_extract: q(tenths(extract), "°C"),
          temperature_supply: q(tenths(between), "°C"),
        },
        pick(any),
        q(String(int(100)), "%"),
      ),
    });
    const scale = ["C0", "C1", "C2", "C3"];
    out.push({
      name: `class #${i}`,
      request: {
        rule: "classification_match",
        inputs: {},
        stated_class: [pick(scale), pick(scale)],
        requirement: {
          comparator: "ge",
          required_class: [pick(scale), pick(scale)],
          scales: [scale, scale],
          scales_validated: true,
        },
      },
    });
  }
  // The boundary: A equals B exactly, decided both ways by the strict and the wide comparator.
  for (const comparator of ["ge", "gt"] as const) {
    out.push({
      name: `ratio boundary ${comparator}`,
      request: request(
        "ratio_min",
        { numerator: q("750", "m3/h"), denominator: q("30", "pers") },
        comparator,
        q("25", "m3/h/pers"),
      ),
    });
    out.push({
      name: `zone boundary ${comparator}`,
      request: request(
        "supply_extract_overpressure",
        { "supply.1": q("1320", "m3/h"), "extract.1": q("1200", "m3/h") },
        comparator,
        q("10", "%"),
      ),
    });
    out.push({
      name: `heat recovery boundary ${comparator}`,
      request: request(
        "heat_recovery_efficiency",
        {
          temperature_outdoor: q("-10", "°C"),
          temperature_extract: q("20", "°C"),
          temperature_supply: q("12,5", "°C"),
        },
        comparator,
        q("75", "%"),
      ),
    });
  }
  for (const comparator of ["le", "lt"] as const) {
    out.push({
      name: `balancing boundary ${comparator}`,
      request: request(
        "sum_balance",
        { "part.1": q("900", "m3/h"), total: q("1000", "m3/h") },
        comparator,
        q("10", "%"),
      ),
    });
    out.push({
      name: `stated velocity boundary ${comparator}`,
      request: request(
        "stated_duct_velocity",
        { flow: q("2160", "m3/h"), area: q("0,2", "m2"), stated: q("3,03", "m/s") },
        comparator,
        q("1", "%"),
      ),
    });
  }
  return out;
}

const RANDOM = randomCases();

async function inBatches<T, R>(items: T[], size: number, run: (item: T) => Promise<R>) {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += size)
    results.push(...(await Promise.all(items.slice(i, i + size).map(run))));
  return results;
}

describe("differential test of R20 to R29: engine against Lean", () => {
  it(`agrees on ${RANDOM.length} seeded cases (seed ${SEED})`, { timeout: 600_000 }, async () => {
    const rows = await inBatches(RANDOM, 6, async ({ name, request: r }) => {
      const outcome = await runEngine(r);
      const input = leanInputFor(r, outcome);
      const lean = input ? await checkWithLean(input) : null;
      return { name, engine: outcome.state, reason: outcome.reason, lean: lean?.status ?? null };
    });
    const decided = rows.filter((r) => r.lean !== null);
    console.info(
      `differential R20-R29: ${JSON.stringify({
        cases: rows.length,
        satisfied: rows.filter((r) => r.engine === "satisfied").length,
        violated: rows.filter((r) => r.engine === "violated").length,
        notVerifiable: rows.filter((r) => r.engine === "not_verifiable").length,
        checkedByLean: decided.length,
      })}`,
    );
    for (const row of decided)
      expect([row.name, row.lean]).toEqual([
        row.name,
        row.engine === "satisfied" ? "proved" : "refuted",
      ]);
    // Every random case is decided: no input of the generator is refused.
    expect(rows.filter((r) => r.lean === null).map((r) => [r.name, r.reason])).toEqual([]);
    expect(rows.some((r) => r.engine === "satisfied")).toBe(true);
    expect(rows.some((r) => r.engine === "violated")).toBe(true);
    const boundary = Object.fromEntries(
      rows.filter((r) => r.name.includes("boundary")).map((r) => [r.name, r.lean]),
    );
    expect(boundary).toEqual({
      "ratio boundary ge": "proved",
      "ratio boundary gt": "refuted",
      "zone boundary ge": "proved",
      "zone boundary gt": "refuted",
      "heat recovery boundary ge": "proved",
      "heat recovery boundary gt": "refuted",
      "balancing boundary le": "proved",
      "balancing boundary lt": "refuted",
      "stated velocity boundary le": "proved",
      "stated velocity boundary lt": "refuted",
    });
  });
});
