import { describe, expect, it } from "vitest";
import { classesBeforeWithdrawal } from "@/lib/change-orders/classes.server";
import { runCheck } from "@/lib/checks/run.server";
import { piece } from "./access-setup";
import { done, ductCheck, ok, projectWithAirVelocity } from "./checks-setup";
import { type Db, digest, newUser, serviceClient, storedAt } from "./helpers";

// Audit lot 5, change-order side (J15, J16): a change order withdraws a requirement; the version
// that applies follows the effective dates of the change orders in force, not the order they were
// recorded in; the precedence proposal reads the order of precedence between the pieces of the
// contract. Fabricated texts.

const CHECK_VIOLATION = "23514";
const NOT_ACCEPTED = "AR045";
const NOT_VALIDATED = "AR001";

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const code = (r: { error: { code?: string } | null }) => r.error?.code;

async function importOrder(db: Db, projectId: string, number: string, text: string) {
  const documentId = ok(
    await db.rpc("import_change_order", {
      p_project_id: projectId,
      p_file_name: `${number}.pdf`,
      ...storedAt(projectId),
      p_fragments: [{ ordinal: 0, article: "2.1", page: 1, text }],
      p_number: number,
    }),
  );
  const fragment = ok(
    await db.from("fragment").select("id").eq("document_id", documentId).single(),
  );
  return { documentId, fragmentId: fragment.id };
}

/** Submitted then accepted, effective on the given day. */
async function accept(db: Db, documentId: string, effectiveOn: string) {
  for (const [status, on] of [
    ["submitted", undefined],
    ["accepted", effectiveOn],
  ] as const)
    done(
      await db.rpc("record_change_order_status", {
        p_document_id: documentId,
        p_status: status,
        p_reason: `Recorded ${status}`,
        ...(on && { p_effective_on: on }),
      }),
    );
}

const current = async (db: Db, requirementId: string) =>
  ok(await db.from("current_requirement").select("*").eq("requirement_id", requirementId).single());

/** A decision on the latest version of a requirement, citing a passage of `fragmentId`. */
async function decide(
  db: Db,
  requirementId: string,
  fragmentId: string | null,
  passage: string,
  status: "validated" | "rejected" | "withdrawn",
  threshold = "2",
) {
  return db.rpc("decide_requirement", {
    p_revises_id: (await current(db, requirementId)).id as string,
    p_status: status,
    p_text: "Vitesse maximale en gaine principale",
    p_passage: passage,
    p_quantity_kind: "velocity",
    p_comparator: "le",
    p_threshold: threshold,
    p_unit: "m/s",
    ...(fragmentId && { p_fragment_id: fragmentId }),
  });
}

/** The decision that applies to a requirement, today or at a date. */
const applies = async (db: Db, requirementId: string, on?: string) => {
  const id = ok(
    await db.rpc("requirement_version_applicable", {
      p_requirement_id: requirementId,
      ...(on && { p_effective_on: on }),
    }),
  );
  return ok(
    await db.from("requirement_version").select("id, status, threshold").eq("id", id).single(),
  );
};

const order = (n: string) =>
  `Article 2.1 modifié : la vitesse maximale admise dans les gaines principales est portée à ${n} m/s.`;

describe("the version that applies (audit J16)", { timeout: 120_000 }, () => {
  it("follows the effective dates of the change orders in force, not the order they were recorded in", async () => {
    const owner = await newUser();
    const s = await projectWithAirVelocity(owner.db);
    const base = await current(owner.db, s.requirementId);

    // The later change order is recorded first; the earlier one is entered late.
    const later = await importOrder(owner.db, s.projectId, "FM-02", order("2,5"));
    await accept(owner.db, later.documentId, day(-10));
    const laterVersion = ok(
      await decide(
        owner.db,
        s.requirementId,
        later.fragmentId,
        "portée à 2,5 m/s",
        "validated",
        "2,5",
      ),
    );
    const earlier = await importOrder(owner.db, s.projectId, "FM-01", order("3"));
    await accept(owner.db, earlier.documentId, day(-20));
    const earlierVersion = ok(
      await decide(
        owner.db,
        s.requirementId,
        earlier.fragmentId,
        "portée à 3 m/s",
        "validated",
        "3",
      ),
    );

    // Today both are in force: the one effective last applies, although it was recorded first.
    expect((await applies(owner.db, s.requirementId)).id).toBe(laterVersion);
    // Between the two dates only the earlier one is in force; before both, the reading.
    expect((await applies(owner.db, s.requirementId, day(-15))).id).toBe(earlierVersion);
    expect((await applies(owner.db, s.requirementId, day(-25))).id).toBe(base.id);
    // What every screen reads follows: the decision view and the version a check would use.
    const decision = ok(
      await owner.db
        .from("requirement_decision")
        .select("id, threshold")
        .eq("requirement_id", s.requirementId)
        .single(),
    );
    expect(decision).toEqual({ id: laterVersion, threshold: "2,5" });

    // A check run under the change order in force.
    const { checkId } = await ductCheck(owner.db, s.projectId, s.requirementId);
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const state = async () =>
      ok(await owner.db.rpc("checks_as_of", { p_project_id: s.projectId })).find(
        (c) => c.check_id === checkId,
      )?.state;
    const ranUnder = await state();
    expect(ranUnder).not.toBe("to_revalidate");
    const other = async () =>
      ok(await owner.db.rpc("requirements_applying_another", { p_project_id: s.projectId }));
    // The register lists the decision recorded last, of the earlier change order: it is told
    // which other version applies today.
    const applying = [{ requirement_id: s.requirementId, version_id: laterVersion }];
    expect(await other()).toEqual(applying);

    // A later correction of the reading does not undo an amendment in force (R36).
    const reading = ok(
      await decide(
        owner.db,
        s.requirementId,
        base.fragment_id as string,
        base.passage as string,
        "validated",
        "1,8",
      ),
    );
    expect((await applies(owner.db, s.requirementId)).id).toBe(laterVersion);
    expect((await applies(owner.db, s.requirementId, day(-25))).id).toBe(reading);
    // The result was computed against the version that still applies: nothing to run again.
    // The register lists the correction, and is still told which other version applies today.
    expect(await state()).toBe(ranUnder);
    expect(await other()).toEqual(applying);
    // Not told to an account outside the project.
    const stranger = await newUser();
    expect(
      ok(await stranger.db.rpc("requirements_applying_another", { p_project_id: s.projectId })),
    ).toEqual([]);

    // An amendment a person rejects is not kept: the other change order applies again.
    done(await decide(owner.db, s.requirementId, later.fragmentId, "portée à 2,5 m/s", "rejected"));
    expect((await applies(owner.db, s.requirementId)).id).toBe(earlierVersion);
    // The version that applies changed under the result: it is to run again.
    expect(await state()).toBe("to_revalidate");
  });
});

describe("a change order withdraws a requirement (audit J15)", { timeout: 120_000 }, () => {
  it("leaves it without a validated version while in force, flags its checks, and can be undone by a later change order", async () => {
    const owner = await newUser();
    const s = await projectWithAirVelocity(owner.db);
    const base = await current(owner.db, s.requirementId);
    const { checkId } = await ductCheck(owner.db, s.projectId, s.requirementId);
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);

    const text =
      "Article 2.1 supprimé : la limite de vitesse dans les gaines principales ne s'applique plus.";
    const withdrawal = await importOrder(owner.db, s.projectId, "FM-03", text);
    const withdraw = (fragmentId: string | null, passage: string) =>
      decide(owner.db, s.requirementId, fragmentId, passage, "withdrawn");

    // Only an accepted change order withdraws, from a passage of its own.
    expect(code(await withdraw(withdrawal.fragmentId, "ne s'applique plus"))).toBe(NOT_ACCEPTED);
    await accept(owner.db, withdrawal.documentId, day(0));
    expect(code(await withdraw(base.fragment_id as string, base.passage as string))).toBe(
      CHECK_VIOLATION,
    );
    expect(code(await withdraw(withdrawal.fragmentId, "passage absent de la fiche"))).toBe(
      CHECK_VIOLATION,
    );
    const withdrawn = ok(await withdraw(withdrawal.fragmentId, "ne s'applique plus"));

    // The decision that applies is the withdrawal: a row of its own, with no version number.
    const row = ok(
      await owner.db
        .from("requirement_version")
        .select("status, version, cause, change_order_id")
        .eq("id", withdrawn)
        .single(),
    );
    expect(row).toEqual({
      status: "withdrawn",
      version: null,
      cause: "change_order",
      change_order_id: withdrawal.documentId,
    });
    expect(await applies(owner.db, s.requirementId)).toMatchObject({
      id: withdrawn,
      status: "withdrawn",
    });
    // The day before, the requirement still applied as read.
    expect((await applies(owner.db, s.requirementId, day(-1))).id).toBe(base.id);

    // Its check is to revalidate, with the reason said; no new check can use it.
    const flag = ok(
      await owner.db
        .from("check_revalidation")
        .select("cause, reason")
        .eq("check_id", checkId)
        .order("seq", { ascending: false })
        .limit(1)
        .single(),
    );
    expect(flag).toEqual({
      cause: "change_order",
      reason: "requirement withdrawn by change order FM-03",
    });
    const deliverableId = ok(
      await owner.db.rpc("create_deliverable", { p_project_id: s.projectId, p_title: "Later" }),
    );
    expect(
      code(
        await owner.db.rpc("create_check", {
          p_deliverable_id: deliverableId,
          p_requirement_id: s.requirementId,
          p_rule: "duct_air_velocity_max",
          p_object_label: "Gaine B",
        }),
      ),
    ).toBe(NOT_VALIDATED);

    // The earlier versions stay readable.
    const history = ok(
      await owner.db
        .from("requirement_version")
        .select("status")
        .eq("requirement_id", s.requirementId)
        .order("seq"),
    ).map((v) => v.status);
    expect(history.at(-1)).toBe("withdrawn");
    expect(history).toContain("validated");

    // A later change order brings it back with its value.
    const back = await importOrder(owner.db, s.projectId, "FM-04", order("2,2"));
    await accept(owner.db, back.documentId, day(0));
    const restored = ok(
      await decide(
        owner.db,
        s.requirementId,
        back.fragmentId,
        "portée à 2,2 m/s",
        "validated",
        "2,2",
      ),
    );
    // Same effective date: the decision recorded last applies.
    expect(await applies(owner.db, s.requirementId)).toMatchObject({
      id: restored,
      status: "validated",
    });
  });

  it("keeps the classes of a class requirement it withdraws, for a later change order to bring back", async () => {
    const owner = await newUser();
    const s = await projectWithAirVelocity(owner.db);
    const base = await current(owner.db, s.requirementId);
    const scales = [
      ["F200", "F300", "F400"],
      ["30", "60", "120"],
    ];
    ok(
      await owner.db.rpc("decide_class_requirement", {
        p_revises_id: base.id as string,
        p_text: "Fabricated fan class",
        p_passage: base.passage as string,
        p_required: ["F300", "60"],
        p_scales: scales,
        ...(base.fragment_id && { p_fragment_id: base.fragment_id }),
      }),
    );
    const text = "Article 2.1 supprimé : la classe du ventilateur ne s'applique plus.";
    const withdrawal = await importOrder(owner.db, s.projectId, "FM-07", text);
    await accept(owner.db, withdrawal.documentId, day(0));
    const withdrawn = ok(
      await owner.db.rpc("decide_requirement", {
        p_revises_id: (await current(owner.db, s.requirementId)).id as string,
        p_status: "withdrawn",
        p_text: "Fabricated fan class",
        p_passage: "ne s'applique plus",
        p_fragment_id: withdrawal.fragmentId,
      }),
    );
    // The withdrawal itself has no class row: the classes are read from the version before it.
    expect(
      ok(
        await owner.db
          .from("requirement_class")
          .select("requirement_version_id")
          .eq("requirement_version_id", withdrawn),
      ),
    ).toEqual([]);
    expect(
      (await classesBeforeWithdrawal(owner.db, [s.requirementId])).get(s.requirementId),
    ).toEqual({
      required: ["F300", "60"],
      scales,
    });
    // An outsider reads nothing.
    const outsider = await newUser();
    expect((await classesBeforeWithdrawal(outsider.db, [s.requirementId])).size).toBe(0);
  });

  it("brings back no class when the decision a withdrawal ended was a quantity", async () => {
    const owner = await newUser();
    const s = await projectWithAirVelocity(owner.db);
    const base = await current(owner.db, s.requirementId);
    ok(
      await owner.db.rpc("decide_class_requirement", {
        p_revises_id: base.id as string,
        p_text: "Fabricated fan class",
        p_passage: base.passage as string,
        p_required: ["F300"],
        p_scales: [["F200", "F300", "F400"]],
        ...(base.fragment_id && { p_fragment_id: base.fragment_id }),
      }),
    );
    // Decided again as a quantity, then withdrawn.
    ok(
      await owner.db.rpc("decide_requirement", {
        p_revises_id: (await current(owner.db, s.requirementId)).id as string,
        p_status: "validated",
        p_text: "Fabricated velocity, decided again.",
        p_passage: base.passage as string,
        p_quantity_kind: "velocity",
        p_comparator: "le",
        p_threshold: "5",
        p_unit: "m/s",
        p_tolerance: "0",
        ...(base.fragment_id && { p_fragment_id: base.fragment_id }),
      }),
    );
    const text = "Article 2.1 supprimé : la vitesse ne s'applique plus.";
    const withdrawal = await importOrder(owner.db, s.projectId, "FM-08", text);
    await accept(owner.db, withdrawal.documentId, day(0));
    ok(
      await owner.db.rpc("decide_requirement", {
        p_revises_id: (await current(owner.db, s.requirementId)).id as string,
        p_status: "withdrawn",
        p_text: "Fabricated velocity, decided again.",
        p_passage: "ne s'applique plus",
        p_fragment_id: withdrawal.fragmentId,
      }),
    );
    expect((await classesBeforeWithdrawal(owner.db, [s.requirementId])).size).toBe(0);
  });

  it("is a decision on a requirement only: no input of a check takes it", async () => {
    const owner = await newUser();
    const s = await projectWithAirVelocity(owner.db);
    const { checkId } = await ductCheck(owner.db, s.projectId, s.requirementId);
    const input = ok(
      await owner.db.from("check_input").select("id").eq("check_id", checkId).limit(1).single(),
    );
    expect(
      code(
        await owner.db.rpc("decide_check_input", {
          p_revises_id: input.id,
          p_status: "withdrawn",
        }),
      ),
    ).toBe(CHECK_VIOLATION);
  });
});

describe("precedence between the pieces of the contract (audit J16)", () => {
  /** A signed piece whose one fragment states a maximum velocity, with its validated requirement. */
  async function signed(db: Db, projectId: string, kind: "cctp" | "dpgf", threshold: string) {
    const text = `Fabricated clause ${digest().slice(0, 6)}: the air velocity is at most ${threshold} m/s.`;
    const documentId = await piece(db, projectId, kind, [], text);
    const fragment = ok(
      await db.from("fragment").select("id").eq("document_id", documentId).single(),
    );
    const proposed = ok(
      await db.rpc("propose_requirement", {
        p_fragment_id: fragment.id,
        p_text: "Fabricated contract requirement.",
        p_passage: text,
        p_origin: "human",
      }),
    );
    const versionId = ok(
      await db.rpc("decide_requirement", {
        p_revises_id: proposed,
        p_status: "validated",
        p_text: "Fabricated requirement, validated.",
        p_passage: text,
        p_quantity_kind: "velocity",
        p_comparator: "le",
        p_threshold: threshold,
        p_unit: "m/s",
        p_tolerance: "0",
      }),
    );
    const v = ok(
      await db.from("requirement_version").select("requirement_id").eq("id", versionId).single(),
    );
    return { documentId, requirementId: v.requirement_id };
  }

  const outcome = async (db: Db, groupId: string) => {
    const rows = ok(await db.rpc("precedence_proposal", { p_group_id: groupId }));
    return {
      reason: rows[0]?.reason_code,
      applies: rows.find((r) => r.applies)?.requirement_id ?? null,
    };
  };

  it("proposes the piece ranked first whatever its value, and the more demanding only at the same rank", async () => {
    const owner = await newUser();
    const projectId = ok(
      await owner.db.from("project").insert({ name: "Ranks" }).select("id").single(),
    ).id;
    // The CCTP allows more than the DPGF: by value alone the DPGF would apply.
    const cctp = await signed(owner.db, projectId, "cctp", "5");
    const dpgf = await signed(owner.db, projectId, "dpgf", "4");
    const groupId = ok(
      await owner.db.rpc("create_precedence_group", {
        p_project_id: projectId,
        p_subject: "Main duct, air velocity",
        p_requirement_ids: [cctp.requirementId, dpgf.requirementId],
      }),
    );
    // No order of precedence recorded: the tool does not choose between two pieces.
    expect(await outcome(owner.db, groupId)).toEqual({
      reason: "no_precedence_order",
      applies: null,
    });

    const rank = (kinds: ("cctp" | "dpgf")[]) =>
      owner.db.rpc("record_precedence_order", {
        p_project_id: projectId,
        p_ranks: kinds.map((piece_kind) => ({ piece_kind })),
      });
    done(await rank(["cctp", "dpgf"]));
    expect(await outcome(owner.db, groupId)).toEqual({
      reason: "higher_rank",
      applies: cctp.requirementId,
    });
    // The order recorded last is the one read.
    done(await rank(["dpgf", "cctp"]));
    expect(await outcome(owner.db, groupId)).toEqual({
      reason: "higher_rank",
      applies: dpgf.requirementId,
    });
    // A piece the order does not rank comes after those it ranks.
    done(await rank(["cctp"]));
    expect(await outcome(owner.db, groupId)).toEqual({
      reason: "higher_rank",
      applies: cctp.requirementId,
    });
    // The rule's proposal is recorded as any other.
    done(await owner.db.rpc("record_precedence", { p_group_id: groupId }));

    // Two pieces of the same rank: the more demanding applies.
    const second = await signed(owner.db, projectId, "cctp", "4,5");
    const sameRank = ok(
      await owner.db.rpc("create_precedence_group", {
        p_project_id: projectId,
        p_subject: "Main duct, air velocity, two specifications",
        p_requirement_ids: [cctp.requirementId, second.requirementId],
      }),
    );
    expect(await outcome(owner.db, sameRank)).toEqual({
      reason: "more_demanding",
      applies: second.requirementId,
    });

    // A piece ranked by itself takes its own rank, not the rank of its kind.
    done(
      await owner.db.rpc("record_precedence_order", {
        p_project_id: projectId,
        p_ranks: [
          { piece_kind: "cctp" },
          { piece_kind: "dpgf" },
          { piece_kind: "cctp", document_id: second.documentId },
        ],
      }),
    );
    const ownRank = ok(
      await owner.db.rpc("create_precedence_group", {
        p_project_id: projectId,
        p_subject: "Main duct, air velocity, a specification ranked last",
        p_requirement_ids: [second.requirementId, dpgf.requirementId],
      }),
    );
    expect(await outcome(owner.db, ownRank)).toEqual({
      reason: "higher_rank",
      applies: dpgf.requirementId,
    });
  });
});
