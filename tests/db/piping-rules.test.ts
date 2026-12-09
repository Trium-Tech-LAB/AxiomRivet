// 1.6 (R72 to R77): checks set up with the piping rules, run through the database, the engine and
// Lean. Every value is fabricated; the expected states were worked out by hand
// (docs/RULES-PIPING.md gives each rule's A and B, and the worked examples of engine/tests/piping.rs
// give the numbers).
import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { type RuleId, ruleInputs } from "@/lib/checks/rules";
import { runCheck } from "@/lib/checks/run.server";
import { enterValidated, ok, projectWithAirVelocity } from "./checks-setup";
import { DB_URL, type Db, newUser, serviceClient } from "./helpers";

type Kind = "power" | "pressure" | "volume" | "volume_flow" | "ratio" | "power_per_length";
type Quantity = {
  kind: Kind | "velocity" | "sound_level";
  comparator: "le" | "lt" | "ge" | "gt";
  threshold: string;
  unit: string;
};
type Inputs = Record<string, [string, string]>;

let db: Db;
let userId: string;
let projectId: string;
let fragmentId: string;
let passage: string;
let pipingPackage: string;

beforeAll(async () => {
  ({ db, userId } = await newUser());
  const setup = await projectWithAirVelocity(db);
  projectId = setup.projectId;
  const fragment = ok(
    await db.from("fragment").select("id, text").eq("project_id", projectId).limit(1).single(),
  );
  fragmentId = fragment.id;
  passage = fragment.text.slice(0, 30);
  pipingPackage = ok(
    await db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "PIP",
      p_name: "Fabricated piping",
      p_trade: "piping",
    }),
  );
});

/** A requirement entered and validated by a person, with the given quantity. */
async function requirement(quantity: Quantity) {
  const text = "Fabricated piping requirement";
  const proposed = ok(
    await db.rpc("propose_requirement", {
      p_fragment_id: fragmentId,
      p_text: text,
      p_passage: passage,
      p_origin: "human",
    }),
  );
  const version = ok(await db.from("requirement_version").select("*").eq("id", proposed).single());
  ok(
    await db.rpc("decide_requirement", {
      p_revises_id: proposed,
      p_status: "validated",
      p_text: text,
      p_passage: passage,
      p_quantity_kind: quantity.kind,
      p_comparator: quantity.comparator,
      p_threshold: quantity.threshold,
      p_unit: quantity.unit,
    }),
  );
  return version.requirement_id;
}

const deliverable = async () =>
  ok(
    await db.rpc("create_deliverable", {
      p_project_id: projectId,
      p_title: "Fabricated piping note",
      p_work_package_id: pipingPackage,
    }),
  );

const create = async (rule: RuleId, requirementId: string) =>
  db.rpc("create_check", {
    p_deliverable_id: await deliverable(),
    p_requirement_id: requirementId,
    p_rule: rule,
    p_object_label: `Fabricated ${rule}`,
  });

async function check(rule: RuleId, requirementId: string) {
  return ok(await create(rule, requirementId));
}

async function run(checkId: string) {
  const outcome = await runCheck(db, serviceClient(), userId, checkId);
  if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.message}`);
  return ok(
    await db
      .from("displayed_check_result")
      .select("*")
      .eq("check_id", checkId)
      .eq("is_current", true)
      .single(),
  );
}

async function enterAll(checkId: string, inputs: Inputs) {
  for (const [name, [value, unit]] of Object.entries(inputs))
    await enterValidated(db, checkId, name, value, unit);
}

const R = (
  kind: Quantity["kind"],
  comparator: Quantity["comparator"],
  threshold: string,
  unit: string,
) => ({
  kind,
  comparator,
  threshold,
  unit,
});

type Case = {
  rule: RuleId;
  quantity: Quantity;
  satisfied: Inputs;
  /** The inputs changed from `satisfied` to make it violated. */
  violated: Inputs;
};

// The worked examples of engine/tests/piping.rs. A pure number is entered with the unit "1".
const EMITTERS: Inputs = {
  flow: ["2,4", "l/s"],
  density: ["983", "kg/m3"],
  heat_capacity: ["4,18", "kJ/(kg.K)"],
  temperature_difference: ["17", "K"],
  "emitter.1": ["52000", "W"],
  "emitter.2": ["61000", "W"],
  "emitter.3": ["38500", "W"],
};
const PUMP: Inputs = {
  pump_available: ["8", "mCE"],
  density: ["998", "kg/m3"],
  "section.1.loss_per_m": ["220", "Pa/m"],
  "section.1.length": ["180", "m"],
  "fitting.1.zeta": ["2,5", "1"],
  "fitting.1.velocity": ["1,2", "m/s"],
  "component.1": ["25", "kPa"],
};
const VESSEL: Inputs = {
  vessel_volume: ["52,1", "l"],
  water_volume: ["850", "l"],
  expansion: ["0,0312", "1"],
  initial_pressure: ["1,3", "bar"],
  final_pressure: ["3,7", "bar"],
  atmospheric_pressure: ["1,0133", "bar"],
};
const OUTLETS: Inputs = {
  design_flow: ["0,35", "l/s"],
  coefficient: ["0,7", "1"],
  count: ["6", "u"],
  "outlet.1": ["0,21", "l/s"],
  "outlet.2": ["0,21", "l/s"],
  "outlet.3": ["0,15", "l/s"],
  "outlet.4": ["0,1", "l/s"],
  "outlet.5": ["0,1", "l/s"],
  "outlet.6": ["0,33", "l/s"],
};
const GRAVITY: Inputs = {
  flow: ["28", "l/s"],
  strickler: ["71", "1"],
  wetted_area: ["0,0314", "m2"],
  hydraulic_radius: ["0,0393", "m"],
  slope: ["12", "mm/m"],
};
const INSULATION: Inputs = {
  conductivity: ["0,037", "W/(m.K)"],
  temperature_difference: ["48", "K"],
  outer_diameter: ["114", "mm"],
  inner_diameter: ["60,3", "mm"],
  stated: ["17,5", "W/m"],
};

const CASES: Case[] = [
  // 983 x 4180 x 0.0024 x 17 = 167 644.752 W carried against 151 500 W plus 16 kW (167 500 W):
  // holds; with 16.2 kW it fails.
  {
    rule: "transported_power_vs_emitters",
    quantity: R("power", "ge", "16", "kW"),
    satisfied: EMITTERS,
    violated: { "emitter.3": ["38700", "W"] },
  },
  // 66 396.4 Pa of network (39 600 + 1 796.4 + 25 000) against 8 mCE = 78 453.2 Pa plus 10 kPa
  // of reserve: holds; 6 mCE = 58 839.9 Pa fails.
  {
    rule: "pump_pressure_vs_network",
    quantity: R("pressure", "ge", "10", "kPa"),
    satisfied: PUMP,
    violated: { pump_available: ["6", "mCE"] },
  },
  // 0.85 x 0.0312 x (3.7 + 1.0133) / 2.4 = 52.081965 l against 52.1 l; against 52.08 l it fails.
  {
    rule: "expansion_vessel",
    quantity: R("volume", "ge", "0", "l"),
    satisfied: VESSEL,
    violated: { vessel_volume: ["52,08", "l"] },
  },
  // 0.7 x 1.1 / sqrt(5) = 0.344354 l/s against 0.35 l/s less 0.005 l/s (0.345 l/s): holds; with a
  // reserve of 0.01 l/s (0.34 l/s) it fails.
  {
    rule: "domestic_simultaneity",
    quantity: R("volume_flow", "ge", "0,005", "l/s"),
    satisfied: OUTLETS,
    violated: { design_flow: ["0,345", "l/s"] },
  },
  // 71 x 0.0314 x 0.0393^(2/3) x 0.012^(1/2) = 28.2297 l/s against 28 l/s plus 0.2 l/s: holds; with
  // 28.3 l/s it fails.
  {
    rule: "gravity_flow",
    quantity: R("volume_flow", "ge", "0,2", "l/s"),
    satisfied: GRAVITY,
    violated: { flow: ["28,3", "l/s"] },
  },
  // 2 pi x 0.037 x 48 / ln(114 / 60.3) = 17.52163 W/m against 17.5 W/m stated: 0.0216 W/m off,
  // within 0.1 W/m; at 17.7 W/m it is 0.178 W/m off.
  {
    rule: "insulation_heat_loss_consistency",
    quantity: R("power_per_length", "le", "0,1", "W/m"),
    satisfied: INSULATION,
    violated: { stated: ["17,7", "W/m"] },
  },
];

// Each test below runs the engine and Lean two or three times: about 25 s on a CI runner, near the
// default 30 s, so the block allows 120 s like the other Lean-backed rule tests.
describe("piping rules through the database, the engine and Lean", { timeout: 120_000 }, () => {
  it.each(CASES)(
    "$rule: satisfied, then violated one value past its bound, both proved by Lean",
    async (c) => {
      const requirementId = await requirement(c.quantity);
      const satisfied = await check(c.rule, requirementId);
      await enterAll(satisfied, c.satisfied);
      const first = await run(satisfied);
      expect([first.displayed_state, first.assurance]).toEqual(["satisfied", "formal_proof"]);
      // Piping is no fire safety: an ordinary result, indicative until a practitioner validates the
      // rule (R5a).
      expect([first.indicative, first.validation_status]).toEqual([true, "not_validated"]);
      const violated = await check(c.rule, requirementId);
      await enterAll(violated, { ...c.satisfied, ...c.violated });
      const second = await run(violated);
      expect([second.displayed_state, second.assurance]).toEqual(["violated", "formal_proof"]);
      expect([second.indicative, second.validation_status]).toEqual([true, "not_validated"]);
    },
    120_000,
  );

  it("runs the models of R106 at version 2: a surface coefficient, groups of outlets", async () => {
    // The audit's pipe: 14.5577 W/m with h = 9 W/(m2.K), 15.9205 W/m without; 14.56 W/m stated.
    const fivePercent = await requirement(R("ratio", "le", "5", "%"));
    const pipe: Inputs = {
      conductivity: ["0,035", "W/(m.K)"],
      temperature_difference: ["50", "K"],
      outer_diameter: ["120,3", "mm"],
      inner_diameter: ["60,3", "mm"],
      stated: ["14,56", "W/m"],
    };
    const withH = await check("insulation_heat_loss_consistency", fivePercent);
    await enterAll(withH, { ...pipe, surface_coefficient: ["9", "W/(m2.K)"] });
    const first = await run(withH);
    expect([first.displayed_state, first.assurance, first.rule_version]).toEqual([
      "satisfied",
      "formal_proof",
      2,
    ]);
    const withoutH = await check("insulation_heat_loss_consistency", fivePercent);
    await enterAll(withoutH, pipe);
    expect((await run(withoutH)).displayed_state).toBe("violated");
    // 151 outlets, 150 of them in two groups: 0.7 x 20.15 / sqrt(150) = 1.15167 l/s.
    const flow = await requirement(R("volume_flow", "ge", "0", "l/s"));
    const main = await check("domestic_simultaneity", flow);
    await enterAll(main, {
      design_flow: ["1,16", "l/s"],
      coefficient: ["0,7", "1"],
      count: ["151", "u"],
      "outlet.1": ["0,15", "l/s"],
      "group.1.flow": ["0,1", "l/s"],
      "group.1.outlets": ["100", "u"],
      "group.2.flow": ["0,2", "l/s"],
      "group.2.outlets": ["50", "u"],
    });
    const grouped = await run(main);
    expect([grouped.displayed_state, grouped.assurance, grouped.rule_version]).toEqual([
      "satisfied",
      "formal_proof",
      2,
    ]);
  });

  it("takes a reserve as a ratio on the capacity or the demand", async () => {
    // 10 % on the power carried: 151 500 x 1.1 = 166 650 W <= 167 644.752 W; 11 % is 168 165 W.
    const ten = await requirement(R("ratio", "ge", "10", "%"));
    const holds = await check("transported_power_vs_emitters", ten);
    await enterAll(holds, EMITTERS);
    expect((await run(holds)).displayed_state).toBe("satisfied");
    const eleven = await requirement(R("ratio", "ge", "11", "%"));
    const fails = await check("transported_power_vs_emitters", eleven);
    await enterAll(fails, EMITTERS);
    expect((await run(fails)).displayed_state).toBe("violated");
    // 2 % on the probable flow: 0.35 / 1.02 = 0.343137 l/s < 0.344354 l/s.
    const two = await requirement(R("ratio", "ge", "2", "%"));
    const domestic = await check("domestic_simultaneity", two);
    await enterAll(domestic, OUTLETS);
    expect((await run(domestic)).displayed_state).toBe("violated");
  });

  it("reads the slope as millimetres per metre, centimetres per metre or a percentage", async () => {
    const requirementId = await requirement(R("volume_flow", "ge", "0", "l/s"));
    for (const slope of [
      ["12", "mm/m"],
      ["1,2", "cm/m"],
      ["1,2", "%"],
    ] as [string, string][]) {
      const id = await check("gravity_flow", requirementId);
      await enterAll(id, { ...GRAVITY, slope });
      const result = await run(id);
      expect([result.displayed_state, result.assurance], slope.join(" ")).toEqual([
        "satisfied",
        "formal_proof",
      ]);
    }
  });

  it("reads the vessel with absolute pressures and an atmospheric pressure of zero", async () => {
    // 0.85 x 0.0312 x 4.7 / 2.4 = 51.935 l exactly: a minimum holds on it and a strict one fails.
    const absolute: Inputs = {
      ...VESSEL,
      atmospheric_pressure: ["0", "bar"],
      vessel_volume: ["51,935", "l"],
      initial_pressure: ["2,3", "bar"],
      final_pressure: ["4,7", "bar"],
    };
    const ge = await check("expansion_vessel", await requirement(R("volume", "ge", "0", "l")));
    await enterAll(ge, absolute);
    expect((await run(ge)).displayed_state).toBe("satisfied");
    const gt = await check("expansion_vessel", await requirement(R("volume", "gt", "0", "l")));
    await enterAll(gt, absolute);
    expect((await run(gt)).displayed_state).toBe("violated");
  });
});

describe("what each piping rule binds, and the inputs it reads", () => {
  const BIND: {
    rule: RuleId;
    binds: Quantity[];
    refuses: Quantity[];
  }[] = [
    {
      rule: "transported_power_vs_emitters",
      binds: [R("power", "ge", "10", "kW"), R("ratio", "gt", "10", "%")],
      refuses: [R("power", "le", "10", "kW"), R("pressure", "ge", "10", "kPa")],
    },
    {
      rule: "pump_pressure_vs_network",
      binds: [R("pressure", "ge", "10", "kPa"), R("ratio", "ge", "10", "%")],
      refuses: [R("pressure", "le", "10", "kPa"), R("volume", "ge", "10", "l")],
    },
    {
      rule: "expansion_vessel",
      binds: [R("volume", "ge", "5", "l"), R("ratio", "ge", "10", "%")],
      refuses: [R("volume", "le", "5", "l"), R("volume_flow", "ge", "5", "l/s")],
    },
    {
      rule: "domestic_simultaneity",
      binds: [R("volume_flow", "ge", "0,01", "l/s"), R("ratio", "ge", "2", "%")],
      refuses: [R("volume_flow", "le", "0,01", "l/s"), R("velocity", "ge", "1", "m/s")],
    },
    {
      rule: "gravity_flow",
      binds: [R("volume_flow", "ge", "0,01", "l/s"), R("ratio", "ge", "2", "%")],
      refuses: [R("volume_flow", "le", "0,01", "l/s"), R("pressure", "ge", "1", "kPa")],
    },
    {
      rule: "insulation_heat_loss_consistency",
      binds: [R("power_per_length", "le", "0,1", "W/m"), R("ratio", "lt", "1", "%")],
      // A deviation is a maximum: a minimum is refused.
      refuses: [R("power_per_length", "ge", "0,1", "W/m"), R("power", "le", "1", "W")],
    },
  ];

  it.each(BIND)("$rule binds a requirement of its own quantity kinds only", async (b) => {
    for (const quantity of b.binds) {
      const refused = await create(b.rule, await requirement(quantity));
      expect(refused.error, `${quantity.kind} ${quantity.comparator}`).toBeNull();
    }
    for (const quantity of b.refuses) {
      const refused = await create(b.rule, await requirement(quantity));
      expect(refused.error, `${quantity.kind} ${quantity.comparator}`).not.toBeNull();
    }
  });

  // The database is authoritative for what a rule reads; the TypeScript side (FIXED_INPUTS,
  // LIST_INPUTS, OPTIONAL_INPUTS) mirrors it.
  it("matches the database's required, optional and list inputs, written out", () => {
    const rules = CASES.map((c) => c.rule);
    const rows = execFileSync(
      "psql",
      [
        DB_URL,
        "-Atc",
        `select r::text || '|' || array_to_string(public.rule_inputs(r), ',') || '|'
           || array_to_string(public.rule_optional_inputs(r), ',') || '|'
           || array_to_string(public.rule_list_inputs(r), ',')
         from unnest(enum_range(null::public.check_rule)) r
         where r::text in (${rules.map((r) => `'${r}'`).join(",")})`,
      ],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n");
    const fromDb = Object.fromEntries(
      rows.map((line) => {
        const [rule = "", required = "", optional = "", lists = ""] = line.split("|");
        return [rule, { required, optional, lists }];
      }),
    );
    expect(Object.keys(fromDb).sort()).toEqual([...rules].sort());
    const written: Record<string, { required: string; optional: string; lists: string }> = {
      transported_power_vs_emitters: {
        required: "flow,density,heat_capacity,temperature_difference",
        optional: "",
        lists: "emitter",
      },
      pump_pressure_vs_network: {
        required: "pump_available",
        optional: "density",
        lists: "section.loss_per_m,section.length,fitting.zeta,fitting.velocity,component",
      },
      expansion_vessel: {
        required:
          "vessel_volume,water_volume,expansion,initial_pressure,final_pressure,atmospheric_pressure",
        optional: "",
        lists: "",
      },
      domestic_simultaneity: {
        required: "design_flow,coefficient,count",
        optional: "",
        lists: "outlet,group.flow,group.outlets",
      },
      gravity_flow: {
        required: "flow,strickler,wetted_area,hydraulic_radius,slope",
        optional: "",
        lists: "",
      },
      insulation_heat_loss_consistency: {
        required: "conductivity,temperature_difference,outer_diameter,inner_diameter,stated",
        optional: "surface_coefficient",
        lists: "",
      },
    };
    for (const rule of rules) {
      const { required, optional, lists } = ruleInputs(rule);
      const mirrored = {
        required: required.join(","),
        optional: optional.join(","),
        lists: lists
          .flatMap(({ prefix, fields }) =>
            fields.length > 0 ? fields.map((f) => `${prefix}.${f}`) : [prefix],
          )
          .join(","),
      };
      expect(fromDb[rule], rule).toEqual(mirrored);
      expect(mirrored, rule).toEqual(written[rule]);
    }
  });

  it("refuses an input a rule does not read", async () => {
    const requirementId = await requirement(R("pressure", "ge", "0", "Pa"));
    const id = await check("pump_pressure_vs_network", requirementId);
    // The fan's capacity input is not the pump's.
    const refused = await db.rpc("enter_check_input", {
      p_check_id: id,
      p_name: "fan_available",
      p_value: "8",
      p_unit: "mCE",
      p_source: "manual",
      p_note: "Fabricated design note",
    });
    expect(refused.error).not.toBeNull();
    // Nor an item of a list the rule does not have, nor a field it does not read.
    for (const name of ["emitter.1", "outlet.1", "section.1.diameter"]) {
      const other = await db.rpc("enter_check_input", {
        p_check_id: id,
        p_name: name,
        p_value: "1",
        p_unit: "Pa",
        p_source: "manual",
        p_note: "Fabricated design note",
      });
      expect(other.error, name).not.toBeNull();
    }
  });
});

describe("what the piping rules refuse: no result", () => {
  const refused = (result: { displayed_state: string | null; reason: string | null }) => [
    result.displayed_state,
    result.reason,
  ];

  it("refuses a slope written as a bare number, never reading it as a ratio or a percentage", async () => {
    const requirementId = await requirement(R("volume_flow", "ge", "0", "l/s"));
    const id = await check("gravity_flow", requirementId);
    await enterAll(id, { ...GRAVITY, slope: ["0,012", "1"] });
    const result = await run(id);
    expect(refused(result)).toEqual(["not_verifiable", "unit_required:slope"]);
    expect(result.assurance).not.toBe("formal_proof");
  });

  it("refuses a count that is not the number of outlets listed", async () => {
    const requirementId = await requirement(R("volume_flow", "ge", "0", "l/s"));
    const id = await check("domestic_simultaneity", requirementId);
    await enterAll(id, { ...OUTLETS, count: ["5", "u"] });
    const result = await run(id);
    expect(refused(result)).toEqual(["not_verifiable", "count_mismatch:count"]);
  });

  it("refuses a single outlet, which has no simultaneity", async () => {
    const requirementId = await requirement(R("volume_flow", "ge", "0", "l/s"));
    const id = await check("domestic_simultaneity", requirementId);
    await enterAll(id, {
      design_flow: ["0,35", "l/s"],
      coefficient: ["0,7", "1"],
      count: ["1", "u"],
      "outlet.1": ["0,21", "l/s"],
    });
    expect(refused(await run(id))).toEqual(["not_verifiable", "out_of_range:count"]);
  });

  it("refuses a final pressure not above the initial one, and a negative temperature difference at entry", async () => {
    const vessel = await check("expansion_vessel", await requirement(R("volume", "ge", "0", "l")));
    await enterAll(vessel, { ...VESSEL, final_pressure: ["1,3", "bar"] });
    expect(refused(await run(vessel))).toEqual([
      "not_verifiable",
      "non_positive_input:pressure_difference",
    ]);
    // A negative difference never reaches the engine: the database refuses the value.
    const power = await check(
      "transported_power_vs_emitters",
      await requirement(R("power", "ge", "0", "W")),
    );
    const negative = await db.rpc("enter_check_input", {
      p_check_id: power,
      p_name: "temperature_difference",
      p_value: "-17",
      p_unit: "K",
      p_source: "manual",
      p_note: "Fabricated design note",
    });
    expect(negative.error?.code).toBe("23514");
  });

  it("refuses an insulation whose outer diameter does not exceed the inner one", async () => {
    const id = await check(
      "insulation_heat_loss_consistency",
      await requirement(R("power_per_length", "le", "0,1", "W/m")),
    );
    await enterAll(id, { ...INSULATION, outer_diameter: ["60,3", "mm"] });
    expect(refused(await run(id))).toEqual(["not_verifiable", "outer_diameter_not_above_inner"]);
  });

  it("leaves a deviation too close to its threshold to a person, with no formal proof", async () => {
    // 17.53 W/m is 0.00837 W/m off: 0.0084 W/m lies within the second bracket of the logarithm.
    const id = await check(
      "insulation_heat_loss_consistency",
      await requirement(R("power_per_length", "le", "0,0084", "W/m")),
    );
    await enterAll(id, { ...INSULATION, stated: ["17,53", "W/m"] });
    const result = await run(id);
    expect(refused(result)).toEqual(["not_verifiable", "too_close_to_decide"]);
    expect(result.assurance).not.toBe("formal_proof");
  });

  it("does not run gauge pressures without the atmospheric pressure (review M1)", async () => {
    // Gauge pressures with no atmospheric pressure were silently taken as absolute: 40.89 l read
    // against a vessel of 45 l satisfied, where 1.0133 bar makes the vessel short (52.08 l).
    const { atmospheric_pressure: _, ...gauge } = VESSEL;
    const id = await check("expansion_vessel", await requirement(R("volume", "ge", "0", "l")));
    await enterAll(id, { ...gauge, vessel_volume: ["45", "l"], final_pressure: ["3,7", "bar"] });
    expect((await runCheck(db, serviceClient(), userId, id)).ok).toBe(false);
    expect(ok(await db.from("check_result").select("id").eq("check_id", id))).toEqual([]);
    // With the atmospheric pressure it runs and the vessel is short.
    await enterValidated(db, id, "atmospheric_pressure", "1,0133", "bar");
    expect((await run(id)).displayed_state).toBe("violated");
  });

  it("does not run with a required input missing", async () => {
    const { final_pressure: _, ...incomplete } = VESSEL;
    const id = await check("expansion_vessel", await requirement(R("volume", "ge", "0", "l")));
    await enterAll(id, incomplete);
    const outcome = await runCheck(db, serviceClient(), userId, id);
    expect(outcome.ok).toBe(false);
    const results = ok(await db.from("check_result").select("id").eq("check_id", id));
    expect(results).toEqual([]);
  });
});
