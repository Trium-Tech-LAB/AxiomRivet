import { beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "@/lib/checks/run.server";
import { createAudit, readAudits } from "@/lib/sampled-audit/sampled-audit.server";
import { piece } from "./access-setup";
import { done, ductCheck, ok } from "./checks-setup";
import { type Db, digest, newUser, serviceClient } from "./helpers";

// R18: precedence between a regulation, a standard and the contract as signed, on fabricated
// pieces and invented references (FAB-STD-..., FAB-REG-...). Independent of the deployment's mode
// for standards: a standard is imported with its clause numbers only, which every mode accepts.

const CHECK_VIOLATION = "23514";
const PERMISSION_DENIED = "42501";

type User = Awaited<ReturnType<typeof newUser>>;
let owner: User;
let stranger: User;

type Value = {
  threshold: string;
  comparator?: "le" | "lt" | "ge" | "gt";
  unit?: string;
  kind?: "velocity" | "pressure";
  tolerance?: string;
};

const quantity = (v: Value) => ({
  p_quantity_kind: v.kind ?? "velocity",
  p_comparator: v.comparator ?? "le",
  p_threshold: v.threshold,
  p_unit: v.unit ?? "m/s",
  p_tolerance: v.tolerance ?? "0",
});

async function newProject() {
  return ok(
    await owner.db
      .from("project")
      .insert({ name: `Precedence ${digest().slice(0, 6)}` })
      .select("id")
      .single(),
  ).id;
}

/** A CCTP of the baseline whose one fragment states `text`, and its requirement, validated. */
async function contract(projectId: string, text: string, value: Value) {
  const documentId = await piece(owner.db, projectId, "cctp", [], text);
  const fragment = ok(
    await owner.db.from("fragment").select("id").eq("document_id", documentId).single(),
  );
  const proposed = ok(
    await owner.db.rpc("propose_requirement", {
      p_fragment_id: fragment.id,
      p_text: "Fabricated contract requirement.",
      p_passage: text,
      p_origin: "human",
    }),
  );
  return { documentId, ...(await validate(proposed, text, value)) };
}

/** A reference text; a regulation keeps its fragment and its requirement cites a passage. */
async function reference(
  projectId: string,
  kind: "regulation" | "mandatory_standard" | "voluntary_standard",
  code: string,
  value: Value | null,
  dates: { inForceOn?: string; withdrawnOn?: string } = {},
) {
  const text = `Fabricated clause of ${code}: the invented limit.`;
  const sha = digest();
  const documentId = ok(
    await owner.db.rpc("import_reference_text", {
      p_project_id: projectId,
      p_file_name: `${code}.md`,
      p_sha256: sha,
      // A regulation's file is kept (never read here); a standard's is not stored.
      p_storage_path: (kind === "regulation" ? `${projectId}/${sha}` : null) as string,
      p_fragments:
        kind === "regulation"
          ? [{ ordinal: 0, section_path: ["2 Limits"], article: "2.1", page: null, text }]
          : [],
      p_clauses: ["2.1"],
      p_piece_kind: kind,
      p_reference_code: code,
      p_edition_on: "2024-01-01",
      ...(dates.inForceOn && { p_in_force_on: dates.inForceOn }),
      ...(dates.withdrawnOn && { p_withdrawn_on: dates.withdrawnOn }),
    }),
  );
  let proposed: string;
  if (kind === "regulation") {
    const fragment = ok(
      await owner.db.from("fragment").select("id").eq("document_id", documentId).single(),
    );
    proposed = ok(
      await owner.db.rpc("propose_requirement", {
        p_fragment_id: fragment.id,
        p_text: `Requirement of ${code}.`,
        p_passage: text,
        p_origin: "human",
      }),
    );
  } else {
    const clause = ok(
      await owner.db.from("reference_clause").select("id").eq("document_id", documentId).single(),
    );
    proposed = ok(
      await owner.db.rpc("propose_clause_requirement", {
        p_clause_id: clause.id,
        p_text: `Requirement of ${code}.`,
      }),
    );
  }
  return { documentId, ...(await validate(proposed, kind === "regulation" ? text : null, value)) };
}

async function validate(versionId: string, passage: string | null, value: Value | null) {
  const validated = ok(
    await owner.db.rpc("decide_requirement", {
      p_revises_id: versionId,
      p_status: "validated",
      p_text: "Fabricated requirement, validated.",
      p_passage: passage as string,
      ...(value && quantity(value)),
    }),
  );
  const v = ok(
    await owner.db
      .from("requirement_version")
      .select("requirement_id")
      .eq("id", validated)
      .single(),
  );
  return { requirementId: v.requirement_id, versionId: validated };
}

const group = async (projectId: string, ids: string[], db: Db = owner.db) =>
  db.rpc("create_precedence_group", {
    p_project_id: projectId,
    p_subject: "Supply duct of zone 2, air velocity",
    p_requirement_ids: ids,
  });

const proposal = async (groupId: string) =>
  ok(await owner.db.rpc("precedence_proposal", { p_group_id: groupId }));

/** The member the rule chooses (null: a person decides) and why. */
async function outcome(groupId: string) {
  const rows = await proposal(groupId);
  return {
    applies: rows.find((r) => r.applies)?.requirement_id ?? null,
    reason: rows[0]?.reason_code,
  };
}

const record = (groupId: string, requirementId?: string, reason?: string) =>
  owner.db.rpc("record_precedence", {
    p_group_id: groupId,
    ...(requirementId && { p_requirement_id: requirementId }),
    ...(reason && { p_reason: reason }),
  });

beforeAll(async () => {
  [owner, stranger] = await Promise.all([newUser(), newUser()]);
});

describe("the rule of precedence (maintainer, 2026-12-04)", () => {
  it("applies 4 m/s of the CCTP against 5 m/s of a voluntary standard the CCTP cites", async () => {
    const projectId = await newProject();
    const cctp = await contract(
      projectId,
      "Air velocity in main ducts is at most 4 m/s, following FAB-STD-0102.",
      { threshold: "4" },
    );
    const standard = await reference(projectId, "voluntary_standard", "FAB-STD-0102", {
      threshold: "5",
    });
    const groupId = ok(await group(projectId, [cctp.requirementId, standard.requirementId]));
    const rows = await proposal(groupId);
    const cited = rows.find((r) => r.requirement_id === standard.requirementId);
    expect(cited?.applicable).toBe(true);
    expect(cited?.citing_fragment_id).not.toBeNull();
    expect(await outcome(groupId)).toEqual({
      applies: cctp.requirementId,
      reason: "more_demanding",
    });
    // A person records the rule's choice; no other choice and no reason are accepted.
    expect((await record(groupId, standard.requirementId)).error?.code).toBe(CHECK_VIOLATION);
    const decisionId = ok(await record(groupId));
    const decision = ok(
      await owner.db.from("precedence_decision").select("*").eq("id", decisionId).single(),
    );
    expect([decision.basis, decision.reason_code, decision.applies_version_id]).toEqual([
      "rule",
      "more_demanding",
      cctp.versionId,
    ]);
    expect(decision.decided_by).toBe(owner.userId);
    // The same decision on the same members is not recorded twice.
    expect(ok(await record(groupId))).toBe(decisionId);
    // A person may decide otherwise, saying why; the rule's proposal is kept beside it.
    const overrideId = ok(
      await record(groupId, standard.requirementId, "The fabricated duct is outside the CCTP."),
    );
    const override = ok(
      await owner.db.from("precedence_decision").select("*").eq("id", overrideId).single(),
    );
    expect([override.basis, override.reason_code, override.applies_version_id]).toEqual([
      "human",
      "more_demanding",
      standard.versionId,
    ]);
  });

  it("applies 5 m/s of a regulation against 6 m/s of the CCTP", async () => {
    const projectId = await newProject();
    const cctp = await contract(projectId, "Air velocity in main ducts is at most 6 m/s.", {
      threshold: "6",
    });
    const regulation = await reference(projectId, "regulation", "FAB-REG-0201", {
      threshold: "5",
    });
    const groupId = ok(await group(projectId, [cctp.requirementId, regulation.requirementId]));
    expect(await outcome(groupId)).toEqual({
      applies: regulation.requirementId,
      reason: "more_demanding",
    });
  });

  it("shows a voluntary standard cited by no piece of the baseline as not applicable", async () => {
    const projectId = await newProject();
    const cctp = await contract(projectId, "Air velocity in main ducts is at most 6 m/s.", {
      threshold: "6",
    });
    // A longer code that merely starts with the reference is no citation of it.
    await piece(
      owner.db,
      projectId,
      "cctp",
      [],
      "See FAB-STD-03011, FAB-STD-0301.2 and FAB-STD-0301_B for the fabricated fittings.",
    );
    const standard = await reference(projectId, "voluntary_standard", "FAB-STD-0301", {
      threshold: "5",
    });
    const groupId = ok(await group(projectId, [cctp.requirementId, standard.requirementId]));
    const rows = await proposal(groupId);
    expect(rows.find((r) => r.requirement_id === standard.requirementId)?.applicable).toBe(false);
    expect(await outcome(groupId)).toEqual({
      applies: cctp.requirementId,
      reason: "only_applicable",
    });
  });

  it("drops a voluntary standard whose only citing piece leaves the baseline", async () => {
    const projectId = await newProject();
    const cctp = await contract(projectId, "Air velocity is at most 6 m/s.", { threshold: "6" });
    const citing = await piece(owner.db, projectId, "cctp", [], "Fittings follow FAB-STD-0401.");
    const standard = await reference(projectId, "voluntary_standard", "FAB-STD-0401", {
      threshold: "5",
    });
    const groupId = ok(await group(projectId, [cctp.requirementId, standard.requirementId]));
    expect((await outcome(groupId)).applies).toBe(standard.requirementId);
    ok(await record(groupId));
    done(
      await owner.db.rpc("record_baseline_entry", {
        p_document_id: citing,
        p_in_baseline: false,
        p_effective_on: null as unknown as string,
        p_reason: "Fabricated withdrawal from the baseline.",
      }),
    );
    expect(await outcome(groupId)).toEqual({
      applies: cctp.requirementId,
      reason: "only_applicable",
    });
  });

  it("asks a person for a pair of different quantities, and records their choice and reason", async () => {
    const projectId = await newProject();
    const cctp = await contract(projectId, "Air velocity is at most 4 m/s.", { threshold: "4" });
    const regulation = await reference(projectId, "regulation", "FAB-REG-0501", {
      threshold: "120",
      kind: "pressure",
      unit: "Pa",
    });
    const groupId = ok(await group(projectId, [cctp.requirementId, regulation.requirementId]));
    expect(await outcome(groupId)).toEqual({ applies: null, reason: "different_quantity" });
    // No choice, or no reason: refused.
    expect((await record(groupId)).error?.code).toBe(CHECK_VIOLATION);
    expect((await record(groupId, regulation.requirementId)).error?.code).toBe(CHECK_VIOLATION);
    const decisionId = ok(
      await record(groupId, regulation.requirementId, "The decree governs this duct."),
    );
    const decision = ok(
      await owner.db.from("precedence_decision").select("*").eq("id", decisionId).single(),
    );
    expect([decision.basis, decision.reason_code, decision.reason]).toEqual([
      "human",
      "different_quantity",
      "The decree governs this duct.",
    ]);
  });

  it("leaves the choice to a person on a different unit, tolerance, direction or edition", async () => {
    const projectId = await newProject();
    const cctp = await contract(projectId, "Air velocity is at most 4 m/s.", { threshold: "4" });
    const cases: [Value, Parameters<typeof reference>[4], string][] = [
      [{ threshold: "14,4", unit: "km/h" }, {}, "different_unit"],
      [{ threshold: "5", tolerance: "0,5" }, {}, "different_tolerance"],
      [{ threshold: "1", comparator: "ge" }, {}, "different_direction"],
      [{ threshold: "5" }, { withdrawnOn: "2025-01-01" }, "edition_not_in_force"],
    ];
    for (const [i, [value, dates, reason]] of cases.entries()) {
      const regulation = await reference(projectId, "regulation", `FAB-REG-06${i}1`, value, dates);
      const groupId = ok(await group(projectId, [cctp.requirementId, regulation.requirementId]));
      expect(await outcome(groupId)).toEqual({ applies: null, reason });
    }
  });

  it("decides equal values, a strict bound, written values and several regulations", async () => {
    const projectId = await newProject();
    const cctp = await contract(projectId, "Air velocity is at most 4 m/s.", { threshold: "4" });
    const equal = await reference(projectId, "regulation", "FAB-REG-0701", { threshold: "4,0" });
    const strict = await reference(projectId, "mandatory_standard", "FAB-STD-0702", {
      threshold: "4",
      comparator: "lt",
    });
    const lower = await reference(projectId, "regulation", "FAB-REG-0703", { threshold: "3,5" });
    const one = ok(await group(projectId, [cctp.requirementId, equal.requirementId]));
    expect(await outcome(one)).toEqual({ applies: equal.requirementId, reason: "equal_values" });
    const two = ok(await group(projectId, [cctp.requirementId, strict.requirementId]));
    expect(await outcome(two)).toEqual({ applies: strict.requirementId, reason: "more_demanding" });
    const several = ok(
      await group(projectId, [cctp.requirementId, equal.requirementId, lower.requirementId]),
    );
    expect(await outcome(several)).toEqual({
      applies: lower.requirementId,
      reason: "more_demanding",
    });
    // A minimum: the higher one applies.
    const floor = await contract(projectId, "Air velocity is at least 1 m/s.", {
      threshold: "1",
      comparator: "ge",
    });
    const higher = await reference(projectId, "regulation", "FAB-REG-0704", {
      threshold: "1,5",
      comparator: "ge",
    });
    const min = ok(await group(projectId, [floor.requirementId, higher.requirementId]));
    expect(await outcome(min)).toEqual({ applies: higher.requirementId, reason: "more_demanding" });
  });

  it("groups several requirements of the signed pieces (audit J16), and refuses an outsider", async () => {
    const projectId = await newProject();
    const a = await contract(projectId, "Air velocity is at most 4 m/s.", { threshold: "4" });
    const b = await contract(projectId, "Air velocity is at most 5 m/s.", { threshold: "5" });
    const regulation = await reference(projectId, "regulation", "FAB-REG-0801", {
      threshold: "5",
    });
    // Two signed pieces, with or without a reference text: the order of precedence decides
    // between them (tests/db/change-order-corrections.test.ts).
    expect((await group(projectId, [a.requirementId, b.requirementId])).error).toBeNull();
    expect(
      (await group(projectId, [a.requirementId, b.requirementId, regulation.requirementId])).error,
    ).toBeNull();
    expect((await group(projectId, [a.requirementId])).error?.code).not.toBeUndefined();
    expect(
      (await group(projectId, [a.requirementId, regulation.requirementId], stranger.db)).error
        ?.code,
    ).toBe(PERMISSION_DENIED);
    const groupId = ok(await group(projectId, [a.requirementId, regulation.requirementId]));
    expect(
      (await stranger.db.from("precedence_group").select("id").eq("id", groupId)).data,
    ).toEqual([]);
    expect(
      (await stranger.db.rpc("precedence_proposal", { p_group_id: groupId })).data ?? [],
    ).toEqual([]);
    expect((await stranger.db.rpc("record_precedence", { p_group_id: groupId })).error?.code).toBe(
      PERMISSION_DENIED,
    );
    // Insert-only.
    expect(
      (await serviceClient().from("precedence_group").update({ subject: "x" }).eq("id", groupId))
        .error,
    ).not.toBeNull();
  });
});

it("leaves to a person a text not in force, even when it is the only one that applies", async () => {
  const projectId = await newProject();
  const cctp = await contract(projectId, "Air velocity is at most 6 m/s.", { threshold: "6" });
  const withdrawn = await reference(
    projectId,
    "regulation",
    "FAB-REG-1001",
    { threshold: "5" },
    {
      withdrawnOn: "2025-01-01",
    },
  );
  done(
    await owner.db.rpc("record_baseline_entry", {
      p_document_id: cctp.documentId,
      p_in_baseline: false,
      p_effective_on: null as unknown as string,
      p_reason: "Fabricated withdrawal from the baseline.",
    }),
  );
  const groupId = ok(await group(projectId, [cctp.requirementId, withdrawn.requirementId]));
  expect(await outcome(groupId)).toEqual({ applies: null, reason: "edition_not_in_force" });
});

describe("a change of what applies", () => {
  it("turns the checks that used the other value to_revalidate", async () => {
    const projectId = await newProject();
    const cctp = await contract(projectId, "Air velocity in main ducts is at most 6 m/s.", {
      threshold: "6",
    });
    const regulation = await reference(projectId, "regulation", "FAB-REG-0901", {
      threshold: "5",
    });
    const onContract = await ductCheck(owner.db, projectId, cctp.requirementId);
    const onRegulation = await ductCheck(owner.db, projectId, regulation.requirementId);
    for (const c of [onContract, onRegulation])
      await runCheck(owner.db, serviceClient(), owner.userId, c.checkId);
    const state = async (checkId: string) =>
      ok(await owner.db.rpc("checks_as_of", { p_project_id: projectId })).find(
        (r) => r.check_id === checkId,
      );
    expect((await state(onContract.checkId))?.state).toBe("satisfied");

    // The regulation's 5 m/s applies: the check computed against the contract's 6 is flagged.
    const groupId = ok(await group(projectId, [cctp.requirementId, regulation.requirementId]));
    const first = ok(await record(groupId));
    expect((await state(onContract.checkId))?.state).toBe("to_revalidate");
    expect((await state(onRegulation.checkId))?.state).toBe("satisfied");
    const flags = ok(
      await owner.db.from("check_revalidation").select("check_id, cause, cause_id"),
    ).filter((f) => f.cause_id === first);
    expect(flags).toEqual([{ check_id: onContract.checkId, cause: "precedence", cause_id: first }]);

    // Re-running the check set aside does not clear it.
    await runCheck(owner.db, serviceClient(), owner.userId, onContract.checkId);
    expect((await state(onContract.checkId))?.state).toBe("to_revalidate");

    // The contract becomes 4 m/s: it applies now, and the check on the regulation is flagged.
    const current = ok(
      await owner.db
        .from("current_requirement")
        .select("id, passage")
        .eq("requirement_id", cctp.requirementId)
        .single(),
    );
    await validate(current.id as string, current.passage as string, { threshold: "4" });
    expect((await state(onRegulation.checkId))?.state).toBe("satisfied");
    const second = ok(await record(groupId));
    expect(second).not.toBe(first);
    expect((await state(onRegulation.checkId))?.state).toBe("to_revalidate");
    // Re-run, a check on the requirement that applies is cleared; one on the requirement set
    // aside stays to_revalidate, since it still computes against the value that does not apply.
    for (const c of [onContract, onRegulation])
      await runCheck(owner.db, serviceClient(), owner.userId, c.checkId);
    expect((await state(onContract.checkId))?.state).toBe("satisfied");
    expect((await state(onRegulation.checkId))?.state).toBe("to_revalidate");
  });
});

describe("feedback on a precedence the rule decided (continuous improvement)", () => {
  it("takes a report on the rule's decision, never on a person's, and draws only the rule's", async () => {
    const projectId = await newProject();
    const cctp = await contract(projectId, "Air velocity in main ducts is at most 6 m/s.", {
      threshold: "6",
    });
    const regulation = await reference(projectId, "regulation", "FAB-REG-0301", {
      threshold: "5",
    });
    const groupId = ok(await group(projectId, [cctp.requirementId, regulation.requirementId]));
    const ruled = ok(await record(groupId));
    const overridden = ok(await record(groupId, cctp.requirementId, "Fabricated reason."));
    const send = (db: Db, id: string) =>
      db.rpc("send_feedback", {
        p_subject_kind: "precedence_decision",
        p_subject_id: id,
        p_category: "wrong",
      });
    ok(await send(owner.db, ruled));
    // A person's decision is not a result of the rule; a stranger reads neither.
    expect((await send(owner.db, overridden)).error?.code).toBe(PERMISSION_DENIED);
    expect((await send(stranger.db, ruled)).error?.code).toBe(PERMISSION_DENIED);
    const sent = ok(
      await owner.db
        .from("feedback")
        .select("subject_key, subject_version, validation_kind, detail")
        .eq("subject_id", ruled),
    );
    expect(sent).toEqual([
      { subject_key: "precedence", subject_version: 1, validation_kind: "feature", detail: null },
    ]);
    const population = ok(
      await serviceClient().rpc("audit_population", {
        p_project_id: projectId,
        p_period_start: "2000-01-01T00:00:00Z",
        p_period_end: "2100-01-01T00:00:00Z",
      }),
    ).filter((r) => r.result_kind === "precedence_decision");
    expect(population.map((r) => [r.result_id, r.stratum])).toEqual([[ruled, "finding"]]);
    // Drawn, it is reviewed with what it compared and what it chose (Codex review of PR 42).
    const created = await createAudit(owner.db, {
      projectId,
      periodStart: new Date(Date.now() - 3_600_000).toISOString(),
      periodEnd: new Date(Date.now() + 60_000).toISOString(),
    });
    if (!created.ok) throw new Error(`audit refused: ${created.error}`);
    const read = await readAudits(owner.db, projectId, created.id);
    if (!read.allowed || !read.audit) throw new Error("audit not read");
    const drawn = read.audit.items.find((i) => i.kind === "precedence_decision");
    expect(drawn?.precedence?.reason).toBe("more_demanding");
    expect(drawn?.precedence?.members.map((m) => [m.pieceKind, m.applies, m.value]).sort()).toEqual(
      [
        ["cctp", false, "6 m/s"],
        ["regulation", true, "5 m/s"],
      ],
    );
  });
});
