// Review of 1.5 (2026-12-08): a sprinkler or low-current work package is fire safety as a whole.
// A general rule set up there runs under its fire safety alias (same engine rule and version), so
// that a value it finds within its bound is never shown; every rule has an alias (audit lot 3).
// Elsewhere the general rules are unchanged. Fabricated values only.
import { beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "@/lib/checks/run.server";
import { enterValidated, ok, projectWithAirVelocity } from "./checks-setup";
import { type Db, newUser, serviceClient } from "./helpers";

describe("checks of a sprinkler or low-current work package", () => {
  let db: Db;
  let userId: string;
  let projectId: string;
  let lengthRequirement: string;
  let velocityRequirement: string;
  const packages: Record<"sprinkler" | "low_current" | "hvac", string> = {
    sprinkler: "",
    low_current: "",
    hvac: "",
  };

  beforeAll(async () => {
    ({ db, userId } = await newUser());
    ({ projectId } = await projectWithAirVelocity(db));
    for (const [trade, code] of [
      ["sprinkler", "SPK"],
      ["low_current", "CFA"],
      ["hvac", "CVC"],
    ] as const)
      packages[trade] = ok(
        await db.rpc("create_work_package", {
          p_project_id: projectId,
          p_code: code,
          p_name: code,
          p_trade: trade,
        }),
      );
    const fragment = ok(
      await db.from("fragment").select("id, text").eq("project_id", projectId).limit(1).single(),
    );
    const passage = fragment.text.slice(0, 30);
    const requirement = async (kind: "length" | "velocity", threshold: string, unit: string) => {
      const proposed = ok(
        await db.rpc("propose_requirement", {
          p_fragment_id: fragment.id,
          p_text: `Fabricated requirement ${kind}`,
          p_passage: passage,
          p_origin: "human",
        }),
      );
      ok(
        await db.rpc("decide_requirement", {
          p_revises_id: proposed,
          p_status: "validated",
          p_text: `Fabricated requirement ${kind}`,
          p_passage: passage,
          p_quantity_kind: kind,
          p_comparator: kind === "length" ? "ge" : "le",
          p_threshold: threshold,
          p_unit: unit,
        }),
      );
      return ok(
        await db.from("requirement_version").select("requirement_id").eq("id", proposed).single(),
      ).requirement_id;
    };
    lengthRequirement = await requirement("length", "100", "m");
    velocityRequirement = await requirement("velocity", "4", "m/s");
  }, 120_000);

  const deliverable = async (workPackageId: string) =>
    ok(
      await db.rpc("create_deliverable", {
        p_project_id: projectId,
        p_title: "Fabricated note",
        p_work_package_id: workPackageId,
      }),
    );

  for (const trade of ["sprinkler", "low_current"] as const)
    it(`runs threshold as fire_safety_threshold in a ${trade} package and shows no finding`, async () => {
      const checkId = ok(
        await db.rpc("create_check", {
          p_deliverable_id: await deliverable(packages[trade]),
          p_requirement_id: lengthRequirement,
          p_rule: "threshold",
          p_object_label: "Fabricated loop",
        }),
      );
      const check = ok(await db.from("rule_check").select("rule").eq("id", checkId).single());
      expect(check.rule).toBe("fire_safety_threshold");
      await enterValidated(db, checkId, "value", "120", "m");
      const outcome = await runCheck(db, serviceClient(), userId, checkId);
      if (!outcome.ok) throw new Error(outcome.message);
      const shown = ok(
        await db
          .from("displayed_check_result")
          .select("rule, rule_version, displayed_state, value_num, certificate, indicative")
          .eq("check_id", checkId)
          .single(),
      );
      // Within its bound: masked, nothing of the computation shown.
      expect(shown).toMatchObject({
        rule: "fire_safety_threshold",
        rule_version: 2,
        displayed_state: "not_shown_fire_safety",
        value_num: null,
        certificate: null,
        indicative: true,
      });
    });

  it("shows a possible gap found under the alias", async () => {
    const checkId = ok(
      await db.rpc("create_check", {
        p_deliverable_id: await deliverable(packages.sprinkler),
        p_requirement_id: lengthRequirement,
        p_rule: "threshold",
        p_object_label: "Fabricated pipe run",
      }),
    );
    await enterValidated(db, checkId, "value", "80", "m");
    const outcome = await runCheck(db, serviceClient(), userId, checkId);
    if (!outcome.ok) throw new Error(outcome.message);
    const shown = ok(
      await db
        .from("displayed_check_result")
        .select("displayed_state")
        .eq("check_id", checkId)
        .single(),
    );
    expect(shown.displayed_state).toBe("possible_gap");
  });

  it("runs every rule under its fire safety alias there, and leaves other packages alone", async () => {
    // Audit lot 3: every rule of the engine has an alias, none is refused (AR041 before).
    const aliased = ok(
      await db.rpc("create_check", {
        p_deliverable_id: await deliverable(packages.sprinkler),
        p_requirement_id: velocityRequirement,
        p_rule: "duct_air_velocity_max",
        p_object_label: "Fabricated duct",
      }),
    );
    expect(ok(await db.from("rule_check").select("rule").eq("id", aliased).single()).rule).toBe(
      "fire_safety_duct_air_velocity_max",
    );
    const hvac = ok(
      await db.rpc("create_check", {
        p_deliverable_id: await deliverable(packages.hvac),
        p_requirement_id: lengthRequirement,
        p_rule: "threshold",
        p_object_label: "Fabricated duct run",
      }),
    );
    expect(ok(await db.from("rule_check").select("rule").eq("id", hvac).single()).rule).toBe(
      "threshold",
    );
  });

  it("records the result of a check moved into such a package under the alias", async () => {
    const id = await deliverable(packages.hvac);
    const checkId = ok(
      await db.rpc("create_check", {
        p_deliverable_id: id,
        p_requirement_id: lengthRequirement,
        p_rule: "threshold",
        p_object_label: "Fabricated loop moved",
      }),
    );
    await enterValidated(db, checkId, "value", "120", "m");
    ok(
      await serviceClient()
        .from("deliverable")
        .update({ work_package_id: packages.low_current })
        .eq("id", id)
        .select("id"),
    );
    const outcome = await runCheck(db, serviceClient(), userId, checkId);
    if (!outcome.ok) throw new Error(outcome.message);
    const shown = ok(
      await db
        .from("displayed_check_result")
        .select("rule, displayed_state")
        .eq("check_id", checkId)
        .single(),
    );
    expect(shown).toEqual({
      rule: "fire_safety_threshold",
      displayed_state: "not_shown_fire_safety",
    });
  });
});
