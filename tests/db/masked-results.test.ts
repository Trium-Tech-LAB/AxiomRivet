// Audit of 1.7, third lot, parts 3 and 4. A fire safety result the tool does not show is not read
// around the screen either: the stored state, its values and the frozen content of a revision are
// served only as displayed, within the caller's scope. And at approval, one signed acknowledgement
// per revision covers the fire safety checks on which the tool states nothing; a possible gap
// still takes its derogation. Fabricated values only.
import { beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "@/lib/checks/run.server";
import { type AccessProject, type Account, accessProject } from "./access-setup";
import { done, enterValidated, ok } from "./checks-setup";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";
import { must } from "./register-setup";

const FORBIDDEN = "42501";
const SEPARATION = "AR002";
const BLOCKING = "AR004";
const WRONG_STAGE = "AR005";
const LIST_CHANGED = "AR113";

let t: AccessProject;
let approver: Account;
let fragment: { id: string; text: string };
let serial = 0;

/** A validated requirement of at least 9 000 m3/h with this text, in a work package. */
async function requirement(text: string, workPackageId: string) {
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
      p_quantity_kind: "volume_flow",
      p_comparator: "ge",
      p_threshold: "9000",
      p_unit: "m3/h",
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

/**
 * A deliverable of a work package with one threshold check per flow given, each run, on a
 * requirement with this text. 12 000 m3/h finds no gap, 5 000 m3/h finds one.
 */
async function note(text: string, workPackageId: string, flows: string[]) {
  serial += 1;
  const requirementId = await requirement(`${text} ${serial}`, workPackageId);
  const deliverableId = ok(
    await t.owner.db.rpc("create_deliverable", {
      p_project_id: t.projectId,
      p_title: `Fabricated note ${serial}`,
      p_work_package_id: workPackageId,
    }),
  );
  const checks: { checkId: string; resultId: string }[] = [];
  for (const [i, flow] of flows.entries()) {
    const checkId = ok(
      await t.owner.db.rpc("create_check", {
        p_deliverable_id: deliverableId,
        p_requirement_id: requirementId,
        p_rule: "threshold",
        p_object_label: `Fan ${i + 1}`,
      }),
    );
    await enterValidated(t.owner.db, checkId, "value", flow, "m3/h");
    const outcome = await runCheck(t.owner.db, serviceClient(), t.owner.userId, checkId);
    if (!outcome.ok) throw new Error(outcome.message);
    const result = ok(
      await t.owner.db
        .from("displayed_check_result")
        .select("id")
        .eq("check_id", checkId)
        .eq("is_current", true)
        .single(),
    );
    checks.push({ checkId, resultId: result.id as string });
  }
  return { requirementId, deliverableId, checks };
}

const SMOKE = "Débit d'extraction de désenfumage du local";
const PLAIN = "Débit du ventilateur de la centrale";

async function submit(deliverableId: string) {
  const revisionId = ok(
    await t.owner.db.rpc("submit_revision", { p_deliverable_id: deliverableId, p_label: "A" }),
  );
  const { content_digest: digest } = ok(
    await t.owner.db.from("revision").select("content_digest").eq("id", revisionId).single(),
  );
  return { revisionId, digest };
}

const decide = (
  db: Db,
  fn: "check_revision" | "approve_revision",
  revisionId: string,
  action: string,
  digest: string,
) =>
  db.rpc(fn, {
    p_revision_id: revisionId,
    p_action: action,
    p_reason: "Reviewed",
    p_content_digest: digest,
  });

/** A revision of such a note, checked and awaiting approval. */
async function awaitingApproval(text: string, workPackageId: string, flows: string[]) {
  const made = await note(text, workPackageId, flows);
  const revision = await submit(made.deliverableId);
  done(
    await decide(t.checker.db, "check_revision", revision.revisionId, "validate", revision.digest),
  );
  return { ...made, ...revision };
}

const frozen = async (db: Db, revisionId: string) =>
  ok(await db.rpc("revision_checks", { p_project_id: t.projectId })).filter(
    (c) => c.revision_id === revisionId,
  );

const acknowledge = (db: Db, revisionId: string, resultIds: string[]) =>
  db.rpc("acknowledge_fire_safety", { p_revision_id: revisionId, p_result_ids: resultIds });

const blocking = async (revisionId: string) =>
  ok(await approver.db.rpc("blocking_results", { p_revision_id: revisionId }));

beforeAll(async () => {
  t = await accessProject();
  approver = await newUser();
  await must(
    t.owner.db.rpc("add_party_member", { p_party_id: t.parties.internal, p_email: approver.email }),
  );
  await must(
    t.owner.db.rpc("grant_role", {
      p_project_id: t.projectId,
      p_email: approver.email,
      p_role: "approver",
    }),
  );
  // The checker also holds the approver's role: the separation is on the revision, not the role.
  await must(
    t.owner.db.rpc("grant_role", {
      p_project_id: t.projectId,
      p_email: t.checker.email,
      p_role: "approver",
    }),
  );
  fragment = await must(
    t.owner.db.from("fragment").select("id, text").eq("document_id", t.docs.cctpA).single(),
  );
}, 180_000);

describe("a result is read as displayed, and not around the screen", () => {
  let fire: Awaited<ReturnType<typeof note>>;
  let plain: Awaited<ReturnType<typeof note>>;
  let fireRevision: string;
  let plainRevision: string;

  beforeAll(async () => {
    fire = await note(SMOKE, t.wp.A, ["12000"]);
    plain = await note(PLAIN, t.wp.B, ["12000"]);
    fireRevision = (await submit(fire.deliverableId)).revisionId;
    plainRevision = (await submit(plain.deliverableId)).revisionId;
  }, 180_000);

  it("serves no stored state, value, proof or frozen content to an account, the owner included", async () => {
    for (const column of ["state", "assurance", "value_num", "snapshot", "certificate", "proof"])
      expect(
        (await t.owner.db.from("check_result").select(column).limit(1)).error?.code,
        column,
      ).toBe(FORBIDDEN);
    expect((await t.owner.db.from("check_result").select("*").limit(1)).error?.code).toBe(
      FORBIDDEN,
    );
    expect((await t.owner.db.from("revision").select("content").limit(1)).error?.code).toBe(
      FORBIDDEN,
    );
    // What says nothing of the result stays readable.
    const row = ok(
      await t.owner.db
        .from("check_result")
        .select("id, rule, rule_version, created_at")
        .eq("id", fire.checks[0]?.resultId as string)
        .single(),
    );
    expect(row.rule).toBe("fire_safety_threshold");
  });

  it("gives no assurance level, value or proof beside a result that is not shown", async () => {
    const masked = ok(
      await t.owner.db
        .from("displayed_check_result")
        .select("displayed_state, assurance, value_num, snapshot, certificate, proof, reason")
        .eq("id", fire.checks[0]?.resultId as string)
        .single(),
    );
    expect(masked).toEqual({
      displayed_state: "not_shown_fire_safety",
      assurance: null,
      value_num: null,
      snapshot: null,
      certificate: null,
      proof: null,
      reason: null,
    });
    const listed = ok(await t.owner.db.rpc("checks_as_of", { p_project_id: t.projectId }));
    expect(listed.find((c) => c.check_id === fire.checks[0]?.checkId)).toMatchObject({
      state: "not_shown_fire_safety",
      assurance: null,
      value_num: null,
    });
    const [inRevision] = await frozen(t.owner.db, fireRevision);
    expect(inRevision).toMatchObject({ state: "not_shown_fire_safety", assurance: null });
    // A result of an ordinary requirement is read whole.
    const [ordinary] = await frozen(t.owner.db, plainRevision);
    expect(ordinary).toMatchObject({ state: "satisfied", assurance: "formal_proof" });
  });

  it("keeps a limited account within its work packages, and an external party and a stranger out", async () => {
    const shown = async (db: Db, resultId: string) =>
      ok(await db.rpc("shown_result", { p_result_id: resultId })).length;
    const inA = fire.checks[0]?.resultId as string;
    const inB = plain.checks[0]?.resultId as string;
    expect([await shown(t.owner.db, inA), await shown(t.owner.db, inB)]).toEqual([1, 1]);
    // The limited account reads work package A only.
    expect([await shown(t.limited.db, inA), await shown(t.limited.db, inB)]).toEqual([1, 0]);
    expect((await frozen(t.limited.db, fireRevision)).length).toBe(1);
    expect((await frozen(t.limited.db, plainRevision)).length).toBe(0);
    expect(
      (await t.limited.db.rpc("blocking_results", { p_revision_id: plainRevision })).data,
    ).toEqual([]);
    const stranger = await newUser();
    for (const db of [t.do1.db, t.do2.db, stranger.db]) {
      expect([await shown(db, inA), await shown(db, inB)]).toEqual([0, 0]);
      expect(ok(await db.rpc("revision_checks", { p_project_id: t.projectId })).length).toBe(0);
    }
  });
});

describe("the digest of a revision says nothing of its results", () => {
  it("is the same whatever the state and the assurance level, and still follows the content", async () => {
    const made = await note(SMOKE, t.wp.A, ["12000"]);
    const { revisionId, digest } = await submit(made.deliverableId);
    // Every other field of the content is read by a member: a digest that covered the state and
    // the assurance level let a member try each candidate (adversarial review).
    const [covers, legacy] = ownerSql(
      `select content_digest = public.content_digest(content),
         content_digest = public.snapshot_digest(content)
       from public.revision where id = '${revisionId}'`,
    ).split("|");
    expect([covers, legacy]).toEqual(["t", "f"]);
    expect(
      ownerSql(
        `select public.content_digest(content) = public.content_digest((
           select jsonb_agg(e || '{"state":"violated","assurance":"calculation",
             "computed_state":"violated","computed_assurance":"calculation"}'::jsonb)
           from jsonb_array_elements(content) e))
         from public.revision where id = '${revisionId}'`,
      ),
    ).toBe("t");
    expect(
      ok(await t.owner.db.rpc("deliverable_digest", { p_deliverable_id: made.deliverableId })),
    ).toBe(digest);
    const stale = async (db: Db = t.owner.db) =>
      ok(await db.rpc("stale_revisions", { p_project_id: t.projectId }));
    expect(await stale()).not.toContain(revisionId);
    // A revision submitted before the digest left the states out is still read as fresh.
    expect(
      ownerSql(
        `select public.revision_fresh(jsonb_populate_record(r, jsonb_build_object(
           'content_digest', public.snapshot_digest(r.content))))
         from public.revision r where r.id = '${revisionId}'`,
      ),
    ).toBe("t");
    // A new result changes the content: the revision is stale, for the accounts that read it.
    const outcome = await runCheck(
      t.owner.db,
      serviceClient(),
      t.owner.userId,
      made.checks[0]?.checkId as string,
    );
    expect(outcome.ok).toBe(true);
    expect(await stale()).toContain(revisionId);
    expect(await stale(t.limited.db)).toContain(revisionId);
    expect(await stale(t.do2.db)).toEqual([]);
    expect(
      (await decide(t.checker.db, "check_revision", revisionId, "validate", digest)).error?.code,
    ).toBe("AR003");
  }, 180_000);
});

describe("one signed acknowledgement per revision for the fire safety checks nothing is stated on", () => {
  it("covers the checks that found no gap, once, and leaves a possible gap to its derogation", async () => {
    const r = await awaitingApproval(SMOKE, t.wp.A, ["12000", "5000", "12000"]);
    const [first, gap, third] = r.checks.map((c) => c.resultId) as [string, string, string];
    expect(
      (await decide(approver.db, "approve_revision", r.revisionId, "approve", r.digest)).error
        ?.code,
    ).toBe(BLOCKING);
    expect(
      (await frozen(approver.db, r.revisionId)).map((c) => [c.state, c.unstated, c.acknowledged]),
    ).toEqual([
      ["not_shown_fire_safety", true, false],
      ["possible_gap", false, false],
      ["not_shown_fire_safety", true, false],
    ]);

    // Not the person who checked the revision, not an account without the role.
    expect((await acknowledge(t.checker.db, r.revisionId, [first, third])).error?.code).toBe(
      SEPARATION,
    );
    expect((await acknowledge(t.limited.db, r.revisionId, [first, third])).error?.code).toBe(
      FORBIDDEN,
    );
    // The list signed is the whole list read: not a part of it, not a possible gap with it.
    expect((await acknowledge(approver.db, r.revisionId, [first])).error?.code).toBe(LIST_CHANGED);
    expect((await acknowledge(approver.db, r.revisionId, [first, gap, third])).error?.code).toBe(
      LIST_CHANGED,
    );
    expect((await acknowledge(approver.db, r.revisionId, [])).error?.code).toBe(LIST_CHANGED);

    const id = ok(await acknowledge(approver.db, r.revisionId, [third, first, first]));
    const signed = ok(
      await approver.db
        .from("fire_safety_acknowledgement")
        .select("revision_id, result_ids, author_id, content_digest, signature")
        .eq("id", id)
        .single(),
    );
    expect(signed).toMatchObject({
      revision_id: r.revisionId,
      result_ids: [first, third].sort(),
      author_id: approver.userId,
      content_digest: r.digest,
    });
    expect(signed.signature).toMatch(/^[0-9a-f]{64}$/);
    expect(
      (await frozen(approver.db, r.revisionId)).map((c) => [c.state, c.unstated, c.acknowledged]),
    ).toEqual([
      ["not_shown_fire_safety", true, true],
      ["possible_gap", false, false],
      ["not_shown_fire_safety", true, true],
    ]);
    // Nothing is left to sign; the possible gap still blocks.
    expect((await acknowledge(approver.db, r.revisionId, [first, third])).error?.code).toBe(
      LIST_CHANGED,
    );
    expect(await blocking(r.revisionId)).toEqual([gap]);
    expect(
      (await decide(approver.db, "approve_revision", r.revisionId, "approve", r.digest)).error
        ?.code,
    ).toBe(BLOCKING);
    ok(
      await approver.db.rpc("grant_derogation", {
        p_revision_id: r.revisionId,
        p_check_id: r.checks[1]?.checkId as string,
        p_reason: "Fabricated reason: the fan is replaced before commissioning.",
      }),
    );
    done(await decide(approver.db, "approve_revision", r.revisionId, "approve", r.digest));
  }, 240_000);

  it("leaves out of the list to sign a check a derogation already covers", async () => {
    // As after an upgrade: a derogation granted on a result that found no gap, when it blocked.
    const r = await awaitingApproval(SMOKE, t.wp.A, ["12000", "12000"]);
    const [derogated, other] = r.checks.map((c) => c.resultId) as [string, string];
    ok(
      await approver.db.rpc("grant_derogation", {
        p_revision_id: r.revisionId,
        p_check_id: r.checks[0]?.checkId as string,
        p_reason: "Fabricated reason: granted before the acknowledgement existed.",
      }),
    );
    expect(await blocking(r.revisionId)).toEqual([other]);
    // The list the screen shows, and the one the database expects: the other check alone.
    expect((await acknowledge(approver.db, r.revisionId, [derogated, other])).error?.code).toBe(
      LIST_CHANGED,
    );
    ok(await acknowledge(approver.db, r.revisionId, [other]));
    expect(await blocking(r.revisionId)).toEqual([]);
    done(await decide(approver.db, "approve_revision", r.revisionId, "approve", r.digest));
  }, 240_000);

  it("is signed at the approval stage only, and written through its function only", async () => {
    const made = await note(SMOKE, t.wp.A, ["12000"]);
    const { revisionId, digest } = await submit(made.deliverableId);
    const ids = made.checks.map((c) => c.resultId);
    expect((await acknowledge(approver.db, revisionId, ids)).error?.code).toBe(WRONG_STAGE);
    done(await decide(t.checker.db, "check_revision", revisionId, "validate", digest));
    const row = {
      project_id: t.projectId,
      revision_id: revisionId,
      result_ids: ids,
      author_id: approver.userId,
      content_digest: digest,
      signature: "0".repeat(64),
    };
    expect((await approver.db.from("fire_safety_acknowledgement").insert(row)).error?.code).toBe(
      FORBIDDEN,
    );
    expect(
      (await serviceClient().from("fire_safety_acknowledgement").insert(row)).error?.code,
    ).toBe(FORBIDDEN);
    expect(await blocking(revisionId)).toEqual(ids);
    ok(await acknowledge(approver.db, revisionId, ids));
    expect(await blocking(revisionId)).toEqual([]);
    const id = ok(
      await approver.db
        .from("fire_safety_acknowledgement")
        .select("id")
        .eq("revision_id", revisionId)
        .single(),
    ).id;
    const service = serviceClient();
    expect(
      (
        await service
          .from("fire_safety_acknowledgement")
          .update({ signature: "1".repeat(64) })
          .eq("id", id)
      ).error?.code,
    ).toBe(FORBIDDEN);
    expect(
      (await service.from("fire_safety_acknowledgement").delete().eq("id", id)).error?.code,
    ).toBe(FORBIDDEN);
    // An external party and a limited account outside the work package read no acknowledgement.
    expect(
      (await t.do2.db.from("fire_safety_acknowledgement").select("id").eq("id", id)).data,
    ).toEqual([]);
    done(await decide(approver.db, "approve_revision", revisionId, "approve", digest));
  }, 240_000);

  it("does not cover a result recorded before its requirement was a fire safety one", async () => {
    const r = await awaitingApproval(PLAIN, t.wp.B, ["12000"]);
    const ids = r.checks.map((c) => c.resultId);
    expect(await blocking(r.revisionId)).toEqual([]);
    done(
      await t.checker.db.rpc("set_requirement_fire_safety", {
        p_requirement_id: r.requirementId,
        p_fire_safety: true,
      }),
    );
    // Masked from now on, and to run again: a signature does not stand for a new run.
    expect(
      (await frozen(approver.db, r.revisionId)).map((c) => [c.state, c.unstated, c.acknowledged]),
    ).toEqual([["not_shown_fire_safety", false, false]]);
    expect(await blocking(r.revisionId)).toEqual(ids);
    expect((await acknowledge(approver.db, r.revisionId, ids)).error?.code).toBe(LIST_CHANGED);
    expect(
      (await decide(approver.db, "approve_revision", r.revisionId, "approve", r.digest)).error
        ?.code,
    ).toBe(BLOCKING);
  }, 240_000);
});
