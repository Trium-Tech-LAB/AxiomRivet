// R107 to R114 (calculation models after the 1.7 audit): checks set up with the new rules, run
// through the database, the engine and Lean. Every value is fabricated and every table invented;
// the expected states were worked out by hand (engine/tests/audit_models.rs gives the numbers).
import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { type RuleId, ruleInputs } from "@/lib/checks/rules";
import { runCheck } from "@/lib/checks/run.server";
import { enterValidated, ok, projectWithAirVelocity } from "./checks-setup";
import { DB_URL, type Db, newUser, serviceClient } from "./helpers";

type Trade = "hvac" | "electrical_power" | "piping" | "sprinkler";
type Quantity = {
  kind:
    | "power"
    | "pressure"
    | "volume_flow"
    | "ratio"
    | "voltage"
    | "area"
    | "sound_level"
    | "specific_fan_power"
    | "let_through_energy";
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
const packages: Partial<Record<Trade, string>> = {};

beforeAll(async () => {
  ({ db, userId } = await newUser());
  const setup = await projectWithAirVelocity(db);
  projectId = setup.projectId;
  const fragment = ok(
    await db.from("fragment").select("id, text").eq("project_id", projectId).limit(1).single(),
  );
  fragmentId = fragment.id;
  passage = fragment.text.slice(0, 30);
  for (const trade of ["hvac", "electrical_power", "piping", "sprinkler"] as const)
    packages[trade] = ok(
      await db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: `M-${trade}`,
        p_name: `Fabricated ${trade}`,
        p_trade: trade,
      }),
    );
});

const R = (
  kind: Quantity["kind"],
  comparator: Quantity["comparator"],
  threshold: string,
  unit: string,
): Quantity => ({ kind, comparator, threshold, unit });

/** A requirement entered and validated by a person, with the given quantity. */
async function requirement(quantity: Quantity) {
  const text = "Fabricated calculation model requirement";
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

const create = async (rule: RuleId, requirementId: string, trade: Trade) =>
  db.rpc("create_check", {
    p_deliverable_id: ok(
      await db.rpc("create_deliverable", {
        p_project_id: projectId,
        p_title: "Fabricated note",
        p_work_package_id: packages[trade] as string,
      }),
    ),
    p_requirement_id: requirementId,
    p_rule: rule,
    p_object_label: `Fabricated ${rule}`,
  });

async function check(rule: RuleId, requirementId: string, trade: Trade) {
  return ok(await create(rule, requirementId, trade));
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

type Case = {
  name: string;
  rule: RuleId;
  trade: Trade;
  quantity: Quantity;
  satisfied: Inputs;
  violated: Inputs;
};

const CASES: Case[] = [
  // R107: 1.5 kW over 2000 m3/h, 2700 W/(m3/s), at most 3000; 1.7 kW is 3060.
  {
    name: "specific fan power",
    rule: "ratio_max",
    trade: "hvac",
    quantity: R("specific_fan_power", "le", "3000", "W/(m3/s)"),
    satisfied: { numerator: ["1,5", "kW"], denominator: ["2000", "m3/h"] },
    violated: { numerator: ["1,7", "kW"] },
  },
  // R108: 1 m3/s x 1.2 kg/m3 x 20 kJ/kg = 24 kW; 25 kW stated is 1 kW off, within 5 %; 26 kW not.
  {
    name: "coil by enthalpy",
    rule: "coil_enthalpy_consistency",
    trade: "hvac",
    quantity: R("ratio", "le", "5", "%"),
    satisfied: {
      flow: ["3600", "m3/h"],
      density: ["1,2", "kg/m3"],
      enthalpy_in: ["50", "kJ/kg"],
      enthalpy_out: ["30", "kJ/kg"],
      stated: ["25", "kW"],
    },
    violated: { stated: ["26", "kW"] },
  },
  // R109: 1.2 + 1.5 + 0.8 = 3.5 %, at most 4 %; with 1.4 % on the last section 4.1 %.
  {
    name: "cumulated drop",
    rule: "cumulated_voltage_drop",
    trade: "electrical_power",
    quantity: R("ratio", "le", "4", "%"),
    satisfied: { "section.1": ["1,2", "%"], "section.2": ["1,5", "%"], "section.3": ["0,8", "%"] },
    violated: { "section.3": ["1,4", "%"] },
  },
  // R110: (2.5 / 5)^2 bar = 25 kPa; 26 kPa within 10 %, 30 kPa not.
  {
    name: "valve drop",
    rule: "valve_pressure_drop_consistency",
    trade: "piping",
    quantity: R("ratio", "le", "10", "%"),
    satisfied: { flow: ["2,5", "m3/h"], kv: ["5", "m3/h"], stated: ["26", "kPa"] },
    violated: { stated: ["30", "kPa"] },
  },
  // R112: an excess of 1 dB in the second band, at most 1 dB; 41 dB there is 2 dB over.
  {
    name: "NR bands",
    rule: "nr_band_limit",
    trade: "hvac",
    quantity: R("sound_level", "le", "1", "dB"),
    satisfied: {
      "band.1.level": ["45", "dB"],
      "band.1.limit": ["47", "dB"],
      "band.2.level": ["40", "dB"],
      "band.2.limit": ["39", "dB"],
    },
    violated: { "band.2.level": ["41", "dB"] },
  },
  // R113: an invented k (FAB-STD), (101 x 2.5)^2 = 63 756.25 A2s, against 1000 A for 0.04 s plus
  // 50 %, 60 000 A2s; for 0.05 s, 75 000 A2s.
  {
    name: "thermal withstand",
    rule: "conductor_thermal_withstand",
    trade: "electrical_power",
    quantity: R("ratio", "ge", "50", "%"),
    satisfied: {
      adiabatic_factor: ["101", "A.s^0.5/mm2"],
      cross_section: ["2,5", "mm2"],
      fault_current: ["1000", "A"],
      breaking_time: ["0,04", "s"],
    },
    violated: { breaking_time: ["0,05", "s"] },
  },
  // R114: 16 mm2 against an invented minimum of 16 mm2; 10 mm2 short of it.
  {
    name: "section against the table",
    rule: "conductor_section_vs_table",
    trade: "electrical_power",
    quantity: R("area", "ge", "0", "mm2"),
    satisfied: { cross_section: ["16", "mm2"], minimum_section: ["16", "mm2"] },
    violated: { cross_section: ["10", "mm2"] },
  },
];

describe("the calculation models after the 1.7 audit, through the database, the engine and Lean", {
  timeout: 120_000,
}, () => {
  it.each(CASES)("$name: satisfied, then violated, both proved by Lean", async (c) => {
    const requirementId = await requirement(c.quantity);
    const satisfied = await check(c.rule, requirementId, c.trade);
    await enterAll(satisfied, c.satisfied);
    const first = await run(satisfied);
    expect([first.displayed_state, first.assurance]).toEqual(["satisfied", "formal_proof"]);
    expect([first.indicative, first.validation_status, first.rule_version]).toEqual([
      true,
      "not_validated",
      1,
    ]);
    const violated = await check(c.rule, requirementId, c.trade);
    await enterAll(violated, { ...c.satisfied, ...c.violated });
    const second = await run(violated);
    expect([second.displayed_state, second.assurance]).toEqual(["violated", "formal_proof"]);
  });

  it("thermal withstand from the device's let-through energy", async () => {
    const id = await check(
      "conductor_thermal_withstand",
      await requirement(R("let_through_energy", "ge", "0", "A2s")),
      "electrical_power",
    );
    await enterAll(id, {
      adiabatic_factor: ["101", "A.s^0.5/mm2"],
      cross_section: ["2,5", "mm2"],
      let_through_energy: ["0,09", "kA²s"],
    });
    expect((await run(id)).displayed_state).toBe("violated");
  });

  it("shows the sprinkler demand from its heads only as possible gaps (R111, fire safety)", async () => {
    const requirementId = await requirement(R("volume_flow", "ge", "0", "l/min"));
    const heads: Inputs = {
      design_flow: ["1200", "l/min"],
      "head_group.1.flow": ["80", "l/min"],
      "head_group.1.heads": ["12", "u"],
      "allowance.1": ["200", "l/min"],
    };
    const met = await check("sprinkler_heads_flow", requirementId, "sprinkler");
    await enterAll(met, heads);
    const first = await run(met);
    expect([first.displayed_state, first.validation_status]).toEqual([
      "not_shown_fire_safety",
      "not_validated",
    ]);
    const short = await check("sprinkler_heads_flow", requirementId, "sprinkler");
    await enterAll(short, { ...heads, "head_group.1.heads": ["14", "u"] });
    const second = await run(short);
    expect([second.displayed_state, second.assurance]).toEqual(["possible_gap", "formal_proof"]);
  });

  it("runs a rule that is not fire safety under its alias in a sprinkler package", async () => {
    const id = await check(
      "valve_pressure_drop_consistency",
      await requirement(R("ratio", "le", "10", "%")),
      "sprinkler",
    );
    const rule = ok(await db.from("rule_check").select("rule").eq("id", id).single()).rule;
    expect(rule).toBe("fire_safety_valve_pressure_drop_consistency");
    await enterAll(id, { flow: ["2,5", "m3/h"], kv: ["5", "m3/h"], stated: ["26", "kPa"] });
    expect((await run(id)).displayed_state).toBe("not_shown_fire_safety");
  });
});

describe("what each new rule binds, and the inputs it reads", () => {
  const BIND: { rule: RuleId; trade: Trade; binds: Quantity[]; refuses: Quantity[] }[] = [
    {
      rule: "ratio_max",
      trade: "hvac",
      binds: [R("specific_fan_power", "le", "2,5", "kW/(m3/s)")],
      refuses: [R("specific_fan_power", "ge", "2,5", "kW/(m3/s)")],
    },
    {
      rule: "coil_enthalpy_consistency",
      trade: "hvac",
      binds: [R("power", "le", "1", "kW"), R("ratio", "lt", "5", "%")],
      refuses: [R("power", "ge", "1", "kW"), R("pressure", "le", "1", "kPa")],
    },
    {
      rule: "cumulated_voltage_drop",
      trade: "electrical_power",
      binds: [R("voltage", "le", "6,9", "V"), R("ratio", "le", "4", "%")],
      refuses: [R("voltage", "ge", "6,9", "V"), R("area", "le", "1", "mm2")],
    },
    {
      rule: "valve_pressure_drop_consistency",
      trade: "piping",
      binds: [R("pressure", "le", "1", "kPa"), R("ratio", "le", "10", "%")],
      refuses: [R("pressure", "ge", "1", "kPa"), R("volume_flow", "le", "1", "m3/h")],
    },
    {
      rule: "sprinkler_heads_flow",
      trade: "sprinkler",
      binds: [R("volume_flow", "ge", "0", "l/min"), R("ratio", "gt", "5", "%")],
      refuses: [R("volume_flow", "le", "0", "l/min"), R("pressure", "ge", "1", "bar")],
    },
    {
      rule: "nr_band_limit",
      trade: "hvac",
      binds: [R("sound_level", "le", "0", "dB")],
      // A margin over a curve is at most, and in unweighted decibels.
      refuses: [
        R("sound_level", "lt", "1", "dB"),
        R("sound_level", "ge", "1", "dB"),
        R("sound_level", "le", "1", "dB(A)"),
      ],
    },
    {
      rule: "conductor_thermal_withstand",
      trade: "electrical_power",
      binds: [R("ratio", "ge", "10", "%"), R("let_through_energy", "gt", "1", "kA2s")],
      refuses: [R("ratio", "le", "10", "%"), R("power", "ge", "1", "W")],
    },
    {
      rule: "conductor_section_vs_table",
      trade: "electrical_power",
      binds: [R("area", "ge", "0", "mm2"), R("ratio", "ge", "10", "%")],
      refuses: [R("area", "le", "0", "mm2"), R("voltage", "ge", "1", "V")],
    },
  ];

  it.each(BIND)("$rule binds a requirement of its own quantity kinds only", async (b) => {
    for (const quantity of b.binds) {
      const created = await create(b.rule, await requirement(quantity), b.trade);
      expect(created.error, `${quantity.kind} ${quantity.comparator}`).toBeNull();
    }
    for (const quantity of b.refuses) {
      const refused = await create(b.rule, await requirement(quantity), b.trade);
      expect(
        refused.error,
        `${quantity.kind} ${quantity.comparator} ${quantity.unit}`,
      ).not.toBeNull();
    }
  });

  it("matches the database's required, optional and list inputs, written out", () => {
    const written: Record<string, { required: string; optional: string; lists: string }> = {
      coil_enthalpy_consistency: {
        required: "flow,density,enthalpy_in,enthalpy_out,stated",
        optional: "",
        lists: "",
      },
      cumulated_voltage_drop: { required: "", optional: "", lists: "section" },
      valve_pressure_drop_consistency: { required: "flow,kv,stated", optional: "", lists: "" },
      sprinkler_heads_flow: {
        required: "design_flow",
        optional: "",
        lists: "head_group.flow,head_group.heads,allowance",
      },
      nr_band_limit: { required: "", optional: "", lists: "band.level,band.limit" },
      conductor_thermal_withstand: {
        required: "adiabatic_factor,cross_section",
        optional: "let_through_energy,fault_current,breaking_time",
        lists: "",
      },
      conductor_section_vs_table: {
        required: "cross_section,minimum_section",
        optional: "",
        lists: "",
      },
    };
    const rules = Object.keys(written);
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
    for (const rule of rules) {
      const { required, optional, lists } = ruleInputs(rule as RuleId);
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

  it("registers each rule not validated, the sprinkler demand and every alias as fire safety", async () => {
    const subjects = ok(
      await serviceClient()
        .from("validation_subject")
        .select("key, version, fire_safety, enabled")
        .eq("kind", "rule")
        .in("key", [
          "coil_enthalpy_consistency",
          "cumulated_voltage_drop",
          "valve_pressure_drop_consistency",
          "sprinkler_heads_flow",
          "nr_band_limit",
          "conductor_thermal_withstand",
          "conductor_section_vs_table",
          "fire_safety_coil_enthalpy_consistency",
          "fire_safety_cumulated_voltage_drop",
          "fire_safety_valve_pressure_drop_consistency",
          "fire_safety_nr_band_limit",
          "fire_safety_conductor_thermal_withstand",
          "fire_safety_conductor_section_vs_table",
        ]),
    );
    expect(subjects).toHaveLength(13);
    for (const s of subjects) {
      expect([s.version, s.enabled], s.key).toEqual([1, true]);
      expect(s.fire_safety, s.key).toBe(
        s.key.startsWith("fire_safety_") || s.key === "sprinkler_heads_flow",
      );
    }
  });

  it("refuses a band's field a rule does not read, and a head group in another rule", async () => {
    const id = await check(
      "nr_band_limit",
      await requirement(R("sound_level", "le", "0", "dB")),
      "hvac",
    );
    for (const name of ["band.1.weighting", "head_group.1.flow", "section.1"]) {
      const refused = await db.rpc("enter_check_input", {
        p_check_id: id,
        p_name: name,
        p_value: "1",
        p_unit: "dB",
        p_source: "manual",
        p_note: "Fabricated design note",
      });
      expect(refused.error, name).not.toBeNull();
    }
  });
});
