import { beforeAll, describe, expect, it } from "vitest";
import { resultView } from "@/lib/checks/rules";
import { evaluateSnapshot, runCheck } from "@/lib/checks/run.server";
import {
  currentResult,
  ductCheck,
  enterValidated,
  ok,
  projectWithAirVelocity,
} from "./checks-setup";
import { type Db, newUser, serviceClient } from "./helpers";

const NOT_VALIDATED = "AR001";
const STALE = "AR003";
const PERMISSION_DENIED = "42501";
const CHECK_VIOLATION = "23514";

describe("checks: validated values, results, assurance", () => {
  let db: Db;
  let userId: string;
  let projectId: string;
  let requirementId: string;

  beforeAll(async () => {
    ({ db, userId } = await newUser());
    ({ projectId, requirementId } = await projectWithAirVelocity(db));
  });

  it("runs the report's example: satisfied at 25/9 with a formal proof, and stores the snapshot", async () => {
    const { checkId } = await ductCheck(db, projectId, requirementId);
    const run = await runCheck(db, serviceClient(), userId, checkId);
    expect(run.ok).toBe(true);
    const result = ok(await currentResult(db, checkId));
    expect([result.displayed_state, result.assurance, result.value_num, result.value_den]).toEqual([
      "satisfied",
      "formal_proof",
      "25",
      "9",
    ]);
    expect((result.proof as { status: string }).status).toBe("proved");
    expect(result.snapshot_digest).toMatch(/^[0-9a-f]{64}$/);
    expect(result.input_ids).toHaveLength(2);
    expect(result.requirement_version_id).not.toBeNull();
  });

  it("gives violated with a formal proof on 0.18 m2", async () => {
    const { checkId } = await ductCheck(db, projectId, requirementId, "0,18");
    await runCheck(db, serviceClient(), userId, checkId);
    const result = ok(await currentResult(db, checkId));
    expect([result.displayed_state, result.assurance, result.value_num, result.value_den]).toEqual([
      "violated",
      "formal_proof",
      "250",
      "81",
    ]);
  });

  it("refuses a run on an unvalidated value (AR001), in the database", async () => {
    const { checkId } = await ductCheck(db, projectId, requirementId);
    ok(
      await db.rpc("enter_check_input", {
        p_check_id: checkId,
        p_name: "area",
        p_value: "0,25",
        p_unit: "m2",
        p_source: "manual",
      }),
    );
    const prepared = await db.rpc("prepare_check_run", { p_check_id: checkId });
    expect(prepared.error?.code).toBe(NOT_VALIDATED);
    const forged = await serviceClient().rpc("record_check_result", {
      p_actor_id: userId,
      p_check_id: checkId,
      p_snapshot_digest: "0".repeat(64),
      p_state: "satisfied",
      p_reason: null as never,
      p_assurance: "calculation",
      p_rule_version: 1,
      p_value_num: "1",
      p_value_den: "1",
      p_value_decimal: "1.000",
      p_unit: "m/s",
      p_certificate: null as never,
      p_engine_output: null as never,
      p_proof: null as never,
    });
    expect(forged.error?.code).toBe(NOT_VALIDATED);
  });

  it("refuses a run once the requirement is rejected (AR001)", async () => {
    const other = await newUser();
    const setup = await projectWithAirVelocity(other.db);
    const { checkId } = await ductCheck(other.db, setup.projectId, setup.requirementId);
    ok(
      await other.db.rpc("decide_requirement", {
        p_revises_id: setup.validatedVersionId as string,
        p_status: "rejected",
        p_text: setup.air.text as string,
        p_passage: setup.air.passage as string,
      }),
    );
    const prepared = await other.db.rpc("prepare_check_run", { p_check_id: checkId });
    expect(prepared.error?.code).toBe(NOT_VALIDATED);
  });

  it("does not let a user write a result: record_check_result is the server's only", async () => {
    const { checkId } = await ductCheck(db, projectId, requirementId);
    const attempt = await db.rpc("record_check_result", {
      p_actor_id: userId,
      p_check_id: checkId,
      p_snapshot_digest: "0".repeat(64),
      p_state: "satisfied",
      p_reason: null as never,
      p_assurance: "calculation",
      p_rule_version: 1,
      p_value_num: "1",
      p_value_den: "1",
      p_value_decimal: "1.000",
      p_unit: "m/s",
      p_certificate: null as never,
      p_engine_output: null as never,
      p_proof: null as never,
    });
    expect(attempt.error?.code).toBe(PERMISSION_DENIED);
    const direct = await db.from("check_result").insert({
      project_id: projectId,
      check_id: checkId,
      state: "satisfied",
      rule: "threshold",
      actor_id: userId,
    } as never);
    expect(direct.error?.code).toBe(PERMISSION_DENIED);
  });

  it("refuses a result whose inputs changed during the run (AR003)", async () => {
    const { checkId } = await ductCheck(db, projectId, requirementId);
    const run = await runCheck(db, serviceClient(), userId, checkId, async (snapshot) => {
      const outcome = await evaluateSnapshot(snapshot);
      await enterValidated(db, checkId, "area", "0,30", "m2");
      return outcome;
    });
    expect(run).toMatchObject({ ok: false, code: STALE });
    expect((await db.from("check_result").select("id").eq("check_id", checkId)).data).toEqual([]);
  });

  it("never claims a formal proof the proof record does not carry", async () => {
    const { checkId } = await ductCheck(db, projectId, requirementId);
    const digest = (
      ok(await db.rpc("prepare_check_run", { p_check_id: checkId })) as { digest: string }
    ).digest;
    const forged = await serviceClient().rpc("record_check_result", {
      p_actor_id: userId,
      p_check_id: checkId,
      p_snapshot_digest: digest,
      p_state: "satisfied",
      p_reason: null as never,
      p_assurance: "formal_proof",
      p_rule_version: 1,
      p_value_num: "25",
      p_value_den: "9",
      p_value_decimal: "2.778",
      p_unit: "m/s",
      p_certificate: null as never,
      p_engine_output: null as never,
      p_proof: { status: "proof_unavailable" },
    });
    expect(forged.error?.code).toBe(CHECK_VIOLATION);
  });

  it("shows not_verifiable, never satisfied, when Lean is not on PATH", async () => {
    const { checkId } = await ductCheck(db, projectId, requirementId);
    const path = process.env.PATH;
    process.env.PATH = "/usr/bin:/bin";
    try {
      await runCheck(db, serviceClient(), userId, checkId);
    } finally {
      process.env.PATH = path;
    }
    const result = ok(await currentResult(db, checkId));
    expect([result.displayed_state, result.reason, result.assurance]).toEqual([
      "not_verifiable",
      "proof_unavailable",
      "calculation",
    ]);
    expect((result.proof as { status: string }).status).toBe("proof_unavailable");
    expect(result.value_num).toBe("25");
  });

  it("refuses UPDATE and DELETE of results and values, even for the service role", async () => {
    const { checkId } = await ductCheck(db, projectId, requirementId);
    await runCheck(db, serviceClient(), userId, checkId);
    const service = serviceClient();
    const result = ok(await currentResult(db, checkId));
    expect(
      (
        await service
          .from("check_result")
          .update({ state: "violated" })
          .eq("id", result.id as string)
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
    expect(
      (
        await service
          .from("check_result")
          .delete()
          .eq("id", result.id as string)
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
    const input = ok(
      await db.from("check_input").select("id").eq("check_id", checkId).limit(1).single(),
    );
    expect(
      (await service.from("check_input").update({ value: "1" }).eq("id", input.id)).error?.code,
    ).toBe(PERMISSION_DENIED);
    expect((await service.from("check_input").delete().eq("id", input.id)).error?.code).toBe(
      PERMISSION_DENIED,
    );
  });

  it("checks the source of a value: an exact passage, an input the rule reads", async () => {
    const { checkId } = await ductCheck(db, projectId, requirementId);
    const fragment = ok(
      await db
        .from("fragment")
        .select("id, text")
        .eq("project_id", projectId)
        .ilike("text", "%gaines principales%")
        .single(),
    );
    const notExact = await db.rpc("enter_check_input", {
      p_check_id: checkId,
      p_name: "area",
      p_value: "0,20",
      p_unit: "m2",
      p_source: "passage",
      p_fragment_id: fragment.id,
      p_passage: "une section de 0,20 m2",
    });
    expect(notExact.error?.code).toBe(CHECK_VIOLATION);
    const exact = await db.rpc("enter_check_input", {
      p_check_id: checkId,
      p_name: "area",
      p_value: "0,20",
      p_unit: "m2",
      p_source: "passage",
      p_fragment_id: fragment.id,
      p_passage: "gaines principales",
    });
    expect(exact.error).toBeNull();
    const wrongName = await db.rpc("enter_check_input", {
      p_check_id: checkId,
      p_name: "diameter",
      p_value: "100",
      p_unit: "mm",
      p_source: "manual",
    });
    expect(wrongName.error?.code).toBe(CHECK_VIOLATION);
  });

  it("records not applicable only with a reason, decided by a checker", async () => {
    const { checkId } = await ductCheck(db, projectId, requirementId);
    // Since step 24 setting a check aside is a checker's decision (a contributor holds the role
    // with the producer's): a reader, a member with no role, does not, nor does a stranger.
    const reader = await newUser();
    const internal = ok(
      await db
        .from("party")
        .select("id")
        .eq("project_id", projectId)
        .eq("kind", "internal")
        .single(),
    );
    ok(await db.rpc("add_party_member", { p_party_id: internal.id, p_email: reader.email }));
    for (const who of [reader, await newUser()])
      expect(
        (await who.db.rpc("decide_not_applicable", { p_check_id: checkId, p_reason: "x" })).error
          ?.code,
      ).toBe(PERMISSION_DENIED);
    const checker = await newUser();
    const email = (await checker.db.auth.getUser()).data.user?.email as string;
    ok(await db.rpc("grant_role", { p_project_id: projectId, p_email: email, p_role: "checker" }));
    expect(
      (await checker.db.rpc("decide_not_applicable", { p_check_id: checkId, p_reason: " " })).error
        ?.code,
    ).toBe(CHECK_VIOLATION);
    ok(
      await checker.db.rpc("decide_not_applicable", {
        p_check_id: checkId,
        p_reason: "Duct G3 is removed from the design.",
      }),
    );
    const result = ok(
      await db
        .from("displayed_check_result")
        .select("displayed_state, assurance")
        .eq("check_id", checkId)
        .eq("is_current", true)
        .single(),
    );
    expect(result).toEqual({ displayed_state: "not_applicable", assurance: null });
  });

  it("keeps a result of rule version 1 readable as it was after a run under version 2", async () => {
    const { checkId } = await ductCheck(db, projectId, requirementId);
    const digest = (
      ok(await db.rpc("prepare_check_run", { p_check_id: checkId })) as { digest: string }
    ).digest;
    const v1Output = {
      rule: "duct_air_velocity_max",
      rule_version: 1,
      state: "satisfied",
      reason: null,
      value: { num: "25", den: "9", decimal: "2.778", unit: "m/s" },
      bound: { num: "3", den: "1", decimal: "3.000", unit: "m/s" },
      interval: null,
      pi_bound: null,
      certificate: { comparator: "le", lhs: "25", rhs: "27" },
    };
    ok(
      await serviceClient().rpc("record_check_result", {
        p_actor_id: userId,
        p_check_id: checkId,
        p_snapshot_digest: digest,
        p_state: "satisfied",
        p_reason: null as never,
        p_assurance: "calculation",
        p_rule_version: 1,
        p_value_num: "25",
        p_value_den: "9",
        p_value_decimal: "2.778",
        p_unit: "m/s",
        p_certificate: v1Output.certificate,
        p_engine_output: v1Output,
        p_proof: null as never,
      }),
    );
    await runCheck(db, serviceClient(), userId, checkId);
    const rows = ok(
      await db.from("displayed_check_result").select("*").eq("check_id", checkId).order("seq"),
    );
    expect(rows.map((r) => [r.displayed_state, r.rule_version, r.value_num, r.value_den])).toEqual([
      ["satisfied", 1, "25", "9"],
      ["satisfied", 2, "25", "9"],
    ]);
    const [first, second] = rows;
    if (!first || !second) throw new Error("two results expected");
    expect(first.engine_output).toEqual(v1Output);
    expect(first.certificate).toEqual(second.certificate);
    const shown = resultView(first);
    expect([shown.ruleVersion, shown.state, shown.effectiveBound]).toEqual([1, "satisfied", null]);
    expect(shown.tolerance).toEqual({ value: "0", unit: "m/s" });
  });

  // Step 31 kept the pipe rule a maximum; its version 3 (R29, 0.9) takes a minimum too.
  it("binds a minimum velocity to the duct rule and to the pipe rule (step 31, R29)", async () => {
    const { db: own, userId: ownId } = await newUser();
    const s = await projectWithAirVelocity(own);
    ok(
      await own.rpc("decide_requirement", {
        p_revises_id: s.validatedVersionId,
        p_status: "validated",
        p_text: s.air.text as string,
        p_passage: s.air.passage as string,
        p_quantity_kind: "velocity",
        p_comparator: "ge",
        p_threshold: "1",
        p_unit: "m/s",
      }),
    );
    const deliverableId = ok(
      await own.rpc("create_deliverable", { p_project_id: s.projectId, p_title: "Air note" }),
    );
    const pipe = await own.rpc("create_check", {
      p_deliverable_id: deliverableId,
      p_requirement_id: s.requirementId,
      p_rule: "pipe_water_velocity_max",
      p_object_label: "Pipe P1",
    });
    expect(pipe.error).toBeNull();
    const { checkId } = await ductCheck(own, s.projectId, s.requirementId);
    await runCheck(own, serviceClient(), ownId, checkId);
    const result = ok(await currentResult(own, checkId));
    // 2 000 m3/h in 0,20 m2 against at least 1 m/s.
    expect([result.displayed_state, result.assurance, result.rule_version]).toEqual([
      "satisfied",
      "formal_proof",
      2,
    ]);
  });

  it("isolates checks between users", async () => {
    const { checkId } = await ductCheck(db, projectId, requirementId);
    const other = await newUser();
    expect((await other.db.from("rule_check").select("id").eq("id", checkId)).data).toEqual([]);
    expect((await other.db.rpc("prepare_check_run", { p_check_id: checkId })).error?.code).toBe(
      PERMISSION_DENIED,
    );
    const forged = await runCheck(other.db, serviceClient(), other.userId, checkId);
    expect(forged).toMatchObject({ ok: false, code: PERMISSION_DENIED });
  });
});
