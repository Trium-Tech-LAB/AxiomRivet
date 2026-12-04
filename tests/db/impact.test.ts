import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { runCheck } from "@/lib/checks/run.server";
import { done, ductCheck, enterValidated, ok, projectWithAirVelocity } from "./checks-setup";
import { anonClient, type Db, serviceClient } from "./helpers";

async function account() {
  const email = `test-${randomUUID()}@example.test`;
  const db: Db = anonClient();
  const { data, error } = await db.auth.signUp({ email, password: `pw-${randomUUID()}` });
  if (error || !data.user) throw error ?? new Error("no user");
  return { db, userId: data.user.id, email };
}

const stateOf = async (db: Db, projectId: string, checkId: string, asOf?: string) => {
  const rows = ok(
    await db.rpc("checks_as_of", { p_project_id: projectId, ...(asOf && { p_as_of: asOf }) }),
  );
  return rows.find((r) => r.check_id === checkId);
};

describe("change impact and reading as of a date (the report's example)", () => {
  it("turns the dependent check to to_revalidate; the state as of the approval date is unchanged", async () => {
    const [owner, checker, approver] = await Promise.all([account(), account(), account()]);
    const s = await projectWithAirVelocity(owner.db);
    for (const [who, role] of [
      [checker, "checker"],
      [approver, "approver"],
    ] as const)
      ok(
        await owner.db.rpc("grant_role", {
          p_project_id: s.projectId,
          p_email: who.email,
          p_role: role,
        }),
      );
    const { deliverableId, checkId } = await ductCheck(owner.db, s.projectId, s.requirementId);
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const revisionId = ok(
      await owner.db.rpc("submit_revision", { p_deliverable_id: deliverableId, p_label: "A" }),
    );
    const digest = ok(
      await owner.db.from("revision").select("content_digest").eq("id", revisionId).single(),
    ).content_digest;
    const decide = (db: Db, fn: "check_revision" | "approve_revision", action: string) =>
      db.rpc(fn, {
        p_revision_id: revisionId,
        p_action: action,
        p_reason: "Reviewed",
        p_content_digest: digest,
      });
    done(await decide(checker.db, "check_revision", "validate"));
    done(await decide(approver.db, "approve_revision", "approve"));
    const approval = ok(
      await owner.db
        .from("revision_transition")
        .select("created_at")
        .eq("revision_id", revisionId)
        .eq("action", "approve")
        .single(),
    ).created_at;
    const before = await stateOf(owner.db, s.projectId, checkId);
    expect([before?.state, before?.assurance]).toEqual(["satisfied", "formal_proof"]);

    // A validated change of the requirement: the maximum velocity becomes 2.5 m/s.
    const current = ok(
      await owner.db
        .from("current_requirement")
        .select("*")
        .eq("requirement_id", s.requirementId)
        .single(),
    );
    ok(
      await owner.db.rpc("decide_requirement", {
        p_revises_id: current.id as string,
        p_status: "validated",
        p_text: current.text as string,
        p_passage: current.passage as string,
        p_quantity_kind: "velocity",
        p_comparator: "le",
        p_threshold: "2,5",
        p_unit: "m/s",
      }),
    );
    const flagged = await stateOf(owner.db, s.projectId, checkId);
    console.info(`after the change: ${flagged?.state} (${flagged?.revalidation_reason})`);
    expect(flagged?.state).toBe("to_revalidate");
    expect(flagged?.revalidation_reason).toBe("requirement version 2 validated");
    // The earlier result stays readable as it was.
    const results = ok(
      await owner.db
        .from("check_result")
        .select("state, assurance")
        .eq("check_id", checkId)
        .order("seq"),
    );
    expect(results).toEqual([{ state: "satisfied", assurance: "formal_proof" }]);

    // The impact list names the check, the cited document and the decision.
    const impact = ok(await owner.db.rpc("change_impact", { p_requirement_id: s.requirementId }));
    expect(impact.map((i) => i.kind).sort()).toEqual(["check", "decision", "document"]);

    // The new run gives its own result: 25/9 against 2.5 m/s is violated.
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const after = await stateOf(owner.db, s.projectId, checkId);
    expect([after?.state, after?.assurance]).toEqual(["violated", "formal_proof"]);

    // As of the approval date: the check is satisfied, not to revalidate, and the revision approved.
    const asOf = await stateOf(owner.db, s.projectId, checkId, approval);
    console.info(`as of the approval date ${approval}: ${asOf?.state}`);
    expect([asOf?.state, asOf?.assurance, asOf?.revalidation_reason]).toEqual([
      "satisfied",
      "formal_proof",
      null,
    ]);
    const decisions = ok(
      await owner.db.rpc("decisions_as_of", { p_project_id: s.projectId, p_as_of: approval }),
    );
    expect(decisions.map((d) => [d.label, d.stage])).toEqual([["A", "approved"]]);
    const requirements = ok(
      await owner.db.rpc("requirements_as_of", { p_project_id: s.projectId, p_as_of: approval }),
    );
    expect(requirements.find((r) => r.requirement_id === s.requirementId)?.threshold).toBe("3");
  });

  it("turns the check to_revalidate on a change of tolerance alone; the new run uses it (step 31)", async () => {
    const owner = await account();
    const s = await projectWithAirVelocity(owner.db);
    const { checkId } = await ductCheck(owner.db, s.projectId, s.requirementId);
    // 2 160,2 m3/h in 0,20 m2 is 3,0003 m/s: above 3 m/s with no tolerance.
    await enterValidated(owner.db, checkId, "flow", "2 160,2", "m3/h");
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const before = await stateOf(owner.db, s.projectId, checkId);
    expect([before?.state, before?.assurance]).toEqual(["violated", "formal_proof"]);

    ok(
      await owner.db.rpc("decide_requirement", {
        p_revises_id: s.validatedVersionId,
        p_status: "validated",
        p_text: s.air.text as string,
        p_passage: s.air.passage as string,
        p_quantity_kind: "velocity",
        p_comparator: "le",
        p_threshold: "3",
        p_unit: "m/s",
        p_tolerance: "0,01",
      }),
    );
    const flagged = await stateOf(owner.db, s.projectId, checkId);
    expect([flagged?.state, flagged?.revalidation_reason]).toEqual([
      "to_revalidate",
      "requirement version 2 validated",
    ]);

    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const results = ok(
      await owner.db
        .from("check_result")
        .select("state, rule_version, snapshot, engine_output")
        .eq("check_id", checkId)
        .order("seq"),
    );
    // The earlier result stays as it was; the new one carries the tolerance and the bound it gives.
    expect(results.map((r) => [r.state, r.rule_version])).toEqual([
      ["violated", 2],
      ["satisfied", 2],
    ]);
    expect(results[1]?.snapshot).toMatchObject({ requirement: { tolerance: "0,01" } });
    expect(results[1]?.engine_output).toMatchObject({
      tolerance: { num: "1", den: "100" },
      effective_bound: { num: "301", den: "100" },
    });
  });

  it("flags a check when a validated input value is replaced", async () => {
    const owner = await account();
    const s = await projectWithAirVelocity(owner.db);
    const { checkId } = await ductCheck(owner.db, s.projectId, s.requirementId);
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    await enterValidated(owner.db, checkId, "flow", "2100", "m3/h");
    const flagged = await stateOf(owner.db, s.projectId, checkId);
    expect([flagged?.state, flagged?.revalidation_reason]).toEqual([
      "to_revalidate",
      "value of flow replaced: 2100 m3/h",
    ]);
  });

  it("refuses UPDATE and DELETE of revalidation rows, even for the service role", async () => {
    const owner = await account();
    const s = await projectWithAirVelocity(owner.db);
    const { checkId } = await ductCheck(owner.db, s.projectId, s.requirementId);
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    await enterValidated(owner.db, checkId, "flow", "2100", "m3/h");
    for (const db of [owner.db, serviceClient()]) {
      expect(
        (await db.from("check_revalidation").update({ reason: "x" }).eq("check_id", checkId)).error
          ?.code,
      ).toBe("42501");
      expect(
        (await db.from("check_revalidation").delete().eq("check_id", checkId)).error?.code,
      ).toBe("42501");
    }
  });
});
