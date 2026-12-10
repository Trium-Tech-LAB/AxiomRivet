// 1.3 (R50 onwards): checks set up with the electrical power rules, run through the database, the
// engine and Lean. Every value is fabricated; the expected states were worked out by hand
// (docs/RULES-CFO.md gives each rule's A and B).
import { beforeAll, describe, expect, it } from "vitest";
import type { RuleId } from "@/lib/checks/rules";
import { evaluateSnapshot, runCheck } from "@/lib/checks/run.server";
import { enterValidated, ok, projectWithAirVelocity } from "./checks-setup";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";

type Quantity = {
  kind: "power" | "apparent_power" | "ratio" | "current" | "voltage" | "illuminance";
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
let electricalPackage: string;

beforeAll(async () => {
  ({ db, userId } = await newUser());
  const setup = await projectWithAirVelocity(db);
  projectId = setup.projectId;
  const fragment = ok(
    await db.from("fragment").select("id, text").eq("project_id", projectId).limit(1).single(),
  );
  fragmentId = fragment.id;
  passage = fragment.text.slice(0, 30);
  electricalPackage = ok(
    await db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "CFO",
      p_name: "Fabricated electrical power",
      p_trade: "electrical_power",
    }),
  );
});

/** A requirement entered and validated by a person, with the given quantity and text. */
async function requirement(quantity: Quantity, text = "Fabricated electrical requirement") {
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

async function check(rule: RuleId, requirementId: string) {
  const deliverableId = ok(
    await db.rpc("create_deliverable", {
      p_project_id: projectId,
      p_title: "Fabricated power balance",
      p_work_package_id: electricalPackage,
    }),
  );
  return ok(
    await db.rpc("create_check", {
      p_deliverable_id: deliverableId,
      p_requirement_id: requirementId,
      p_rule: rule,
      p_object_label: `Fabricated ${rule}`,
    }),
  );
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

/** Two loads in kW against a transformer in kVA, with the stated power factor. */
const BOARD: Inputs = {
  "source.1": ["400", "kVA"],
  "consumer.1.power": ["200", "kW"],
  "consumer.1.utilisation": ["0,8", "1"],
  "consumer.1.simultaneity": ["0,9", "1"],
  "consumer.2.power": ["150", "kW"],
  "consumer.2.utilisation": ["1", "1"],
  "consumer.2.simultaneity": ["0,6", "1"],
  power_factor: ["0,8", "1"],
};

describe("power balance (R50) through the database, the engine and Lean", () => {
  it("is satisfied when the transformer covers the demand and its margin, violated otherwise", async () => {
    // Demand 234 kW / 0,8 = 292,5 kVA; with 20 %: 351 kVA. 400 kVA covers it, 315 kVA does not.
    const requirementId = await requirement({
      kind: "ratio",
      comparator: "ge",
      threshold: "20",
      unit: "%",
    });
    const satisfied = await check("power_balance", requirementId);
    await enterAll(satisfied, BOARD);
    const first = await run(satisfied);
    expect([first.displayed_state, first.assurance]).toEqual(["satisfied", "formal_proof"]);
    // Not validated by any practitioner: indicative (R5a).
    expect([first.indicative, first.validation_status]).toEqual([true, "not_validated"]);
    const violated = await check("power_balance", requirementId);
    await enterAll(violated, { ...BOARD, "source.1": ["315", "kVA"] });
    const second = await run(violated);
    expect([second.displayed_state, second.assurance]).toEqual(["violated", "formal_proof"]);
  });

  it("takes a margin in kVA, and is not verifiable without the stated power factor", async () => {
    const requirementId = await requirement({
      kind: "apparent_power",
      comparator: "ge",
      threshold: "20",
      unit: "kVA",
    });
    const margin = await check("power_balance", requirementId);
    await enterAll(margin, { ...BOARD, "source.1": ["315", "kVA"] });
    // 315 >= 292,5 + 20 = 312,5.
    expect((await run(margin)).displayed_state).toBe("satisfied");
    const { power_factor: _, ...withoutFactor } = BOARD;
    const missing = await check("power_balance", requirementId);
    await enterAll(missing, withoutFactor);
    const result = await run(missing);
    expect(result.displayed_state).toBe("not_verifiable");
  });

  it("binds a supply power or a margin, never a current", async () => {
    const current = await requirement({
      kind: "current",
      comparator: "ge",
      threshold: "10",
      unit: "kA",
    });
    const refused = await db.rpc("create_check", {
      p_deliverable_id: ok(
        await db.rpc("create_deliverable", {
          p_project_id: projectId,
          p_title: "Fabricated board",
          p_work_package_id: electricalPackage,
        }),
      ),
      p_requirement_id: current,
      p_rule: "power_balance",
      p_object_label: "Fabricated board",
    });
    expect(refused.error).not.toBeNull();
  });

  it("refuses an input the rule does not read", async () => {
    const requirementId = await requirement({
      kind: "apparent_power",
      comparator: "ge",
      threshold: "0",
      unit: "kVA",
    });
    const checkId = await check("power_balance", requirementId);
    const refused = await db.rpc("enter_check_input", {
      p_check_id: checkId,
      p_name: "consumer.1.efficiency",
      p_value: "0,9",
      p_unit: "1",
      p_source: "manual",
      p_note: "Fabricated note",
    });
    expect(refused.error).not.toBeNull();
  });
});

/** A circuit: 52 A design current, a 63 A breaker, an invented tabulated current and factors. */
const CIRCUIT: Inputs = {
  tabulated_current: ["100", "A"],
  "correction.1": ["0,91", "1"],
  "correction.2": ["0,8", "1"],
  device_rating: ["63", "A"],
};

describe("cable sizing chain (R51) through the database, the engine and Lean", () => {
  it("checks the device against the design current, then the cable against the device", async () => {
    const requirementId = await requirement({
      kind: "current",
      comparator: "ge",
      threshold: "0",
      unit: "A",
    });
    // 63 A >= 52 A; then Iz = 100 x 0,91 x 0,8 = 72,8 A >= 63 A.
    const device = await check("device_rating_vs_design_current", requirementId);
    await enterAll(device, { device_rating: ["63", "A"], design_current: ["52", "A"] });
    const first = await run(device);
    expect([first.displayed_state, first.assurance]).toEqual(["satisfied", "formal_proof"]);
    expect([first.indicative, first.validation_status]).toEqual([true, "not_validated"]);
    const cable = await check("permissible_current_vs_device", requirementId);
    await enterAll(cable, CIRCUIT);
    const second = await run(cable);
    expect([second.displayed_state, second.assurance]).toEqual(["satisfied", "formal_proof"]);
    // The device factor the governing text sets: 1,2 x 63 = 75,6 A > 72,8 A.
    const fuse = await check("permissible_current_vs_device", requirementId);
    await enterAll(fuse, { ...CIRCUIT, device_factor: ["1,2", "1"] });
    const third = await run(fuse);
    expect([third.displayed_state, third.assurance]).toEqual(["violated", "formal_proof"]);
  });

  it("takes a reserve as a ratio, and binds a current or a ratio, never a power", async () => {
    const reserve = await requirement({
      kind: "ratio",
      comparator: "ge",
      threshold: "25",
      unit: "%",
    });
    // 52 x 1,25 = 65 A > 63 A.
    const device = await check("device_rating_vs_design_current", reserve);
    await enterAll(device, { device_rating: ["63", "A"], design_current: ["52", "A"] });
    expect((await run(device)).displayed_state).toBe("violated");
    const power = await requirement({
      kind: "power",
      comparator: "ge",
      threshold: "0",
      unit: "kW",
    });
    const refused = await db.rpc("create_check", {
      p_deliverable_id: ok(
        await db.rpc("create_deliverable", {
          p_project_id: projectId,
          p_title: "Fabricated circuit",
          p_work_package_id: electricalPackage,
        }),
      ),
      p_requirement_id: power,
      p_rule: "permissible_current_vs_device",
      p_object_label: "Fabricated circuit",
    });
    expect(refused.error).not.toBeNull();
    // A reserve is a minimum: a maximum on either link is refused.
    const ceiling = await requirement({
      kind: "current",
      comparator: "le",
      threshold: "10",
      unit: "A",
    });
    for (const rule of [
      "device_rating_vs_design_current",
      "permissible_current_vs_device",
    ] as const) {
      const refusedMax = await db.rpc("create_check", {
        p_deliverable_id: ok(
          await db.rpc("create_deliverable", {
            p_project_id: projectId,
            p_title: "Fabricated circuit",
            p_work_package_id: electricalPackage,
          }),
        ),
        p_requirement_id: ceiling,
        p_rule: rule,
        p_object_label: "Fabricated circuit",
      });
      expect(refusedMax.error).not.toBeNull();
    }
  });
});

/**
 * A three-phase feeder: 100 A over 50 m of 25 mm2, invented resistivity and reactance, cos 0,8, on
 * a 230/400 V network, the drop taken between a phase and the neutral.
 */
const FEEDER: Inputs = {
  phase_factor: ["1", "1"],
  current: ["100", "A"],
  length: ["50", "m"],
  cross_section: ["25", "mm2"],
  resistivity: ["0,0225", "ohm.mm2/m"],
  reactance: ["0,08", "mohm/m"],
  power_factor: ["0,8", "1"],
  phase_to_neutral_voltage: ["230", "V"],
};
const { phase_to_neutral_voltage: _simple, ...FEEDER_WITHOUT_VOLTAGE } = FEEDER;

describe("voltage drop (R52) through the database, the engine and Lean", () => {
  it("decides with the sine derived from the power factor, proved, and takes no stated sine", async () => {
    const requirementId = await requirement({
      kind: "ratio",
      comparator: "le",
      threshold: "1,7",
      unit: "%",
    });
    // 3,84 V over 230 V = 1,6696 % <= 1,7 %.
    const derived = await check("voltage_drop", requirementId);
    await enterAll(derived, FEEDER);
    const second = await run(derived);
    expect([second.displayed_state, second.assurance]).toEqual(["satisfied", "formal_proof"]);
    expect([second.indicative, second.validation_status]).toEqual([true, "not_validated"]);
    expect(second.rule_version).toBe(2);
    // A sine untied to the cosine is no input of the rule.
    await expect(enterValidated(db, derived, "sine", "0,1", "1")).rejects.toThrow();
    // cos 0,85: about 1,7547 % > 1,7 %.
    const irrational = await check("voltage_drop", requirementId);
    await enterAll(irrational, { ...FEEDER, power_factor: ["0,85", "1"] });
    const third = await run(irrational);
    expect([third.displayed_state, third.assurance]).toEqual(["violated", "formal_proof"]);
  });

  it("applies the root of three to a three-phase drop taken between phases", async () => {
    // What version 1 showed as 0,96 % of 400 V is 1,6628 %: sqrt(3) x 3,84 V over 400 V.
    const loose = await requirement({ kind: "ratio", comparator: "le", threshold: "1", unit: "%" });
    const between = { ...FEEDER_WITHOUT_VOLTAGE, line_voltage: ["400", "V"] } as Inputs;
    const refuted = await check("voltage_drop", loose);
    await enterAll(refuted, between);
    const first = await run(refuted);
    expect([first.displayed_state, first.assurance]).toEqual(["violated", "formal_proof"]);
    const tight = await requirement({
      kind: "ratio",
      comparator: "le",
      threshold: "1,67",
      unit: "%",
    });
    const held = await check("voltage_drop", tight);
    await enterAll(held, between);
    const second = await run(held);
    expect([second.displayed_state, second.assurance]).toEqual(["satisfied", "formal_proof"]);
    // Both voltages at once: the engine cannot tell between which conductors.
    await enterValidated(db, held, "phase_to_neutral_voltage", "230", "V");
    const both = await run(held);
    expect([both.displayed_state, both.reason]).toEqual([
      "not_verifiable",
      "conflicting_inputs:phase_to_neutral_voltage,line_voltage",
    ]);
  });

  it("no longer reads a voltage of unstated nature, and waits for the reference voltage", async () => {
    const requirementId = await requirement({
      kind: "ratio",
      comparator: "le",
      threshold: "1,7",
      unit: "%",
    });
    const checkId = await check("voltage_drop", requirementId);
    await enterAll(checkId, FEEDER_WITHOUT_VOLTAGE);
    // The input of version 1 is no input of the rule any more.
    await expect(enterValidated(db, checkId, "voltage", "400", "V")).rejects.toThrow();
    const waiting = await run(checkId);
    expect([waiting.displayed_state, waiting.reason]).toEqual([
      "not_verifiable",
      "missing_input:phase_to_neutral_voltage_or_line_voltage",
    ]);
    // A phase factor that is neither 1 nor 2.
    await enterValidated(db, checkId, "phase_to_neutral_voltage", "230", "V");
    await enterValidated(db, checkId, "phase_factor", "1,732", "1");
    const free = await run(checkId);
    expect([free.displayed_state, free.reason]).toEqual([
      "not_verifiable",
      "out_of_range:phase_factor",
    ]);
  });

  it("marks a result computed by an earlier version of the rule as to revalidate", async () => {
    const requirementId = await requirement({
      kind: "ratio",
      comparator: "le",
      threshold: "1,7",
      unit: "%",
    });
    const checkId = await check("voltage_drop", requirementId);
    await enterAll(checkId, FEEDER);
    // A result as version 1 of the rule recorded it.
    const old = await runCheck(db, serviceClient(), userId, checkId, async (snapshot) => {
      const outcome = await evaluateSnapshot(snapshot);
      return { ...outcome, engine: outcome.engine && { ...outcome.engine, rule_version: 1 } };
    });
    if (!old.ok) throw new Error("the run recorded no result");
    const stateOf = async () =>
      ok(await db.rpc("checks_as_of", { p_project_id: projectId })).find(
        (c) => c.check_id === checkId,
      );
    expect(await stateOf()).toMatchObject({
      state: "to_revalidate",
      rule_version: 1,
      revalidation_reason: "the rule was revised since this result",
    });
    expect(ok(await db.rpc("rule_superseded", { p_rule: "voltage_drop", p_version: 1 }))).toBe(
      true,
    );
    expect(ok(await db.rpc("rule_superseded", { p_rule: "voltage_drop", p_version: 2 }))).toBe(
      false,
    );
    // The workflow takes no result of a revised rule: not at submission, and a revision that
    // holds one (submitted before the rule changed) cannot be validated.
    const { data: row } = await db
      .from("rule_check")
      .select("deliverable_id")
      .eq("id", checkId)
      .single();
    const deliverableId = row?.deliverable_id ?? "";
    const refused = await db.rpc("submit_revision", {
      p_deliverable_id: deliverableId,
      p_label: "A",
    });
    expect([refused.error?.code, refused.error?.message]).toEqual([
      "AR005",
      expect.stringContaining("earlier version of its rule"),
    ]);
    const content = ownerSql(`select public.deliverable_content('${deliverableId}')`);
    const revisionId = ownerSql(`insert into public.revision
      (project_id, deliverable_id, label, content, content_digest, submitted_by)
      values ('${projectId}', '${deliverableId}', 'A', '${content.replaceAll("'", "''")}'::jsonb,
        public.snapshot_digest('${content.replaceAll("'", "''")}'::jsonb), '${userId}')
      returning id`).split("\n")[0] as string;
    expect(ok(await db.rpc("blocking_results", { p_revision_id: revisionId }))).toEqual([
      old.resultId,
    ]);
    // Set aside by a checker on top of that result: the decision carries no version of its own,
    // the result it rests on does (review of the pull request).
    const checker = await newUser();
    ok(
      await db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: checker.email,
        p_role: "checker",
      }),
    );
    const aside = ok(
      await checker.db.rpc("decide_not_applicable", {
        p_check_id: checkId,
        p_reason: "Fabricated feeder removed from the design.",
      }),
    );
    const again = await db.rpc("submit_revision", {
      p_deliverable_id: deliverableId,
      p_label: "B",
    });
    expect([again.error?.code, again.error?.message]).toEqual([
      "AR005",
      expect.stringContaining("earlier version of its rule"),
    ]);
    const setAside = ownerSql(`select public.deliverable_content('${deliverableId}')`);
    const second = ownerSql(`insert into public.revision
      (project_id, deliverable_id, label, content, content_digest, submitted_by)
      values ('${projectId}', '${deliverableId}', 'B', '${setAside.replaceAll("'", "''")}'::jsonb,
        public.snapshot_digest('${setAside.replaceAll("'", "''")}'::jsonb), '${userId}')
      returning id`).split("\n")[0] as string;
    expect(ok(await db.rpc("blocking_results", { p_revision_id: second }))).toEqual([aside]);
    // Run again by the current version: the state is the result's.
    await run(checkId);
    expect(await stateOf()).toMatchObject({ state: "satisfied", rule_version: 2 });
  });

  it("binds a maximum in volts or as a ratio, never a minimum or a current", async () => {
    const deliverable = async () =>
      ok(
        await db.rpc("create_deliverable", {
          p_project_id: projectId,
          p_title: "Fabricated feeder",
          p_work_package_id: electricalPackage,
        }),
      );
    for (const quantity of [
      { kind: "ratio", comparator: "ge", threshold: "1", unit: "%" },
      { kind: "current", comparator: "le", threshold: "10", unit: "A" },
    ] as const) {
      const refused = await db.rpc("create_check", {
        p_deliverable_id: await deliverable(),
        p_requirement_id: await requirement(quantity),
        p_rule: "voltage_drop",
        p_object_label: "Fabricated feeder",
      });
      expect(refused.error).not.toBeNull();
    }
    const volts = await requirement({
      kind: "voltage",
      comparator: "le",
      threshold: "4",
      unit: "V",
    });
    // In volts the reference voltage still says between which conductors: 3,84 V <= 4 V between
    // phase and neutral, 6,65 V > 4 V between phases.
    const checkId = await check("voltage_drop", volts);
    await enterAll(checkId, FEEDER);
    expect((await run(checkId)).displayed_state).toBe("satisfied");
    const between = await check("voltage_drop", volts);
    await enterAll(between, { ...FEEDER_WITHOUT_VOLTAGE, line_voltage: ["400", "V"] });
    expect((await run(between)).displayed_state).toBe("violated");
  });
});

/** A board fault: 230 V, an invented factor of 1,05, R = 12 mohm, X = 16 mohm: Ik = 12 075 A. */
const FAULT: Inputs = {
  voltage: ["230", "V"],
  "factor.1": ["1,05", "1"],
  loop_resistance: ["12", "mohm"],
  loop_reactance: ["16", "mohm"],
};

describe("breaking capacity (R53) through the database, the engine and Lean", () => {
  it("is decided against a stated current and against one recomputed by squares", async () => {
    const requirementId = await requirement({
      kind: "current",
      comparator: "ge",
      threshold: "0",
      unit: "kA",
    });
    const stated = await check("breaking_capacity_vs_short_circuit", requirementId);
    await enterAll(stated, {
      breaking_capacity: ["15", "kA"],
      short_circuit_current: ["12", "kA"],
    });
    const first = await run(stated);
    expect([first.displayed_state, first.assurance]).toEqual(["satisfied", "formal_proof"]);
    expect([first.indicative, first.validation_status]).toEqual([true, "not_validated"]);
    const recomputed = await check("breaking_capacity_vs_impedance", requirementId);
    await enterAll(recomputed, { ...FAULT, breaking_capacity: ["10", "kA"] });
    const second = await run(recomputed);
    expect([second.displayed_state, second.assurance]).toEqual(["violated", "formal_proof"]);
  });

  it("binds a minimum current or ratio, never a maximum or a voltage", async () => {
    for (const quantity of [
      { kind: "current", comparator: "le", threshold: "10", unit: "kA" },
      { kind: "voltage", comparator: "ge", threshold: "230", unit: "V" },
    ] as const) {
      for (const rule of [
        "breaking_capacity_vs_impedance",
        "breaking_capacity_vs_short_circuit",
      ] as const) {
        const refused = await db.rpc("create_check", {
          p_deliverable_id: ok(
            await db.rpc("create_deliverable", {
              p_project_id: projectId,
              p_title: "Fabricated board",
              p_work_package_id: electricalPackage,
            }),
          ),
          p_requirement_id: await requirement(quantity),
          p_rule: rule,
          p_object_label: "Fabricated board",
        });
        expect(refused.error).not.toBeNull();
      }
    }
  });
});

describe("stated lighting values (R54) through the database, the engine and Lean", () => {
  it("checks a stated illuminance and uniformity as stated, never recomputed", async () => {
    // Invented: at least 500 lx and a uniformity of at least 60 %; the note states 520 lx and 0,55.
    const illuminance = await check(
      "threshold",
      await requirement({ kind: "illuminance", comparator: "ge", threshold: "500", unit: "lx" }),
    );
    await enterAll(illuminance, { value: ["520", "lx"] });
    const first = await run(illuminance);
    expect([first.displayed_state, first.assurance]).toEqual(["satisfied", "formal_proof"]);
    const uniformity = await check(
      "threshold",
      await requirement({ kind: "ratio", comparator: "ge", threshold: "60", unit: "%" }),
    );
    await enterAll(uniformity, { value: ["0,55", "1"] });
    const second = await run(uniformity);
    expect([second.displayed_state, second.assurance]).toEqual(["violated", "formal_proof"]);
    expect([second.indicative, second.validation_status]).toEqual([true, "not_validated"]);
    // A uniformity is no illuminance: a value in lux against a ratio is not verifiable.
    const lux = await check(
      "threshold",
      await requirement({ kind: "ratio", comparator: "ge", threshold: "60", unit: "%" }),
    );
    await enterAll(lux, { value: ["520", "lx"] });
    expect((await run(lux)).displayed_state).toBe("not_verifiable");
  });
});

describe("emergency lighting illuminance as fire safety (maintainer, 2026-12-07)", () => {
  const minimum = { kind: "illuminance", comparator: "ge", threshold: "5", unit: "lx" } as const;
  const emergency = "Fabricated: éclairage de sécurité d'évacuation, 5 lx au sol";

  async function ruleOf(checkId: string) {
    return ok(await db.from("rule_check").select("rule").eq("id", checkId).single()).rule;
  }

  it("shows only possible gaps, never a satisfied result", async () => {
    const met = await check("emergency_illuminance", await requirement(minimum, emergency));
    await enterAll(met, { value: ["6", "lx"] });
    const first = await run(met);
    expect(first.displayed_state).toBe("not_shown_fire_safety");
    expect([first.indicative, first.validation_status]).toEqual([true, "not_validated"]);
    const short = await check("emergency_illuminance", await requirement(minimum, emergency));
    await enterAll(short, { value: ["3", "lx"] });
    const second = await run(short);
    expect([second.displayed_state, second.assurance]).toEqual(["possible_gap", "formal_proof"]);
  });

  it("turns the plain threshold into the fire safety rule on a requirement naming emergency lighting", async () => {
    for (const [text, quantity] of [
      [emergency, minimum],
      ["Fabricated BAES ambiance", minimum],
      ["Fabricated escape route lighting", minimum],
      // Nothing ties the unit to the kind: an illuminance in lx is read from its unit too.
      [emergency, { ...minimum, kind: "ratio" }],
    ] as const) {
      const id = await check("threshold", await requirement(quantity, text));
      expect(await ruleOf(id)).toBe("emergency_illuminance");
      await enterAll(id, { value: ["6", "lx"] });
      expect((await run(id)).displayed_state).toBe("not_shown_fire_safety");
    }
    // An ordinary illuminance keeps the plain threshold, and a result it can state.
    const office = await check("threshold", await requirement(minimum, "Fabricated office"));
    expect(await ruleOf(office)).toBe("threshold");
    await enterAll(office, { value: ["6", "lx"] });
    expect((await run(office)).displayed_state).toBe("satisfied");
    // The rule is not chosen beside ordinary checks of a requirement naming no term.
    const officeRequirement = ok(
      await db.from("rule_check").select("requirement_id").eq("id", office).single(),
    ).requirement_id;
    await expect(check("emergency_illuminance", officeRequirement)).rejects.toThrow();
    // Five checks run through the engine and Lean: past the default 30 s on a busy CI runner.
  }, 120_000);

  it("binds an illuminance only, any bound, and refuses a rule that is not fire safety", async () => {
    await expect(
      check(
        "emergency_illuminance",
        await requirement(
          { kind: "ratio", comparator: "ge", threshold: "60", unit: "%" },
          emergency,
        ),
      ),
    ).rejects.toThrow();
    // A maximum shows only possible gaps too.
    const maximum = await check(
      "threshold",
      await requirement({ ...minimum, comparator: "le", unit: "l x" }, emergency),
    );
    expect(await ruleOf(maximum)).toBe("emergency_illuminance");
    await enterAll(maximum, { value: ["4", "lx"] });
    expect((await run(maximum)).displayed_state).toBe("not_shown_fire_safety");
    await expect(check("ratio_min", await requirement(minimum, emergency))).rejects.toThrow();
    // A datasheet the fire safety exception covers sends smoke_threshold (R28): outside a smoke
    // control package, emergency lighting stays its own subject.
    expect(
      await ruleOf(await check("smoke_threshold", await requirement(minimum, emergency))),
    ).toBe("emergency_illuminance");
    // A minimum illuminance naming no term may be checked as fire safety by a person's choice;
    // the plain threshold then becomes that rule too.
    const chosen = await requirement(minimum, "Fabricated corridor");
    await check("emergency_illuminance", chosen);
    expect(await ruleOf(await check("threshold", chosen))).toBe("emergency_illuminance");
  });

  it("has a fire safety subject for every enabled version of the threshold rule it runs", async () => {
    const subjects = ok(
      await serviceClient()
        .from("validation_subject")
        .select("key, version, fire_safety, enabled")
        .eq("kind", "rule")
        .in("key", ["threshold", "emergency_illuminance"]),
    );
    const alias = subjects.filter((s) => s.key === "emergency_illuminance");
    for (const t of subjects.filter((s) => s.key === "threshold" && s.enabled))
      expect(alias.find((a) => a.version === t.version)?.fire_safety, `v${t.version}`).toBe(true);
  });

  it("records a result under the fire safety rule once the requirement is revised into emergency lighting", async () => {
    const id = await requirement(minimum, "Fabricated stair");
    const plain = await check("threshold", id);
    await enterAll(plain, { value: ["6", "lx"] });
    expect((await run(plain)).displayed_state).toBe("satisfied");
    const current = ok(
      await db
        .from("requirement_version")
        .select("id")
        .eq("requirement_id", id)
        .eq("status", "validated")
        .order("created_at", { ascending: false })
        .limit(1)
        .single(),
    );
    ok(
      await db.rpc("decide_requirement", {
        p_revises_id: current.id,
        p_status: "validated",
        p_text: "Fabricated stair, éclairage de sécurité",
        p_passage: passage,
        p_quantity_kind: "illuminance",
        p_comparator: "ge",
        p_threshold: "5",
        p_unit: "lx",
      }),
    );
    const again = await run(plain);
    expect([again.rule, again.displayed_state]).toEqual([
      "emergency_illuminance",
      "not_shown_fire_safety",
    ]);
    // A check of its own with the rule may be added beside the older one.
    expect(await ruleOf(await check("emergency_illuminance", id))).toBe("emergency_illuminance");
  });
});
