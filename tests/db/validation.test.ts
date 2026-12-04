import { randomInt, randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { translate } from "@/i18n";
import { PROMPT_VERSION } from "@/lib/assessment/prompt";
import { resultView } from "@/lib/checks/rules";
import { buildResponseSheet } from "@/lib/export.server";
import { REQUIREMENT_PROMPT_VERSION } from "@/lib/requirements/prompt";
import { done, ductCheck, ok, projectWithAirVelocity } from "./checks-setup";
import { anonClient, type Db, ownerSql, serviceClient } from "./helpers";

const PERMISSION_DENIED = "42501";
const CHECK_VIOLATION = "23514";
const BLOCKING = "AR004";

type Account = { db: Db; userId: string; email: string };

async function account(): Promise<Account> {
  const email = `test-${randomUUID()}@example.test`;
  const db = anonClient();
  const { data, error } = await db.auth.signUp({ email, password: `pw-${randomUUID()}` });
  if (error || !data.user) throw error ?? new Error("no user");
  return { db, userId: data.user.id, email };
}

/** The operator grants (or revokes) a validator: a row written by the database owner, in SQL. */
function grantValidator(userId: string, fireSafety = false, action: "grant" | "revoke" = "grant") {
  z.uuid().parse(userId);
  ownerSql(`insert into public.validator_grant (user_id, action, fire_safety, display_name,
    granted_by_name) values ('${userId}', '${action}', ${fireSafety}, 'Fabricated Validator',
    'Operator')`);
}

/**
 * A catalog row that exists for this test only, written by the database owner. The shared local
 * database is never reset, so the row stays: it has its own random version, is not enabled, and no
 * result but this test's uses it.
 */
function testSubject(
  kind: "rule" | "feature",
  key: "duct_air_velocity_max" | "r5a_test_feature",
  fireSafety: boolean,
) {
  const version = randomInt(1_000_000, 2_000_000_000);
  ownerSql(`insert into public.validation_subject (kind, key, version, fire_safety, enabled, rule)
    values ('${kind}', '${key}', ${version}, ${fireSafety}, false,
    ${kind === "rule" ? `'${key}'` : "null"})`);
  return version;
}

const decide = (
  db: Db,
  version: number,
  status: "validated" | "withdrawn" | "not_validated",
  scope: string | null,
  basis: string | null,
  key = "r5a_test_feature",
  kind: "rule" | "feature" = "feature",
) =>
  db.rpc("decide_validation", {
    p_kind: kind,
    p_key: key,
    p_version: version,
    p_status: status,
    ...(scope !== null && { p_scope: scope }),
    ...(basis !== null && { p_basis: basis }),
  });

describe("the catalog of validation subjects", () => {
  it("holds the rules of the engine and the prompt versions in use, none of them validated", async () => {
    const { db } = await account();
    const rows = ok(await db.from("current_validation").select("*"));
    const has = (kind: string, key: string, version: number) =>
      rows.find((r) => r.kind === kind && r.key === key && r.version === version);
    for (const rule of ["duct_air_velocity_max", "pipe_water_velocity_max", "threshold"])
      for (const version of [1, 2])
        expect(has("rule", rule, version)?.status).toBe("not_validated");
    const number = (v: string) => Number(v.split("-").at(-1));
    expect(has("feature", "assessment", number(PROMPT_VERSION))?.enabled).toBe(true);
    expect(
      has("feature", "requirement_proposal", number(REQUIREMENT_PROMPT_VERSION))?.enabled,
    ).toBe(true);
  });
});

describe("writing a validation status", () => {
  let version: number;
  let validator: Account;

  beforeAll(async () => {
    version = await testSubject("feature", "r5a_test_feature", false);
    validator = await account();
    await grantValidator(validator.userId);
  }, 120_000);

  it("is refused without an authenticated person holding the validator role", async () => {
    // Anonymous: the function is not even executable.
    expect(
      (await decide(anonClient(), version, "validated", "Scope", "Basis")).error,
    ).not.toBeNull();
    // The service role has no identity: refused.
    expect(
      (await decide(serviceClient(), version, "validated", "Scope", "Basis")).error?.code,
    ).toBe(PERMISSION_DENIED);
    // An authenticated account without the role.
    const someone = await account();
    expect((await decide(someone.db, version, "validated", "Scope", "Basis")).error?.code).toBe(
      PERMISSION_DENIED,
    );
    // Nobody writes the table directly, not even the service role.
    const row = {
      kind: "feature" as const,
      key: "r5a_test_feature",
      version,
      status: "validated" as const,
      scope: "Scope",
      basis: "Basis",
      decided_by: someone.userId,
      decider_name: "Forged",
    };
    expect((await someone.db.from("validation_decision").insert(row)).error).not.toBeNull();
    expect((await serviceClient().from("validation_decision").insert(row)).error?.code).toBe(
      PERMISSION_DENIED,
    );
    // A revoked validator is refused again.
    const revoked = await account();
    await grantValidator(revoked.userId);
    await grantValidator(revoked.userId, false, "revoke");
    expect((await decide(revoked.db, version, "validated", "Scope", "Basis")).error?.code).toBe(
      PERMISSION_DENIED,
    );
  });

  it("grants validators and adds catalog rows through the owner's SQL only, never the service role", async () => {
    // The server holds the service-role key: it must not be able to make anyone a validator.
    const someone = await account();
    const service = serviceClient();
    expect(
      (
        await service.from("validator_grant").insert({
          user_id: someone.userId,
          action: "grant",
          fire_safety: true,
          display_name: "Forged",
          granted_by_name: "Forged",
        })
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
    expect(
      (
        await service.from("validation_subject").insert({
          kind: "feature",
          key: "r5a_test_feature",
          version: randomInt(1_000_000, 2_000_000_000),
          enabled: false,
        })
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
    expect((await decide(someone.db, version, "validated", "Scope", "Basis")).error?.code).toBe(
      PERMISSION_DENIED,
    );
    // A catalog row the owner adds is in the audit trail, under its own id.
    const id = ownerSql(`select id from public.validation_subject
      where kind = 'feature' and key = 'r5a_test_feature' and version = ${version}`);
    expect(
      ownerSql(`select count(*) from public.audit_event
        where table_name = 'validation_subject' and row_id = '${z.uuid().parse(id)}'`),
    ).toBe("1");
  });

  it("is refused without a scope and a basis, and a withdrawal without a basis", async () => {
    for (const [scope, basis] of [
      [null, "Feedback reviewed"],
      ["   ", "Feedback reviewed"],
      ["Rule version reviewed", null],
      ["Rule version reviewed", " "],
    ] as const)
      expect((await decide(validator.db, version, "validated", scope, basis)).error?.code).toBe(
        CHECK_VIOLATION,
      );
    expect((await decide(validator.db, version, "withdrawn", null, null)).error?.code).toBe(
      CHECK_VIOLATION,
    );
    // Setting a subject back to not_validated states why, like a withdrawal.
    for (const basis of [null, "  "])
      expect((await decide(validator.db, version, "not_validated", null, basis)).error?.code).toBe(
        CHECK_VIOLATION,
      );
    ok(await decide(validator.db, version, "not_validated", null, "Back to review"));
    const status = ok(
      await validator.db
        .from("current_validation")
        .select("status")
        .eq("key", "r5a_test_feature")
        .eq("version", version)
        .single(),
    );
    expect(status.status).toBe("not_validated");
  });

  it("records the validator's name from the grant, the scope and the basis; the latest row wins", async () => {
    ok(await decide(validator.db, version, "validated", "Whole feature", "Feedback and audit"));
    const read = async () =>
      ok(
        await validator.db
          .from("current_validation")
          .select("*")
          .eq("key", "r5a_test_feature")
          .eq("version", version)
          .single(),
      );
    expect(await read()).toMatchObject({
      status: "validated",
      decider_name: "Fabricated Validator",
      scope: "Whole feature",
      basis: "Feedback and audit",
    });
    ok(await decide(validator.db, version, "withdrawn", null, "A confirmed report"));
    expect((await read()).status).toBe("withdrawn");
    // Insert-only: no update and no delete, for the service role either.
    const service = serviceClient();
    expect(
      (await service.from("validation_decision").update({ scope: "x" }).eq("version", version))
        .error,
    ).not.toBeNull();
    expect(
      (await service.from("validation_decision").delete().eq("version", version)).error,
    ).not.toBeNull();
    expect((await read()).status).toBe("withdrawn");
  });
});

describe("a fire safety rule that is not validated", () => {
  let owner: Account;
  let checker: Account;
  let approver: Account;
  let version: number;
  let setup: Awaited<ReturnType<typeof projectWithAirVelocity>>;

  /** Records a computed result under the test's fire safety version, as the server would. */
  async function recordResult(checkId: string, state: "satisfied" | "violated") {
    const run = ok(await owner.db.rpc("prepare_check_run", { p_check_id: checkId })) as {
      digest: string;
    };
    return ok(
      await serviceClient().rpc("record_check_result", {
        p_actor_id: owner.userId,
        p_check_id: checkId,
        p_snapshot_digest: run.digest,
        p_state: state,
        p_reason: "Fabricated reason",
        p_assurance: "calculation",
        p_rule_version: version,
        p_value_num: "25",
        p_value_den: "9",
        p_value_decimal: "2.778",
        p_unit: "m/s",
        p_certificate: { comparator: "<=", lhs: "25/9", rhs: "3" },
        p_engine_output: {
          effective_bound: { num: "3", den: "1", decimal: "3", unit: "m/s" },
        },
        p_proof: null as never,
      }),
    );
  }

  beforeAll(async () => {
    [owner, checker, approver] = await Promise.all([account(), account(), account()]);
    version = await testSubject("rule", "duct_air_velocity_max", true);
    setup = await projectWithAirVelocity(owner.db);
    for (const [who, role] of [
      [checker, "checker"],
      [approver, "approver"],
    ] as const)
      ok(
        await owner.db.rpc("grant_role", {
          p_project_id: setup.projectId,
          p_email: who.email,
          p_role: role,
        }),
      );
  }, 120_000);

  it("never displays a result that finds no gap, on screen, in the dashboard or in the export", async () => {
    const satisfied = await ductCheck(owner.db, setup.projectId, setup.requirementId);
    const violated = await ductCheck(owner.db, setup.projectId, setup.requirementId);
    const satisfiedId = await recordResult(satisfied.checkId, "satisfied");
    await recordResult(violated.checkId, "violated");

    const shown = ok(
      await owner.db.from("displayed_check_result").select("*").eq("project_id", setup.projectId),
    );
    const hidden = shown.find((r) => r.check_id === satisfied.checkId);
    if (!hidden) throw new Error("no displayed result");
    expect(hidden).toMatchObject({
      displayed_state: "not_shown_fire_safety",
      indicative: true,
      validation_status: "not_validated",
    });
    // Nothing tells that it found no gap: no raw state, value, bound, reason or certificate.
    expect(hidden).not.toHaveProperty("state");
    for (const field of [
      "reason",
      "snapshot",
      "value_num",
      "value_den",
      "value_decimal",
      "unit",
      "certificate",
      "engine_output",
      "proof",
    ] as const)
      expect(hidden[field]).toBeNull();
    expect(resultView(hidden)).toMatchObject({
      state: "not_shown_fire_safety",
      reason: null,
      valueNum: null,
      valueDecimal: null,
      tolerance: null,
      effectiveBound: null,
      certificate: null,
    });
    // A possible gap keeps its value: it hides nothing that finds no gap.
    expect(shown.find((r) => r.check_id === violated.checkId)).toMatchObject({
      displayed_state: "possible_gap",
      value_num: "25",
      reason: "Fabricated reason",
    });
    expect(shown.some((r) => r.displayed_state === "satisfied")).toBe(false);

    // Reading as of now, and the dashboard (counted as not shown, never as satisfied).
    const asOf = ok(await owner.db.rpc("checks_as_of", { p_project_id: setup.projectId }));
    expect(asOf.map((r) => r.state).sort()).toEqual(["not_shown_fire_safety", "possible_gap"]);
    expect(asOf.find((r) => r.check_id === satisfied.checkId)).toMatchObject({
      value_num: null,
      value_den: null,
      value_decimal: null,
      unit: null,
    });
    expect(asOf.find((r) => r.check_id === violated.checkId)?.value_num).toBe("25");
    const counts = ok(await checker.db.rpc("dashboard_counts", { p_project_id: setup.projectId }));
    const checks = counts.filter((c) => c.metric === "checks_by_state").map((c) => c.key);
    expect(checks.sort()).toEqual([
      "not_shown_fire_safety/calculation",
      "possible_gap/calculation",
    ]);

    // The export, in both languages.
    for (const locale of ["en", "fr"] as const) {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(
        (await buildResponseSheet(owner.db, setup.projectId, locale)) as never,
      );
      const sheet = workbook.getWorksheet(translate(locale, "export.checksSheet"));
      if (!sheet) throw new Error("no sheet of checks");
      const states: string[] = [];
      sheet.eachRow((row, n) => {
        if (n === 1) return;
        const values = row.values as unknown[];
        const state = String(values[9] ?? "");
        states.push(state);
        // The value (column 8) and the tolerance (column 12) of a hidden result are not printed.
        if (state === translate(locale, "checks.states.not_shown_fire_safety"))
          expect([values[8], values[12]].map((v) => String(v ?? ""))).toEqual(["", ""]);
        else expect(String(values[8])).toContain("25/9");
      });
      expect(states.sort()).toEqual(
        [
          translate(locale, "checks.states.not_shown_fire_safety"),
          translate(locale, "checks.states.possible_gap"),
        ].sort(),
      );
      expect(states).not.toContain(translate(locale, "checks.states.satisfied"));
    }

    // Feedback volume never validates it: only a validator granted fire safety does.
    const plain = await account();
    await grantValidator(plain.userId, false);
    expect(
      (
        await decide(
          plain.db,
          version,
          "validated",
          "Rule",
          "Feedback",
          "duct_air_velocity_max",
          "rule",
        )
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
    const fire = await account();
    await grantValidator(fire.userId, true);
    ok(
      await decide(
        fire.db,
        version,
        "validated",
        "Test version only",
        "Fabricated review",
        "duct_air_velocity_max",
        "rule",
      ),
    );
    const after = ok(
      await owner.db
        .from("displayed_check_result")
        .select("displayed_state, indicative")
        .eq("id", satisfiedId)
        .single(),
    );
    expect(after).toEqual({ displayed_state: "satisfied", indicative: false });
  });

  it("blocks standard approval while a no-gap result is hidden (AR004)", async () => {
    // A fresh fire safety version, not validated.
    version = await testSubject("rule", "duct_air_velocity_max", true);
    const { checkId, deliverableId } = await ductCheck(
      owner.db,
      setup.projectId,
      setup.requirementId,
    );
    await recordResult(checkId, "satisfied");
    const revisionId = ok(
      await owner.db.rpc("submit_revision", { p_deliverable_id: deliverableId, p_label: "A" }),
    );
    const digest = ok(
      await owner.db.from("revision").select("content_digest").eq("id", revisionId).single(),
    ).content_digest;
    const transition = (db: Db, fn: "check_revision" | "approve_revision", action: string) =>
      db.rpc(fn, {
        p_revision_id: revisionId,
        p_action: action,
        p_reason: "Reviewed",
        p_content_digest: digest,
      });
    done(await transition(checker.db, "check_revision", "validate"));
    expect((await transition(approver.db, "approve_revision", "approve")).error?.code).toBe(
      BLOCKING,
    );
  });
});
