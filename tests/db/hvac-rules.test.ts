// 0.9 (R20, R23 to R25, R27, R29): checks set up with the HVAC and smoke control rules, run
// through the database, the engine and Lean. Every value is fabricated; the expected states were
// worked out by hand (docs/RULES-HVAC.md gives each rule's A and B).
import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { translate } from "@/i18n";
import { findBannedWords } from "@/i18n/banned-words";
import { type RuleId, resultView } from "@/lib/checks/rules";
import { runCheck } from "@/lib/checks/run.server";
import { buildResponseSheet } from "@/lib/export.server";
import { enterValidated, ok, projectWithAirVelocity } from "./checks-setup";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";

const NOT_VALIDATED = "AR001";
const PERMISSION_DENIED = "42501";
const CHECK_VIOLATION = "23514";

type Quantity = {
  kind: string;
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

beforeAll(async () => {
  ({ db, userId } = await newUser());
  const setup = await projectWithAirVelocity(db);
  projectId = setup.projectId;
  const fragment = ok(
    await db.from("fragment").select("id, text").eq("project_id", projectId).limit(1).single(),
  );
  fragmentId = fragment.id;
  passage = fragment.text.slice(0, 30);
});

/** A requirement entered and validated by a person, with the given quantity. */
async function requirement(quantity: Quantity | null, text = "Fabricated requirement") {
  const proposed = ok(
    await db.rpc("propose_requirement", {
      p_fragment_id: fragmentId,
      p_text: text,
      p_passage: passage,
      p_origin: "human",
    }),
  );
  const version = ok(await db.from("requirement_version").select("*").eq("id", proposed).single());
  if (quantity)
    ok(
      await db.rpc("decide_requirement", {
        p_revises_id: proposed,
        p_status: "validated",
        p_text: text,
        p_passage: passage,
        p_quantity_kind: quantity.kind as "ratio",
        p_comparator: quantity.comparator,
        p_threshold: quantity.threshold,
        p_unit: quantity.unit,
      }),
    );
  return { requirementId: version.requirement_id, proposedId: proposed };
}

/** A required class validated by a person: "F300 60" on a temperature and a duration scale. */
async function classRequirement() {
  const { requirementId, proposedId } = await requirement(null, "Fabricated fan class");
  ok(
    await db.rpc("decide_class_requirement", {
      p_revises_id: proposedId,
      p_text: "Fabricated fan class",
      p_passage: passage,
      p_required: ["F300", "60"],
      p_scales: [
        ["F200", "F300", "F400"],
        ["30", "60", "120"],
      ],
    }),
  );
  return requirementId;
}

let hvacPackage: string | undefined;

/** A deliverable in an HVAC work package (a project with smoke control asks for one). */
async function deliverable(title = "Fabricated note") {
  hvacPackage ??= ok(
    await db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "HV",
      p_name: "Fabricated ventilation",
      p_trade: "hvac",
    }),
  );
  return ok(
    await db.rpc("create_deliverable", {
      p_project_id: projectId,
      p_title: title,
      p_work_package_id: hvacPackage,
    }),
  );
}

async function check(rule: RuleId, requirementId: string, deliverableId?: string) {
  return ok(
    await db.rpc("create_check", {
      p_deliverable_id: deliverableId ?? (await deliverable()),
      p_requirement_id: requirementId,
      p_rule: rule,
      p_object_label: `Fabricated ${rule}`,
    }),
  );
}

async function enterLabel(checkId: string, name: string, label: string) {
  const entered = ok(
    await db.rpc("enter_check_label", {
      p_check_id: checkId,
      p_name: name,
      p_label: label,
      p_source: "manual",
      p_note: "Fabricated note",
    }),
  );
  return ok(await db.rpc("decide_check_input", { p_revises_id: entered, p_status: "validated" }));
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

type Case = {
  rule: RuleId;
  quantity: Quantity;
  satisfied: Inputs;
  /** The inputs changed from `satisfied` to make it violated. */
  violated: Inputs;
};

const R = (kind: string, comparator: Quantity["comparator"], threshold: string, unit: string) => ({
  kind,
  comparator,
  threshold,
  unit,
});

// Each satisfied case sits on its bound (A = B), so the violated one moves one value past it.
const CASES: Case[] = [
  {
    rule: "ratio_min",
    quantity: R("flow_per_occupant", "ge", "25", "m3/h/pers"),
    satisfied: { numerator: ["750", "m3/h"], denominator: ["30", "pers"] },
    violated: { denominator: ["31", "pers"] },
  },
  {
    rule: "ratio_max",
    quantity: R("ratio", "le", "120", "%"),
    satisfied: { numerator: ["1200", "m3/h"], denominator: ["1000", "m3/h"] },
    violated: { numerator: ["1210", "m3/h"] },
  },
  {
    rule: "sum_balance",
    quantity: R("volume_flow", "le", "50", "m3/h"),
    satisfied: { total: ["1000", "m3/h"], "part.1": ["400", "m3/h"], "part.2": ["560", "m3/h"] },
    violated: { "part.2": ["540", "m3/h"] },
  },
  {
    rule: "supply_extract_overpressure",
    quantity: R("ratio", "ge", "10", "%"),
    satisfied: {
      "supply.1": ["600", "m3/h"],
      "supply.2": ["500", "m3/h"],
      "extract.1": ["1000", "m3/h"],
    },
    violated: { "supply.2": ["490", "m3/h"] },
  },
  {
    rule: "supply_extract_underpressure",
    quantity: R("ratio", "ge", "10", "%"),
    satisfied: { "extract.1": ["1100", "m3/h"], "supply.1": ["1000", "m3/h"] },
    violated: { "extract.1": ["1090", "m3/h"] },
  },
  {
    rule: "installed_power_vs_load",
    quantity: R("ratio", "ge", "10", "%"),
    satisfied: { "installed.1": ["1100", "W"], "load.1": ["600", "W"], "load.2": ["400", "W"] },
    violated: { "installed.1": ["1000", "W"] },
  },
  {
    rule: "fan_pressure_vs_network",
    quantity: R("pressure", "ge", "50", "Pa"),
    satisfied: {
      fan_available: ["400", "Pa"],
      density: ["1,2", "kg/m3"],
      "section.1.loss_per_m": ["2", "Pa/m"],
      "section.1.length": ["50", "m"],
      "fitting.1.zeta": ["0,5", "1"],
      "fitting.1.velocity": ["4", "m/s"],
      "component.1": ["245,2", "Pa"],
    },
    violated: { fan_available: ["399", "Pa"] },
  },
  {
    rule: "stated_duct_velocity",
    quantity: R("ratio", "le", "5", "%"),
    satisfied: { flow: ["3600", "m3/h"], area: ["0,25", "m2"], stated: ["4,2", "m/s"] },
    violated: { stated: ["4,3", "m/s"] },
  },
  {
    rule: "coil_power_consistency",
    quantity: R("ratio", "le", "5", "%"),
    satisfied: {
      flow: ["3600", "m3/h"],
      density: ["1,2", "kg/m3"],
      heat_capacity: ["1000", "J/(kg.K)"],
      temperature_in: ["10", "°C"],
      temperature_out: ["20", "°C"],
      stated: ["12,6", "kW"],
    },
    violated: { stated: ["12,7", "kW"] },
  },
  {
    rule: "water_flow_consistency",
    quantity: R("ratio", "le", "5", "%"),
    satisfied: {
      power: ["10", "kW"],
      density: ["1000", "kg/m3"],
      heat_capacity: ["4000", "J/(kg.K)"],
      temperature_supply: ["45", "°C"],
      temperature_return: ["40", "°C"],
      stated: ["1,89", "m3/h"],
    },
    violated: { stated: ["1,9", "m3/h"] },
  },
  {
    rule: "heat_recovery_efficiency",
    quantity: R("ratio", "ge", "75", "%"),
    // A negative outdoor temperature, written with the minus sign U+2212.
    satisfied: {
      temperature_outdoor: ["−5", "°C"],
      temperature_extract: ["20", "°C"],
      temperature_supply: ["13,75", "°C"],
    },
    violated: { temperature_supply: ["13,5", "°C"] },
  },
  {
    // Version 3 of the pipe rule takes a minimum (R29).
    rule: "pipe_water_velocity_max",
    quantity: R("velocity", "ge", "0,5", "m/s"),
    satisfied: { flow: ["3,6", "m3/h"], diameter: ["40", "mm"] },
    violated: { diameter: ["60", "mm"] },
  },
];

async function enterAll(checkId: string, inputs: Inputs) {
  for (const [name, [value, unit]] of Object.entries(inputs))
    await enterValidated(db, checkId, name, value, unit);
}

describe("HVAC rules through the database, the engine and Lean", () => {
  it.each(CASES)(
    "$rule: satisfied on its bound, violated past it, both proved by Lean",
    async (c) => {
      const { requirementId } = await requirement(c.quantity);
      const satisfied = await check(c.rule, requirementId);
      await enterAll(satisfied, c.satisfied);
      const first = await run(satisfied);
      expect([first.displayed_state, first.assurance]).toEqual(["satisfied", "formal_proof"]);
      // Every result of these rules is indicative until a practitioner validates the rule (R5a).
      expect([first.indicative, first.validation_status]).toEqual([true, "not_validated"]);
      const violated = await check(c.rule, requirementId);
      await enterAll(violated, { ...c.satisfied, ...c.violated });
      const second = await run(violated);
      expect([second.displayed_state, second.assurance]).toEqual(["violated", "formal_proof"]);
      expect(second.indicative).toBe(true);
    },
  );

  it("classification_match: a stated class reaches the required class on every scale, or not", async () => {
    const requirementId = await classRequirement();
    const higher = await check("classification_match", requirementId);
    await enterLabel(higher, "stated_class.1", "F400");
    await enterLabel(higher, "stated_class.2", "120");
    const first = await run(higher);
    expect([first.displayed_state, first.assurance]).toEqual(["satisfied", "formal_proof"]);
    expect(resultView(first).ranks).toEqual([
      [2, 1],
      [2, 1],
    ]);
    const lower = await check("classification_match", requirementId);
    await enterLabel(lower, "stated_class.1", "f 200");
    await enterLabel(lower, "stated_class.2", "120");
    const second = await run(lower);
    expect([second.displayed_state, second.assurance]).toEqual(["violated", "formal_proof"]);
  });

  it("a stated class with a rejected middle component is not verifiable, never shifted", async () => {
    const requirementId = await classRequirement();
    const id = await check("classification_match", requirementId);
    await enterLabel(id, "stated_class.1", "F400");
    const middle = ok(
      await db.rpc("enter_check_label", {
        p_check_id: id,
        p_name: "stated_class.2",
        p_label: "30",
        p_source: "manual",
      }),
    );
    ok(await db.rpc("decide_check_input", { p_revises_id: middle, p_status: "rejected" }));
    await enterLabel(id, "stated_class.3", "120");
    expect((await run(id)).displayed_state).toBe("not_verifiable");
  });

  it("lets only decide_class_requirement write a class, not the server's own role", async () => {
    const { requirementId } = await requirement(R("ratio", "ge", "10", "%"));
    const version = ok(
      await db
        .from("requirement_version")
        .select("id")
        .eq("requirement_id", requirementId)
        .eq("status", "validated")
        .single(),
    );
    const forged = await serviceClient()
      .from("requirement_class")
      .insert({
        requirement_version_id: version.id,
        project_id: projectId,
        required: ["F200"],
        scales: [["F400", "F200"]],
      });
    expect(forged.error).not.toBeNull();
  });

  it("a label absent from its scale is not verifiable, never a result", async () => {
    const requirementId = await classRequirement();
    const id = await check("classification_match", requirementId);
    await enterLabel(id, "stated_class.1", "F500");
    await enterLabel(id, "stated_class.2", "60");
    const result = await run(id);
    expect(result.displayed_state).toBe("not_verifiable");
  });

  it("freezes list items in the snapshot, in item order, and leaves a rejected item out", async () => {
    const { requirementId } = await requirement(R("volume_flow", "le", "50", "m3/h"));
    const id = await check("sum_balance", requirementId);
    await enterAll(id, {
      total: ["1000", "m3/h"],
      "part.2": ["560", "m3/h"],
      "part.1": ["400", "m3/h"],
    });
    const extra = ok(
      await db.rpc("enter_check_input", {
        p_check_id: id,
        p_name: "part.3",
        p_value: "300",
        p_unit: "m3/h",
        p_source: "manual",
      }),
    );
    // A proposed item stops the run until a person decides on it.
    expect((await db.rpc("prepare_check_run", { p_check_id: id })).error?.code).toBe(NOT_VALIDATED);
    ok(await db.rpc("decide_check_input", { p_revises_id: extra, p_status: "rejected" }));
    const prepared = ok(await db.rpc("prepare_check_run", { p_check_id: id })) as {
      snapshot: { inputs: { name: string }[] };
    };
    expect(prepared.snapshot.inputs.map((i) => i.name)).toEqual(["total", "part.1", "part.2"]);
    expect((await run(id)).displayed_state).toBe("satisfied");
  });

  it("flags the latest result when an item is added or rejected after it, not when one is only proposed", async () => {
    const { requirementId } = await requirement(R("volume_flow", "le", "50", "m3/h"));
    const id = await check("sum_balance", requirementId);
    await enterAll(id, {
      total: ["1000", "m3/h"],
      "part.1": ["400", "m3/h"],
      "part.2": ["560", "m3/h"],
    });
    expect((await run(id)).displayed_state).toBe("satisfied");
    const stateNow = async () => {
      const rows = ok(await db.rpc("checks_as_of", { p_project_id: projectId }));
      const row = rows.find((r) => r.check_id === id);
      return [row?.state, row?.revalidation_reason];
    };
    const propose = async (name: string, value: string) =>
      ok(
        await db.rpc("enter_check_input", {
          p_check_id: id,
          p_name: name,
          p_value: value,
          p_unit: "m3/h",
          p_source: "manual",
        }),
      );

    // An item the last run did not read, once validated, changes the next run.
    const added = await propose("part.3", "300");
    expect(await stateNow()).toEqual(["satisfied", null]);
    ok(await db.rpc("decide_check_input", { p_revises_id: added, p_status: "validated" }));
    expect(await stateNow()).toEqual(["to_revalidate", "part.3 added: 300 m3/h"]);
    expect((await run(id)).displayed_state).toBe("violated");
    expect(await stateNow()).toEqual(["violated", null]);

    // A new value for that item, rejected, leaves it out of the next run.
    const replaced = await propose("part.3", "40");
    ok(await db.rpc("decide_check_input", { p_revises_id: replaced, p_status: "rejected" }));
    expect(await stateNow()).toEqual([
      "to_revalidate",
      "part.3 rejected, left out of the next run",
    ]);
    expect((await run(id)).displayed_state).toBe("satisfied");

    // An optional input the last run did not read counts as added too.
    const fanCase = CASES.find((c) => c.rule === "fan_pressure_vs_network");
    if (!fanCase) throw new Error("no fan case");
    const { density, ...withoutDensity } = fanCase.satisfied;
    const { requirementId: fan } = await requirement(fanCase.quantity);
    const fanCheck = await check("fan_pressure_vs_network", fan);
    await enterAll(fanCheck, withoutDensity);
    await run(fanCheck);
    await enterValidated(db, fanCheck, "density", ...(density ?? ["1,2", "kg/m3"]));
    const fanRow = ok(await db.rpc("checks_as_of", { p_project_id: projectId })).find(
      (r) => r.check_id === fanCheck,
    );
    expect([fanRow?.state, fanRow?.revalidation_reason]).toEqual([
      "to_revalidate",
      "density added: 1,2 kg/m3",
    ]);
  });

  it("refuses an input the rule does not read, an item out of range, and a label in place of a value", async () => {
    const { requirementId } = await requirement(R("ratio", "ge", "10", "%"));
    const id = await check("supply_extract_overpressure", requirementId);
    for (const name of ["supply.0", "supply.101", "supply.1.flow", "supply", "numerator", "part.1"])
      expect(
        (
          await db.rpc("enter_check_input", {
            p_check_id: id,
            p_name: name,
            p_value: "1",
            p_unit: "m3/h",
            p_source: "manual",
          })
        ).error?.code,
        name,
      ).toBe(CHECK_VIOLATION);
    expect(
      (
        await db.rpc("enter_check_label", {
          p_check_id: id,
          p_name: "supply.1",
          p_label: "F400",
          p_source: "manual",
        })
      ).error?.code,
    ).toBe(CHECK_VIOLATION);
    const classId = await check("classification_match", await classRequirement());
    expect(
      (
        await db.rpc("enter_check_input", {
          p_check_id: classId,
          p_name: "stated_class.1",
          p_value: "400",
          p_unit: "1",
          p_source: "manual",
        })
      ).error?.code,
    ).toBe(CHECK_VIOLATION);
  });

  it("takes a negative value in degrees Celsius only", async () => {
    const { requirementId } = await requirement(R("ratio", "ge", "75", "%"));
    const id = await check("heat_recovery_efficiency", requirementId);
    const enter = (value: string, unit: string) =>
      db.rpc("enter_check_input", {
        p_check_id: id,
        p_name: "temperature_outdoor",
        p_value: value,
        p_unit: unit,
        p_source: "manual",
      });
    expect((await enter("-7", "°C")).error).toBeNull();
    expect((await enter("-7", "degC")).error).toBeNull();
    expect((await enter("-7", "K")).error?.code).toBe(CHECK_VIOLATION);
    expect((await enter("--7", "°C")).error?.code).toBe(CHECK_VIOLATION);
  });

  it("binds each rule to the requirements it can read", async () => {
    const velocity = (await requirement(R("velocity", "le", "3", "m/s"))).requirementId;
    const ratio = (await requirement(R("ratio", "ge", "10", "%"))).requirementId;
    const refused = async (rule: RuleId, requirementId: string) =>
      (
        await db.rpc("create_check", {
          p_deliverable_id: await deliverable(),
          p_requirement_id: requirementId,
          p_rule: rule,
          p_object_label: "Fabricated",
        })
      ).error?.code;
    expect(await refused("ratio_min", velocity)).toBe(CHECK_VIOLATION);
    expect(await refused("heat_recovery_efficiency", velocity)).toBe(CHECK_VIOLATION);
    expect(await refused("classification_match", ratio)).toBe(CHECK_VIOLATION);
    // A ratio with a maximum comparator does not fit a minimum rule.
    expect(await refused("ratio_max", ratio)).toBe(CHECK_VIOLATION);
    expect(await refused("supply_extract_overpressure", ratio)).toBeUndefined();
  });

  it("refuses a class whose required label is off its scale, or a scale that repeats a label", async () => {
    const decide = async (required: string[], scales: string[][]) => {
      const { proposedId } = await requirement(null);
      return (
        await db.rpc("decide_class_requirement", {
          p_revises_id: proposedId,
          p_text: "Fabricated",
          p_passage: passage,
          p_required: required,
          p_scales: scales,
        })
      ).error?.code;
    };
    expect(await decide(["F500"], [["F200", "F300"]])).toBe(CHECK_VIOLATION);
    expect(await decide(["F300"], [["F300", "f 300"]])).toBe(CHECK_VIOLATION);
    expect(await decide(["F300"], [["F300"]])).toBe(CHECK_VIOLATION);
    expect(await decide(["F300", "60"], [["F200", "F300"]])).toBe(CHECK_VIOLATION);
    // At most 6 components, as many as the engine compares.
    const component = ["F200", "F300"];
    expect(await decide(Array(7).fill("F300"), Array(7).fill(component))).toBe(CHECK_VIOLATION);
    expect(await decide(Array(6).fill("F300"), Array(6).fill(component))).toBeUndefined();
    expect(await decide(["F300"], [["F200", "F300"]])).toBeUndefined();
  });

  it("is a new requirement version, never written onto a version already validated", async () => {
    const { requirementId, proposedId } = await requirement(R("ratio", "ge", "10", "%"));
    const validated = ok(
      await db
        .from("requirement_version")
        .select("id, version")
        .eq("requirement_id", requirementId)
        .eq("status", "validated")
        .single(),
    );
    expect(
      (
        await db.rpc("decide_class_requirement", {
          p_revises_id: proposedId,
          p_text: "Fabricated",
          p_passage: passage,
          p_required: ["F300"],
          p_scales: [["F200", "F300"]],
        })
      ).error?.code,
    ).toBe("AR003");
    const id = ok(
      await db.rpc("decide_class_requirement", {
        p_revises_id: validated.id,
        p_text: "Fabricated",
        p_passage: passage,
        p_required: ["F300"],
        p_scales: [["F200", "F300"]],
      }),
    );
    const version = ok(await db.from("requirement_version").select("*").eq("id", id).single());
    expect([version.version, version.quantity_kind, version.status]).toEqual([
      (validated.version ?? 0) + 1,
      null,
      "validated",
    ]);
    expect(
      (
        await serviceClient()
          .from("requirement_class")
          .update({ required: ["F200"] })
          .eq("requirement_version_id", id)
      ).error,
    ).not.toBeNull();
  });
});

describe("smoke control: possible gaps only (R27)", () => {
  let smokePackage: string;

  beforeAll(async () => {
    smokePackage = ok(
      await db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "SC",
        p_name: "Fabricated smoke control",
        p_trade: "smoke_control",
      }),
    );
  });

  const smokeDeliverable = async () =>
    ok(
      await db.rpc("create_deliverable", {
        p_project_id: projectId,
        p_title: "Fabricated smoke control note",
        p_work_package_id: smokePackage,
      }),
    );

  it("lists each smoke control rule as a fire safety subject of the catalog, not validated", async () => {
    const rows = ok(await db.from("current_validation").select("*").eq("kind", "rule"));
    const smoke = rows.filter((r) => r.key.startsWith("smoke_"));
    expect(smoke.map((r) => r.key).sort()).toEqual([
      "smoke_class_match",
      "smoke_opening_velocity",
      "smoke_ratio_max",
      "smoke_ratio_min",
      "smoke_threshold",
    ]);
    for (const r of smoke) expect([r.fire_safety, r.status]).toEqual([true, "not_validated"]);
    expect(rows.find((r) => r.key === "pipe_water_velocity_max" && r.version === 3)).toBeTruthy();
  });

  it("runs every rule under a fire safety one on a smoke control work package", async () => {
    const ruleOf = async (id: string) =>
      ok(await db.from("rule_check").select("rule").eq("id", id).single()).rule;
    // Audit lot 3: a general rule is no longer refused there, it runs as its smoke control rule.
    const { requirementId } = await requirement(R("volume_flow", "ge", "9000", "m3/h"));
    expect(await ruleOf(await check("threshold", requirementId, await smokeDeliverable()))).toBe(
      "smoke_threshold",
    );
    // A requirement checked by a smoke control rule is a smoke control one, wherever the
    // deliverable.
    expect(await ruleOf(await check("threshold", requirementId, await deliverable()))).toBe(
      "smoke_threshold",
    );
    // A deliverable holding a check of another rule moves into the package: its results are
    // displayed as fire safety ones from then on (tests/db/fire-safety-requirement.test.ts).
    const kept = (await requirement(R("volume_flow", "ge", "9000", "m3/h"))).requirementId;
    const plain = await deliverable();
    expect(await ruleOf(await check("threshold", kept, plain))).toBe("threshold");
    const moved = await db.rpc("set_work_package", {
      p_table: "deliverable",
      p_row_id: plain,
      p_work_package_id: smokePackage,
    });
    expect(moved.error).toBeNull();
    // A deliverable without a work package takes no other rule in a project with smoke control.
    const unassigned = ok(
      await db.rpc("create_deliverable", { p_project_id: projectId, p_title: "Fabricated" }),
    );
    const other = (await requirement(R("volume_flow", "ge", "9000", "m3/h"))).requirementId;
    const refusedUnassigned = await db.rpc("create_check", {
      p_deliverable_id: unassigned,
      p_requirement_id: other,
      p_rule: "threshold",
      p_object_label: "Fabricated zone",
    });
    expect(refusedUnassigned.error?.code).toBe("AR040");
    await check("smoke_threshold", other, unassigned);
    // A requirement checked by another rule on a deliverable outside smoke control takes no
    // smoke control check: the results of that check show unmasked. Once the deliverable is in
    // the package they are masked, and the requirement takes the check.
    const shownPlain = (await requirement(R("volume_flow", "ge", "9000", "m3/h"))).requirementId;
    await check("threshold", shownPlain, await deliverable());
    const smokeOn = async (requirementId: string) =>
      db.rpc("create_check", {
        p_deliverable_id: await smokeDeliverable(),
        p_requirement_id: requirementId,
        p_rule: "smoke_threshold",
        p_object_label: "Fabricated zone",
      });
    expect((await smokeOn(shownPlain)).error?.code).toBe(CHECK_VIOLATION);
    expect((await smokeOn(kept)).error).toBeNull();
  });

  it("refuses a smoke control rule version that is not a fire safety subject", () => {
    expect(() =>
      ownerSql(`insert into public.validation_subject (kind, key, version, fire_safety, enabled,
        rule) values ('rule', 'smoke_threshold', 999999, false, false, 'smoke_threshold')`),
    ).toThrow(/validation_subject_smoke_fire_safety/);
  });

  it.each([
    {
      rule: "smoke_threshold" as const,
      quantity: R("volume_flow", "ge", "9000", "m3/h"),
      satisfied: { value: ["9800", "m3/h"] } as Inputs,
      violated: { value: ["8200", "m3/h"] } as Inputs,
    },
    {
      rule: "smoke_ratio_min" as const,
      quantity: R("ratio", "ge", "60", "%"),
      satisfied: { numerator: ["6000", "m3/h"], denominator: ["10000", "m3/h"] } as Inputs,
      violated: { numerator: ["5900", "m3/h"] } as Inputs,
    },
    {
      rule: "smoke_ratio_max" as const,
      quantity: R("ratio", "le", "100", "%"),
      satisfied: { numerator: ["10000", "m3/h"], denominator: ["10000", "m3/h"] } as Inputs,
      violated: { numerator: ["10100", "m3/h"] } as Inputs,
    },
    {
      rule: "smoke_opening_velocity" as const,
      quantity: R("velocity", "le", "5", "m/s"),
      satisfied: { flow: ["18000", "m3/h"], area: ["1", "m2"] } as Inputs,
      violated: { area: ["0,9", "m2"] } as Inputs,
    },
  ])("$rule: a gap is a possible gap, no gap is never shown", async (c) => {
    const { requirementId } = await requirement(c.quantity);
    const none = await check(c.rule, requirementId, await smokeDeliverable());
    await enterAll(none, c.satisfied);
    const hidden = await run(none);
    expect(hidden.displayed_state).toBe("not_shown_fire_safety");
    // Nothing that would tell a reader the result found no gap.
    expect([hidden.value_num, hidden.certificate, hidden.engine_output, hidden.proof]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    // The stored state is read by the server alone (audit lot 3).
    expect((await db.from("check_result").select("state").eq("check_id", none)).error?.code).toBe(
      "42501",
    );
    const raw = ok(
      await serviceClient().from("check_result").select("state").eq("check_id", none).single(),
    );
    expect(raw.state).toBe("satisfied");
    const gap = await check(c.rule, requirementId, await smokeDeliverable());
    await enterAll(gap, { ...c.satisfied, ...c.violated });
    const shown = await run(gap);
    expect([shown.displayed_state, shown.assurance, shown.indicative]).toEqual([
      "possible_gap",
      "formal_proof",
      true,
    ]);
  });

  it("smoke_class_match: a class below the required one is a possible gap", async () => {
    const requirementId = await classRequirement();
    const id = await check("smoke_class_match", requirementId, await smokeDeliverable());
    await enterLabel(id, "stated_class.1", "F200");
    await enterLabel(id, "stated_class.2", "120");
    expect((await run(id)).displayed_state).toBe("possible_gap");
    const higher = await check("smoke_class_match", requirementId, await smokeDeliverable());
    await enterLabel(higher, "stated_class.1", "F400");
    await enterLabel(higher, "stated_class.2", "120");
    expect((await run(higher)).displayed_state).toBe("not_shown_fire_safety");
  });

  it.each(["en", "fr"] as const)(
    "repeats the fire safety statement in full in the export, and labels list items (%s)",
    async (locale) => {
      const { requirementId } = await requirement(R("ratio", "ge", "60", "%"));
      const id = await check("smoke_ratio_min", requirementId, await smokeDeliverable());
      await enterAll(id, { numerator: ["5000", "m3/h"], denominator: ["10000", "m3/h"] });
      await run(id);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load((await buildResponseSheet(db, projectId, locale)) as never);
      const sheet = workbook.getWorksheet(translate(locale, "export.checksSheet"));
      if (!sheet) throw new Error("no sheet of checks");
      const cells: string[] = [];
      sheet.eachRow((row) =>
        cells.push(...(row.values as unknown[]).slice(1).map((v) => String(v ?? ""))),
      );
      expect(cells).toContain(translate(locale, "checks.fireSafetyLine"));
      expect(cells).toContain(translate(locale, "validation.fireSafety"));
      expect(cells).toContain(translate(locale, "checks.states.possible_gap"));
      expect(cells.join("\n")).toContain(
        `${translate(locale, "checks.inputs.numerator")}: 5000 m3/h`,
      );
      for (const cell of cells) expect(findBannedWords(cell), cell).toEqual([]);
    },
  );

  it("is validated only by a validator granted fire safety", async () => {
    const other = await newUser();
    z.uuid().parse(other.userId);
    ownerSql(`insert into public.validator_grant (user_id, action, fire_safety, display_name,
      granted_by_name) values ('${other.userId}', 'grant', false, 'Fabricated Validator',
      'Operator')`);
    const refused = await other.db.rpc("decide_validation", {
      p_kind: "rule",
      p_key: "smoke_ratio_min",
      p_version: 1,
      p_status: "validated",
      p_scope: "Fabricated scope",
      p_basis: "Fabricated basis",
    });
    expect(refused.error?.code).toBe(PERMISSION_DENIED);
  });
});

describe("acoustics (R26 with R25b)", () => {
  it("takes a negative weighting in dB and refuses a negative value in any other unit", async () => {
    const { requirementId } = await requirement(R("sound_level", "le", "62", "dB(A)"));
    const checkId = await check("sound_level_sum", requirementId);
    await enterValidated(db, checkId, "band.1.weighting", "-26,2", "dB");
    await enterValidated(db, checkId, "band.2.weighting", "−8,6", "dB");
    const refused = await db.rpc("enter_check_input", {
      p_check_id: checkId,
      p_name: "band.1.level",
      p_value: "-3",
      p_unit: "Pa",
      p_source: "manual",
      p_note: "Fabricated design note",
    });
    expect(refused.error?.code).toBe(CHECK_VIOLATION);
  });

  it("leaves a level too close to its bound to a person, with no formal proof", async () => {
    const { requirementId } = await requirement(R("sound_level", "le", "53", "dB(A)"));
    const checkId = await check("sound_level_sum", requirementId);
    await enterValidated(db, checkId, "band.1.level", "53", "dB");
    const result = await run(checkId);
    expect([result.displayed_state, result.reason]).toEqual([
      "not_verifiable",
      "too_close_to_decide",
    ]);
    expect(result.assurance).not.toBe("formal_proof");
  });

  it("binds an acoustic rule to a sound level requirement only", async () => {
    const { requirementId } = await requirement(R("velocity", "le", "4", "m/s"));
    const refused = await db.rpc("create_check", {
      p_deliverable_id: await deliverable(),
      p_requirement_id: requirementId,
      p_rule: "sound_attenuation_chain",
      p_object_label: "Fabricated path",
    });
    expect(refused.error).not.toBeNull();
  });
});
