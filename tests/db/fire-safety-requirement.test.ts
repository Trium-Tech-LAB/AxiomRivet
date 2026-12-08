// Audit of 1.7, third lot (P1-3): fire safety is a matter of the requirement, no longer of the
// single trade of its work package. A requirement is a fire safety one by its work package, by a
// person's mark, or by the terms of its text; its checks run under the fire safety version of
// any rule, and a result recorded before it was one is displayed as a fire safety result nobody
// validated. Fabricated values only.
import { beforeAll, describe, expect, it } from "vitest";
import { ENGINE_RULES, engineRuleOf, isFireSafetyRule, RULES } from "@/lib/checks/rules";
import { runCheck } from "@/lib/checks/run.server";
import {
  namesDamper,
  namesEmergencyLighting,
  namesFireAlarm,
  namesSprinkler,
} from "@/lib/datasheet/fire-safety";
import { type AccessProject, type Account, accessProject } from "./access-setup";
import { done, enterValidated, ok } from "./checks-setup";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";
import { must } from "./register-setup";

const FORBIDDEN = "42501";

let t: AccessProject;
let producer: Account;
let fragment: { id: string; text: string };
let smokePackage: string;
let lowCurrentPackage: string;

type Quantity = {
  kind: "volume_flow" | "pressure" | "ratio" | "length";
  comparator: "ge" | "le";
  threshold: string;
  unit: string;
};
const FLOW: Quantity = { kind: "volume_flow", comparator: "ge", threshold: "9000", unit: "m3/h" };

/** A validated requirement with this text, in a work package of the project. */
async function requirement(text: string, quantity: Quantity, workPackageId: string) {
  const passage = fragment.text.slice(0, 12);
  const proposed = ok(
    await t.owner.db.rpc("propose_requirement", {
      p_fragment_id: fragment.id,
      p_text: text,
      p_passage: passage,
      p_origin: "human",
    }),
  );
  ok(
    await t.owner.db.rpc("decide_requirement", {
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
  const id = ok(
    await t.owner.db
      .from("requirement_version")
      .select("requirement_id")
      .eq("id", proposed)
      .single(),
  ).requirement_id;
  done(
    await t.owner.db.rpc("set_work_package", {
      p_table: "requirement",
      p_row_id: id,
      p_work_package_id: workPackageId,
    }),
  );
  return id;
}

const deliverable = async (workPackageId: string) =>
  ok(
    await t.owner.db.rpc("create_deliverable", {
      p_project_id: t.projectId,
      p_title: "Fabricated note",
      p_work_package_id: workPackageId,
    }),
  );

const check = async (
  deliverableId: string,
  requirementId: string,
  rule: (typeof RULES)[number],
  db: Db = t.owner.db,
) =>
  ok(
    await db.rpc("create_check", {
      p_deliverable_id: deliverableId,
      p_requirement_id: requirementId,
      p_rule: rule,
      p_object_label: "Fabricated object",
    }),
  );

const ruleOf = async (checkId: string) =>
  ok(await t.owner.db.from("rule_check").select("rule").eq("id", checkId).single()).rule;

async function run(checkId: string) {
  const outcome = await runCheck(t.owner.db, serviceClient(), t.owner.userId, checkId);
  if (!outcome.ok) throw new Error(outcome.message);
}

/** The current result of a check as displayed. */
const shown = async (checkId: string, db: Db = t.owner.db) =>
  ok(
    await db
      .from("displayed_check_result")
      .select("rule, displayed_state, value_num, certificate")
      .eq("check_id", checkId)
      .eq("is_current", true)
      .single(),
  );

/** The check as the screens list it today. */
const today = async (checkId: string) =>
  ok(await t.owner.db.rpc("checks_as_of", { p_project_id: t.projectId })).find(
    (c) => c.check_id === checkId,
  );

const mark = (db: Db, requirementId: string, fireSafety: boolean | null) =>
  db.rpc("set_requirement_fire_safety", {
    p_requirement_id: requirementId,
    p_fire_safety: fireSafety as boolean,
  });

const listed = async (requirementId: string, db: Db = t.owner.db) =>
  ok(await db.rpc("fire_safety_requirements", { p_project_id: t.projectId })).find(
    (r) => r.requirement_id === requirementId,
  );

beforeAll(async () => {
  t = await accessProject();
  producer = await newUser();
  await must(
    t.owner.db.rpc("add_party_member", {
      p_party_id: t.parties.internal,
      p_email: producer.email,
    }),
  );
  await must(
    t.owner.db.rpc("grant_role", {
      p_project_id: t.projectId,
      p_email: producer.email,
      p_role: "producer",
    }),
  );
  fragment = await must(
    t.owner.db.from("fragment").select("id, text").eq("document_id", t.docs.cctpA).single(),
  );
  for (const [trade, code] of [
    ["smoke_control", "DSF"],
    ["low_current", "CFA"],
  ] as const) {
    const id = await must(
      t.owner.db.rpc("create_work_package", {
        p_project_id: t.projectId,
        p_code: code,
        p_name: `Lot ${code}`,
        p_trade: trade,
      }),
    );
    if (trade === "smoke_control") smokePackage = id;
    else lowCurrentPackage = id;
  }
}, 180_000);

describe("a fire safety requirement in a work package of another trade (audit of 1.7, P1-3)", () => {
  it("runs a general rule under its fire safety version when the text names smoke extraction", async () => {
    const requirementId = await requirement(
      "Débit d'extraction de désenfumage du parc de stationnement",
      FLOW,
      t.wp.A,
    );
    expect(await listed(requirementId)).toMatchObject({ reason: "term", marked: null });
    const checkId = await check(await deliverable(t.wp.A), requirementId, "threshold");
    expect(await ruleOf(checkId)).toBe("fire_safety_threshold");
    await enterValidated(t.owner.db, checkId, "value", "12000", "m3/h");
    await run(checkId);
    // Within its bound, under a rule nobody validated: nothing of the computation is shown.
    expect(await shown(checkId)).toEqual({
      rule: "fire_safety_threshold",
      displayed_state: "not_shown_fire_safety",
      value_num: null,
      certificate: null,
    });
    const gap = await check(await deliverable(t.wp.A), requirementId, "threshold");
    await enterValidated(t.owner.db, gap, "value", "8000", "m3/h");
    await run(gap);
    expect((await shown(gap)).displayed_state).toBe("possible_gap");
  }, 120_000);

  it("leaves a requirement that names no fire safety alone", async () => {
    const requirementId = await requirement(
      "Débit d'air neuf de la salle de réunion",
      FLOW,
      t.wp.A,
    );
    expect(await listed(requirementId)).toBeUndefined();
    const checkId = await check(await deliverable(t.wp.A), requirementId, "threshold");
    expect(await ruleOf(checkId)).toBe("threshold");
    await enterValidated(t.owner.db, checkId, "value", "12000", "m3/h");
    await run(checkId);
    expect((await shown(checkId)).displayed_state).toBe("satisfied");
  }, 120_000);

  it("refuses no rule in a fire safety work package", async () => {
    // A smoke control package takes the fan pressure rule, under its fire safety version, and a
    // general rule that smoke control has under the smoke control one.
    const pressure = await requirement(
      "Pression disponible du ventilateur",
      { kind: "pressure", comparator: "ge", threshold: "50", unit: "Pa" },
      smokePackage,
    );
    expect(await listed(pressure)).toMatchObject({ reason: "package" });
    const smokeNote = await deliverable(smokePackage);
    expect(await ruleOf(await check(smokeNote, pressure, "fan_pressure_vs_network"))).toBe(
      "fire_safety_fan_pressure_vs_network",
    );
    expect(await ruleOf(await check(smokeNote, pressure, "threshold"))).toBe("smoke_threshold");
    // A low-current package takes the voltage drop of a control line.
    const drop = await requirement(
      "Chute de tension de la ligne de télécommande",
      { kind: "ratio", comparator: "le", threshold: "5", unit: "%" },
      lowCurrentPackage,
    );
    expect(
      await ruleOf(await check(await deliverable(lowCurrentPackage), drop, "voltage_drop")),
    ).toBe("fire_safety_voltage_drop");
  });

  it("masks a result recorded before a person marked the requirement, until it is run again", async () => {
    const requirementId = await requirement("Débit du ventilateur VEX 2", FLOW, t.wp.B);
    const deliverableId = await deliverable(t.wp.B);
    const checkId = await check(deliverableId, requirementId, "threshold");
    await enterValidated(t.owner.db, checkId, "value", "12000", "m3/h");
    await run(checkId);
    expect(await shown(checkId)).toMatchObject({ rule: "threshold", displayed_state: "satisfied" });

    expect((await mark(t.checker.db, requirementId, true)).error).toBeNull();
    expect(await listed(requirementId)).toMatchObject({ reason: "person", marked: true });
    // The same stored result, now of a fire safety requirement: masked on every reading.
    expect(await shown(checkId)).toEqual({
      rule: "threshold",
      displayed_state: "not_shown_fire_safety",
      value_num: null,
      certificate: null,
    });
    expect(await today(checkId)).toMatchObject({
      state: "to_revalidate",
      value_num: null,
      revalidation_reason: "the requirement is a fire safety one since this result",
    });
    const counts = ok(await t.owner.db.rpc("dashboard_counts", { p_project_id: t.projectId }));
    expect(
      counts.some((c) => c.metric === "to_revalidate" && c.key === "check" && c.count >= 1),
    ).toBe(true);
    // A revision is not submitted on it.
    const refused = await t.owner.db.rpc("submit_revision", {
      p_deliverable_id: deliverableId,
      p_label: "A",
    });
    expect(refused.error?.code).toBe("AR005");
    expect(refused.error?.message).toContain("fire safety");

    // Run again: the same check records under the fire safety version of its rule.
    await run(checkId);
    expect(await shown(checkId)).toMatchObject({
      rule: "fire_safety_threshold",
      displayed_state: "not_shown_fire_safety",
      value_num: null,
    });
    expect((await today(checkId))?.state).toBe("not_shown_fire_safety");
    const revision = ok(
      await t.owner.db.rpc("submit_revision", { p_deliverable_id: deliverableId, p_label: "A" }),
    );
    // A result that is not shown is no result that finds no gap: it blocks as before.
    expect(ok(await t.owner.db.rpc("blocking_results", { p_revision_id: revision }))).toHaveLength(
      1,
    );
    // And a check set up now takes the fire safety version at once.
    expect(await ruleOf(await check(deliverableId, requirementId, "threshold"))).toBe(
      "fire_safety_threshold",
    );
  }, 180_000);

  it("lets a person say a requirement its terms caught is not a fire safety one, and take it back", async () => {
    const requirementId = await requirement(
      "Débit de la hotte, hors désenfumage de la cuisine",
      FLOW,
      t.wp.A,
    );
    expect((await listed(requirementId))?.reason).toBe("term");
    expect((await mark(t.checker.db, requirementId, false)).error).toBeNull();
    expect(await listed(requirementId)).toMatchObject({ reason: null, marked: false });
    const checkId = await check(await deliverable(t.wp.A), requirementId, "threshold");
    expect(await ruleOf(checkId)).toBe("threshold");
    await enterValidated(t.owner.db, checkId, "value", "12000", "m3/h");
    await run(checkId);
    expect((await shown(checkId)).displayed_state).toBe("satisfied");
    // Back to the reading of its terms: the result recorded meanwhile is masked.
    expect((await mark(t.checker.db, requirementId, null)).error).toBeNull();
    expect(await listed(requirementId)).toMatchObject({ reason: "term", marked: null });
    expect((await shown(checkId)).displayed_state).toBe("not_shown_fire_safety");
  }, 120_000);

  it("masks the results of a deliverable moved into a smoke control package", async () => {
    const requirementId = await requirement("Débit du ventilateur VEX 3", FLOW, t.wp.C);
    const deliverableId = await deliverable(t.wp.C);
    const checkId = await check(deliverableId, requirementId, "threshold");
    await enterValidated(t.owner.db, checkId, "value", "12000", "m3/h");
    await run(checkId);
    expect((await shown(checkId)).displayed_state).toBe("satisfied");
    done(
      await t.owner.db.rpc("set_work_package", {
        p_table: "deliverable",
        p_row_id: deliverableId,
        p_work_package_id: smokePackage,
      }),
    );
    expect((await shown(checkId)).displayed_state).toBe("not_shown_fire_safety");
    expect((await today(checkId))?.state).toBe("to_revalidate");
    await run(checkId);
    expect(await shown(checkId)).toMatchObject({
      rule: "smoke_threshold",
      displayed_state: "not_shown_fire_safety",
    });
  }, 120_000);
});

describe("who marks a requirement", () => {
  let requirementId: string;
  let ofPackageB: string;

  beforeAll(async () => {
    requirementId = await requirement("Débit de la centrale CTA 4", FLOW, t.wp.A);
    ofPackageB = await requirement("Débit de la centrale CTA 5", FLOW, t.wp.B);
  });

  it("lets a producer say a requirement is a fire safety one, not lift it", async () => {
    expect((await mark(producer.db, requirementId, true)).error).toBeNull();
    expect((await mark(producer.db, requirementId, false)).error?.code).toBe(FORBIDDEN);
    expect((await mark(producer.db, requirementId, null)).error?.code).toBe(FORBIDDEN);
    expect((await mark(t.checker.db, requirementId, null)).error).toBeNull();
    // Every mark stays, in order, with its author.
    const rows = ok(
      await t.owner.db
        .from("requirement_fire_safety")
        .select("fire_safety, author_id")
        .eq("requirement_id", requirementId)
        .order("seq"),
    );
    expect(rows).toEqual([
      { fire_safety: true, author_id: producer.userId },
      { fire_safety: null, author_id: t.checker.userId },
    ]);
  });

  it("keeps a limited account within its work packages and an external party out", async () => {
    // `limited` holds the checker role on package A only.
    expect((await mark(t.limited.db, requirementId, true)).error).toBeNull();
    expect((await mark(t.limited.db, ofPackageB, true)).error?.code).toBe(FORBIDDEN);
    expect((await mark(t.do1.db, requirementId, true)).error?.code).toBe(FORBIDDEN);
    const outsider = await newUser();
    expect((await mark(outsider.db, requirementId, true)).error?.code).toBe(FORBIDDEN);
    // The list follows the same scope.
    await must(mark(t.checker.db, ofPackageB, true));
    const seen = ok(
      await t.limited.db.rpc("fire_safety_requirements", { p_project_id: t.projectId }),
    ).map((r) => r.requirement_id);
    expect(seen).toContain(requirementId);
    expect(seen).not.toContain(ofPackageB);
    expect(
      (await t.do1.db.rpc("fire_safety_requirements", { p_project_id: t.projectId })).error?.code,
    ).toBe(FORBIDDEN);
    const marks = ok(
      await t.limited.db
        .from("requirement_fire_safety")
        .select("requirement_id")
        .eq("project_id", t.projectId),
    ).map((r) => r.requirement_id);
    expect(marks).toContain(requirementId);
    expect(marks).not.toContain(ofPackageB);
    expect(
      ok(await t.do1.db.from("requirement_fire_safety").select("id").eq("project_id", t.projectId)),
    ).toEqual([]);
  });

  it("writes a mark through its function only, and never lifts the one of a fire safety package", async () => {
    const byHand = await t.owner.db.from("requirement_fire_safety").insert({
      project_id: t.projectId,
      requirement_id: requirementId,
      fire_safety: false,
    });
    expect(byHand.error?.code).toBe(FORBIDDEN);
    const forged = await serviceClient().from("requirement_fire_safety").insert({
      project_id: t.projectId,
      requirement_id: requirementId,
      fire_safety: false,
      author_id: t.owner.userId,
    });
    expect(forged.error?.code).toBe(FORBIDDEN);
    const smoke = await requirement("Débit d'extraction", FLOW, smokePackage);
    expect((await mark(t.checker.db, smoke, false)).error?.code).toBe("23514");
    expect((await mark(t.checker.db, smoke, null)).error?.code).toBe("23514");
    expect((await listed(smoke))?.reason).toBe("package");
  });
});

describe("the terms and the rules behind it", () => {
  const sql = (text: string) =>
    ownerSql(`select public.names_fire_safety($axr$${text}$axr$)`) === "t";

  it("reads on a requirement everything a datasheet is read by (R28)", () => {
    const phrases = [
      "Clapets coupe-feux 2 h",
      "Clapet CF motorisé",
      "Volets de désenfumage",
      "Fire-resisting dampers",
      "Smoke control damper",
      "BAES d'évacuation 45 lm",
      "Éclairage de sécurité anti-panique",
      "Emergency exit signs",
      "Escape route lighting",
      "Tableau de signalisation incendie",
      "Détecteurs optiques de fumée",
      "Détecteur de chaleur",
      "Déclencheur manuel",
      "Diffuseurs sonores",
      "CMSI de catégorie A",
      "Autonomie de l'AES",
      "Fire alarm panel",
      "Manual call points",
      "Têtes d'extinction",
      "Poste de contrôle",
      "Motopompe incendie",
      "Jockey pump",
      "Wet pipe valve sets",
      "Sprinklers ESFR",
    ];
    for (const phrase of phrases) {
      // The list holds only phrases the application reads as fire safety on a datasheet.
      expect(
        namesDamper(phrase) ||
          namesEmergencyLighting(phrase) ||
          namesFireAlarm(phrase) ||
          namesSprinkler(phrase),
        phrase,
      ).toBe(true);
      expect(sql(phrase), phrase).toBe(true);
    }
  });

  it("reads the words of fire and smoke themselves, and nothing in ordinary requirements", () => {
    for (const phrase of [
      "Débit d'extraction de désenfumage",
      "Résistance au feu des gaines",
      "Exutoires de fumées",
      "Écrans de cantonnement",
      "Télécommande des DAS",
      "Smoke extract fan duty",
      "Fire rating of the duct",
    ])
      expect(sql(phrase), phrase).toBe(true);
    for (const phrase of [
      "Vitesse d'air en gaine",
      "Niveau sonore dans les bureaux",
      "Débit de fuite des gaines classe C",
      "Extinction automatique de l'éclairage après 10 min",
      "Eau chaude sanitaire à 55 °C",
      "Chute de tension du départ éclairage",
      "Supply air temperature",
    ])
      expect(sql(phrase), phrase).toBe(false);
  });

  it("gives every rule of the engine a fire safety version at its own version", () => {
    const missing = ownerSql(`
      select coalesce(string_agg(e.enumlabel, ','), '')
      from pg_enum e join pg_type t on t.oid = e.enumtypid
      where t.typname = 'check_rule' and t.typnamespace = 'public'::regnamespace
        and not public.is_fire_safety_rule(e.enumlabel::public.check_rule)
        and not exists (
          select 1 from public.validation_subject g
          join public.validation_subject a
            on a.rule = public.fire_safety_alias(g.rule) and a.version = g.version
          where g.rule = e.enumlabel::public.check_rule and g.enabled and a.enabled
            and a.fire_safety and public.engine_rule(a.rule) = public.engine_rule(g.rule))`);
    expect(missing).toBe("");
    // The application names the same rules and maps each alias to the same engine rule.
    const database = new Map(
      ownerSql(`
        select string_agg(e.enumlabel || '=' || public.engine_rule(e.enumlabel::public.check_rule)
          || '=' || public.is_fire_safety_rule(e.enumlabel::public.check_rule), ',')
        from pg_enum e join pg_type t on t.oid = e.enumtypid
        where t.typname = 'check_rule' and t.typnamespace = 'public'::regnamespace`)
        .split(",")
        .map((row) => {
          const [rule = "", engine = "", fireSafety = ""] = row.split("=");
          return [rule, { engine, fireSafety: fireSafety === "true" }] as const;
        }),
    );
    expect([...database.keys()].sort()).toEqual([...RULES].sort());
    for (const rule of RULES) {
      expect(database.get(rule), rule).toEqual({
        engine: engineRuleOf(rule),
        fireSafety: isFireSafetyRule(rule),
      });
    }
    for (const rule of ENGINE_RULES)
      if (!isFireSafetyRule(rule))
        expect(
          RULES.some((alias) => alias.startsWith("fire_safety_") && engineRuleOf(alias) === rule),
          rule,
        ).toBe(true);
  });
});
