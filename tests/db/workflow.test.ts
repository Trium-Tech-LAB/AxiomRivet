import { beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "@/lib/checks/run.server";
import { done, ductCheck, enterValidated, ok, projectWithAirVelocity } from "./checks-setup";
import { type Db, newUser, serviceClient } from "./helpers";

const PERMISSION_DENIED = "42501";
const SEPARATION = "AR002";
const STALE = "AR003";
const BLOCKING = "AR004";
const WRONG_STAGE = "AR005";

type Account = { db: Db; userId: string; email: string };

const account = newUser;

/**
 * A project of `owner` (every role: administrator, change manager, producer, checker, approver)
 * with roles granted to others, and readers: members of the contractor's party with no role.
 */
async function team(grants: [Account, string][], readers: Account[] = []) {
  const owner = await account();
  const setup = await projectWithAirVelocity(owner.db);
  for (const [who, role] of grants)
    ok(
      await owner.db.rpc("grant_role", {
        p_project_id: setup.projectId,
        p_email: who.email,
        p_role: role as never,
      }),
    );
  if (readers.length > 0) {
    const internal = ok(
      await owner.db
        .from("party")
        .select("id")
        .eq("project_id", setup.projectId)
        .eq("kind", "internal")
        .single(),
    );
    for (const who of readers)
      ok(await owner.db.rpc("add_party_member", { p_party_id: internal.id, p_email: who.email }));
  }
  return { owner, ...setup };
}

async function submitted(owner: Account, projectId: string, requirementId: string, area = "0,20") {
  const { deliverableId, checkId } = await ductCheck(owner.db, projectId, requirementId, area);
  ok(
    await runCheck(owner.db, serviceClient(), owner.userId, checkId).then((r) => ({
      data: r,
      error: r.ok ? null : { message: JSON.stringify(r), code: (r as { code: string }).code },
    })),
  );
  const revisionId = ok(
    await owner.db.rpc("submit_revision", { p_deliverable_id: deliverableId, p_label: "A" }),
  );
  const revision = ok(
    await owner.db.from("revision").select("content_digest").eq("id", revisionId).single(),
  );
  return { deliverableId, checkId, revisionId, digest: revision.content_digest };
}

const decide = (
  db: Db,
  fn: "check_revision" | "approve_revision",
  revisionId: string,
  action: string,
  digest: string,
  reason = "Reviewed",
) =>
  db.rpc(fn, {
    p_revision_id: revisionId,
    p_action: action,
    p_reason: reason,
    p_content_digest: digest,
  });

describe("roles, bundles and the two-person rule of the workflow", () => {
  /** A contributor: producer and checker. */
  let checker: Account;
  /** An approver, and nothing else. */
  let approver: Account;
  /** A reader: a member of the contractor's party with no role. */
  let manager: Account;
  let outsider: Account;
  let t: Awaited<ReturnType<typeof team>>;

  beforeAll(async () => {
    [checker, approver, manager, outsider] = await Promise.all([
      account(),
      account(),
      account(),
      account(),
    ]);
    t = await team(
      [
        [checker, "checker"],
        [approver, "approver"],
      ],
      [manager],
    );
  });

  it("writes the bundles: a contributor is producer and checker, the owner holds every role", async () => {
    const rolesOf = async (userId: string) =>
      ok(
        await serviceClient()
          .from("project_member")
          .select("role")
          .eq("project_id", t.projectId)
          .eq("user_id", userId),
      )
        .map((r) => r.role)
        .sort();
    expect(await rolesOf(checker.userId)).toEqual(["checker", "producer"]);
    expect(await rolesOf(approver.userId)).toEqual(["approver"]);
    expect(await rolesOf(manager.userId)).toEqual([]);
    expect(await rolesOf(t.owner.userId)).toEqual([
      "administrator",
      "approver",
      "change_manager",
      "checker",
      "producer",
    ]);
  });

  it("runs the workflow with three distinct accounts: producer, checker, approver", async () => {
    const { revisionId, digest } = await submitted(t.owner, t.projectId, t.requirementId);
    done(await decide(checker.db, "check_revision", revisionId, "validate", digest));
    done(await decide(approver.db, "approve_revision", revisionId, "approve", digest));
    const transitions = ok(
      await t.owner.db
        .from("revision_transition")
        .select("action, stage, author_id, content_digest")
        .eq("revision_id", revisionId)
        .order("seq"),
    );
    expect(transitions.map((x) => [x.action, x.stage])).toEqual([
      ["submit", "checking"],
      ["validate", "approval"],
      ["approve", "approved"],
    ]);
    const authors = transitions.map((x) => x.author_id);
    expect(authors).toEqual([t.owner.userId, checker.userId, approver.userId]);
    expect(new Set(authors).size).toBe(3);
    expect(new Set(transitions.map((x) => x.content_digest))).toEqual(new Set([digest]));
  });

  describe("each refusal of the permission matrix, with its error code", () => {
    it.each([
      [
        "a reader decides a requirement",
        () =>
          manager.db.rpc("decide_requirement", {
            p_revises_id: t.validatedVersionId as string,
            p_status: "rejected",
            p_text: "x",
            p_passage: t.air.passage as string,
          }),
      ],
      [
        "the contributor decides a requirement",
        () =>
          checker.db.rpc("decide_requirement", {
            p_revises_id: t.validatedVersionId as string,
            p_status: "rejected",
            p_text: "x",
            p_passage: t.air.passage as string,
          }),
      ],
      [
        "a reader creates a deliverable",
        () => manager.db.rpc("create_deliverable", { p_project_id: t.projectId, p_title: "x" }),
      ],
      [
        "the approver creates a deliverable",
        () => approver.db.rpc("create_deliverable", { p_project_id: t.projectId, p_title: "x" }),
      ],
      [
        "an outsider creates a deliverable",
        () => outsider.db.rpc("create_deliverable", { p_project_id: t.projectId, p_title: "x" }),
      ],
      [
        "a reader grants a role",
        () =>
          manager.db.rpc("grant_role", {
            p_project_id: t.projectId,
            p_email: outsider.email,
            p_role: "approver",
          }),
      ],
      [
        "the administrator grants a role to themself",
        () =>
          t.owner.db.rpc("grant_role", {
            p_project_id: t.projectId,
            p_email: t.owner.email,
            p_role: "approver",
          }),
      ],
    ])("refuses: %s (42501)", async (_name, call) => {
      expect((await call()).error?.code).toBe(PERMISSION_DENIED);
    });

    it("refuses submit, check and approve to every account that lacks the role (42501)", async () => {
      const { deliverableId, revisionId, digest } = await submitted(
        t.owner,
        t.projectId,
        t.requirementId,
      );
      // Submitting is the producer's: an approver, a reader and a stranger do not.
      for (const who of [approver, manager, outsider])
        expect(
          (await who.db.rpc("submit_revision", { p_deliverable_id: deliverableId, p_label: "Z" }))
            .error?.code,
        ).toBe(PERMISSION_DENIED);
      // Checking is the checker's: an approver, a reader and a stranger do not hold it.
      for (const who of [approver, manager, outsider])
        expect(
          (await decide(who.db, "check_revision", revisionId, "validate", digest)).error?.code,
        ).toBe(PERMISSION_DENIED);
      // The owner holds every role, and is the author of this revision: the role is no bar, the
      // two-person rule is.
      expect(
        (await decide(t.owner.db, "check_revision", revisionId, "validate", digest)).error?.code,
      ).toBe(SEPARATION);
      done(await decide(checker.db, "check_revision", revisionId, "validate", digest));
      // Approving is the approver's: a contributor, a reader and a stranger do not hold it.
      for (const who of [checker, manager, outsider])
        expect(
          (await decide(who.db, "approve_revision", revisionId, "approve", digest)).error?.code,
        ).toBe(PERMISSION_DENIED);
    });

    it("lets an administrator be a checker and an approver, and a checker be an administrator", async () => {
      const admin = await account();
      ok(
        await t.owner.db.rpc("grant_role", {
          p_project_id: t.projectId,
          p_email: admin.email,
          p_role: "administrator",
        }),
      );
      for (const [email, role] of [
        [admin.email, "approver"],
        [checker.email, "administrator"],
      ] as const)
        done(
          await t.owner.db.rpc("grant_role", {
            p_project_id: t.projectId,
            p_email: email,
            p_role: role,
          }),
        );
      const rolesOf = async (userId: string) =>
        ok(
          await serviceClient()
            .from("project_member")
            .select("role")
            .eq("project_id", t.projectId)
            .eq("user_id", userId),
        )
          .map((r) => r.role)
          .sort();
      expect(await rolesOf(admin.userId)).toEqual(["administrator", "approver", "change_manager"]);
      expect(await rolesOf(checker.userId)).toEqual([
        "administrator",
        "change_manager",
        "checker",
        "producer",
      ]);
      // Taken back, the lead bundle leaves the contributor as it was.
      done(
        await t.owner.db.rpc("revoke_role", {
          p_project_id: t.projectId,
          p_user_id: checker.userId,
          p_role: "change_manager",
        }),
      );
      expect(await rolesOf(checker.userId)).toEqual(["checker", "producer"]);
    });

    it("gives an outsider nothing to read", async () => {
      expect((await outsider.db.from("project").select("id").eq("id", t.projectId)).data).toEqual(
        [],
      );
      for (const table of [
        "requirement_version",
        "rule_check",
        "check_result",
        "revision",
        "revision_transition",
        "project_member",
      ] as const)
        expect(
          (
            await outsider.db
              .from(table as "revision")
              .select("project_id")
              .eq("project_id", t.projectId)
          ).data,
          table,
        ).toEqual([]);
    });

    it("lets a reader read but not decide", async () => {
      expect(
        (await manager.db.from("revision").select("id").eq("project_id", t.projectId)).data?.length,
      ).toBeGreaterThan(0);
    });
  });

  it("refuses one person holding two stages of one revision (AR002)", async () => {
    const both = await account();
    const other = await account();
    const s = await team([
      [both, "producer"],
      [both, "checker"],
      [other, "checker"],
      [other, "approver"],
    ]);
    const { deliverableId, checkId } = await ductCheck(both.db, s.projectId, s.requirementId);
    await runCheck(both.db, serviceClient(), both.userId, checkId);
    const revisionId = ok(
      await both.db.rpc("submit_revision", { p_deliverable_id: deliverableId, p_label: "A" }),
    );
    const digest = ok(
      await both.db.from("revision").select("content_digest").eq("id", revisionId).single(),
    ).content_digest;
    expect(
      (await decide(both.db, "check_revision", revisionId, "validate", digest)).error?.code,
    ).toBe(SEPARATION);
    done(await decide(other.db, "check_revision", revisionId, "validate", digest));
    expect(
      (await decide(other.db, "approve_revision", revisionId, "approve", digest)).error?.code,
    ).toBe(SEPARATION);
  });

  it("refuses to approve a stale snapshot (AR003) and a wrong stage (AR005)", async () => {
    const { checkId, revisionId, digest } = await submitted(t.owner, t.projectId, t.requirementId);
    expect(
      (await decide(approver.db, "approve_revision", revisionId, "approve", digest)).error?.code,
    ).toBe(WRONG_STAGE);
    done(await decide(checker.db, "check_revision", revisionId, "validate", digest));
    // The content changes after the check: a new value of the section, run again.
    await enterValidated(t.owner.db, checkId, "area", "0,25", "m2");
    await runCheck(t.owner.db, serviceClient(), t.owner.userId, checkId);
    expect(
      (await decide(approver.db, "approve_revision", revisionId, "approve", digest)).error?.code,
    ).toBe(STALE);
    expect(
      (await decide(approver.db, "approve_revision", revisionId, "approve", "0".repeat(64))).error
        ?.code,
    ).toBe(STALE);
  });

  it("blocks standard approval on a violated result; a signed derogation leaves the result as it is", async () => {
    const { checkId, revisionId, digest } = await submitted(
      t.owner,
      t.projectId,
      t.requirementId,
      "0,18",
    );
    done(await decide(checker.db, "check_revision", revisionId, "validate", digest));
    expect(
      (await decide(approver.db, "approve_revision", revisionId, "approve", digest)).error?.code,
    ).toBe(BLOCKING);
    const before = ok(
      await t.owner.db
        .from("displayed_check_result")
        .select("id, displayed_state")
        .eq("check_id", checkId)
        .eq("is_current", true)
        .single(),
    );
    ok(
      await approver.db.rpc("grant_derogation", {
        p_revision_id: revisionId,
        p_check_id: checkId,
        p_reason: "Accepted by the client for this duct only.",
      }),
    );
    const derogation = ok(
      await approver.db
        .from("derogation")
        .select("signature, author_id, result_id")
        .eq("revision_id", revisionId)
        .single(),
    );
    expect(derogation.signature).toMatch(/^[0-9a-f]{64}$/);
    expect(derogation.result_id).toBe(before.id);
    done(await decide(approver.db, "approve_revision", revisionId, "approve", digest));
    const after = ok(
      await t.owner.db
        .from("displayed_check_result")
        .select("id, displayed_state")
        .eq("check_id", checkId)
        .eq("is_current", true)
        .single(),
    );
    expect(after).toEqual(before);
    expect(after.displayed_state).toBe("violated");
  });

  it("closes direct writes of the service role on decisions", async () => {
    const { revisionId, digest } = await submitted(t.owner, t.projectId, t.requirementId);
    const service = serviceClient();
    expect(
      (await decide(service, "check_revision", revisionId, "validate", digest)).error?.code,
    ).toBe(PERMISSION_DENIED);
    const forged = await service.from("revision_transition").insert({
      project_id: t.projectId,
      revision_id: revisionId,
      action: "approve",
      stage: "approved",
      author_id: approver.userId,
      content_digest: digest,
    });
    expect(forged.error?.code).toBe(PERMISSION_DENIED);
    const member = await service
      .from("project_member")
      .insert({ project_id: t.projectId, user_id: t.owner.userId, role: "approver" });
    expect(member.error?.code).toBe(PERMISSION_DENIED);
  });

  it("refuses a checker who validated a value of the revision (AR002)", async () => {
    const valuer = await account();
    const author = await account();
    const s = await team([
      [valuer, "checker"],
      [author, "approver"],
    ]);
    const { deliverableId, checkId } = await ductCheck(s.owner.db, s.projectId, s.requirementId);
    // The checker validates a new value of the section: they now took part in producing it.
    const entered = ok(
      await s.owner.db.rpc("enter_check_input", {
        p_check_id: checkId,
        p_name: "area",
        p_value: "0,22",
        p_unit: "m2",
        p_source: "manual",
      }),
    );
    ok(await valuer.db.rpc("decide_check_input", { p_revises_id: entered, p_status: "validated" }));
    await runCheck(s.owner.db, serviceClient(), s.owner.userId, checkId);
    const revisionId = ok(
      await s.owner.db.rpc("submit_revision", { p_deliverable_id: deliverableId, p_label: "A" }),
    );
    const digest = ok(
      await s.owner.db.from("revision").select("content_digest").eq("id", revisionId).single(),
    ).content_digest;
    expect(
      (await decide(valuer.db, "check_revision", revisionId, "validate", digest)).error?.code,
    ).toBe(SEPARATION);
  });

  it("keeps a violated result blocking under a not_applicable decision (AR004)", async () => {
    const { checkId, deliverableId } = await ductCheck(
      t.owner.db,
      t.projectId,
      t.requirementId,
      "0,18",
    );
    await runCheck(t.owner.db, serviceClient(), t.owner.userId, checkId);
    const setter = await account();
    ok(
      await t.owner.db.rpc("grant_role", {
        p_project_id: t.projectId,
        p_email: setter.email,
        p_role: "checker",
      }),
    );
    ok(
      await setter.db.rpc("decide_not_applicable", {
        p_check_id: checkId,
        p_reason: "Out of scope",
      }),
    );
    const revisionId = ok(
      await t.owner.db.rpc("submit_revision", { p_deliverable_id: deliverableId, p_label: "A" }),
    );
    const digest = ok(
      await t.owner.db.from("revision").select("content_digest").eq("id", revisionId).single(),
    ).content_digest;
    // The person who set the check aside does not check the revision either.
    expect(
      (await decide(setter.db, "check_revision", revisionId, "validate", digest)).error?.code,
    ).toBe(SEPARATION);
    done(await decide(checker.db, "check_revision", revisionId, "validate", digest));
    expect(
      (await decide(approver.db, "approve_revision", revisionId, "approve", digest)).error?.code,
    ).toBe(BLOCKING);
  });

  it("refuses removing the creator's administrator role, and a derogation before approval", async () => {
    const admin = await account();
    ok(
      await t.owner.db.rpc("grant_role", {
        p_project_id: t.projectId,
        p_email: admin.email,
        p_role: "administrator",
      }),
    );
    const removed = await admin.db.rpc("revoke_role", {
      p_project_id: t.projectId,
      p_user_id: t.owner.userId,
      p_role: "administrator",
    });
    expect(removed.error?.code).toBe(PERMISSION_DENIED);
    const { checkId, revisionId } = await submitted(t.owner, t.projectId, t.requirementId, "0,18");
    const early = await approver.db.rpc("grant_derogation", {
      p_revision_id: revisionId,
      p_check_id: checkId,
      p_reason: "Early",
    });
    expect(early.error?.code).toBe(WRONG_STAGE);
  });

  it("counts as an author whoever entered a value, through every decision on it (re-review 24.1)", async () => {
    const entrant = await account();
    const other = await account();
    const s = await team([
      [entrant, "producer"],
      [entrant, "checker"],
      [other, "checker"],
    ]);
    const { deliverableId, checkId } = await ductCheck(s.owner.db, s.projectId, s.requirementId);
    const entered = ok(
      await entrant.db.rpc("enter_check_input", {
        p_check_id: checkId,
        p_name: "area",
        p_value: "0,22",
        p_unit: "m2",
        p_source: "manual",
      }),
    );
    const rejected = ok(
      await other.db.rpc("decide_check_input", { p_revises_id: entered, p_status: "rejected" }),
    );
    ok(await other.db.rpc("decide_check_input", { p_revises_id: rejected, p_status: "validated" }));
    await runCheck(s.owner.db, serviceClient(), s.owner.userId, checkId);
    const revisionId = ok(
      await s.owner.db.rpc("submit_revision", { p_deliverable_id: deliverableId, p_label: "A" }),
    );
    const digest = ok(
      await s.owner.db.from("revision").select("content_digest").eq("id", revisionId).single(),
    ).content_digest;
    expect(
      (await decide(entrant.db, "check_revision", revisionId, "validate", digest)).error?.code,
    ).toBe(SEPARATION);
  });

  it("lets an approver who validated the requirement approve (re-review N2)", async () => {
    const validator = await account();
    const s = await team([
      [checker, "checker"],
      [validator, "approver"],
    ]);
    const current = ok(
      await s.owner.db
        .from("current_requirement")
        .select("*")
        .eq("requirement_id", s.requirementId)
        .single(),
    );
    ok(
      await validator.db.rpc("decide_requirement", {
        p_revises_id: current.id as string,
        p_status: "validated",
        p_text: `${current.text} (reread)`,
        p_passage: current.passage as string,
        p_quantity_kind: "velocity",
        p_comparator: "le",
        p_threshold: "3",
        p_unit: "m/s",
      }),
    );
    const { revisionId, digest } = await submitted(s.owner, s.projectId, s.requirementId);
    done(await decide(checker.db, "check_revision", revisionId, "validate", digest));
    done(await decide(validator.db, "approve_revision", revisionId, "approve", digest));
  });

  it("refuses UPDATE and DELETE of transitions and revisions, for users and the service role", async () => {
    const { revisionId } = await submitted(t.owner, t.projectId, t.requirementId);
    for (const db of [t.owner.db, serviceClient()]) {
      expect(
        (await db.from("revision_transition").update({ reason: "x" }).eq("revision_id", revisionId))
          .error?.code,
      ).toBe(PERMISSION_DENIED);
      expect(
        (await db.from("revision_transition").delete().eq("revision_id", revisionId)).error?.code,
      ).toBe(PERMISSION_DENIED);
      expect(
        (await db.from("revision").update({ label: "B" }).eq("id", revisionId)).error?.code,
      ).toBe(PERMISSION_DENIED);
    }
  });
});
