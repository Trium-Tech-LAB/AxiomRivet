import { beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "@/lib/checks/run.server";
import { accessProject, piece } from "./access-setup";
import { done, ductCheck, ok } from "./checks-setup";
import { type Db, digest, newUser, serviceClient } from "./helpers";

// R36 (step 68 second half and step 67 "applicable edition" of docs/PLAN-v3.md): precedence on
// the change-order side and the edition of a standard that applies. Fabricated pieces, invented
// references (FAB-STD-..., FAB-REG-...).

const CHECK_VIOLATION = "23514";
const PERMISSION_DENIED = "42501";

type User = Awaited<ReturnType<typeof newUser>>;
let owner: User;
let stranger: User;

const code = (r: { error: { code?: string } | null }) => r.error?.code;
const today = () => new Date().toISOString().slice(0, 10);

const velocity = (threshold: string) => ({
  p_quantity_kind: "velocity" as const,
  p_comparator: "le" as const,
  p_threshold: threshold,
  p_unit: "m/s",
  p_tolerance: "0",
});

async function newProject() {
  return ok(
    await owner.db
      .from("project")
      .insert({ name: `Precedence R36 ${digest().slice(0, 6)}` })
      .select("id")
      .single(),
  ).id;
}

async function fragmentOf(documentId: string) {
  return ok(await owner.db.from("fragment").select("id").eq("document_id", documentId).single()).id;
}

/** A requirement proposed on a fragment, then validated with a velocity bound. */
async function requirementOn(fragmentId: string, passage: string, threshold: string) {
  const proposed = ok(
    await owner.db.rpc("propose_requirement", {
      p_fragment_id: fragmentId,
      p_text: "Fabricated requirement.",
      p_passage: passage,
      p_origin: "human",
    }),
  );
  const versionId = ok(
    await owner.db.rpc("decide_requirement", {
      p_revises_id: proposed,
      p_status: "validated",
      p_text: "Fabricated requirement, validated.",
      p_passage: passage,
      ...velocity(threshold),
    }),
  );
  const v = ok(
    await owner.db
      .from("requirement_version")
      .select("requirement_id")
      .eq("id", versionId)
      .single(),
  );
  return { requirementId: v.requirement_id, versionId };
}

async function contract(projectId: string, text: string, threshold: string) {
  const documentId = await piece(owner.db, projectId, "cctp", [], text);
  return { documentId, ...(await requirementOn(await fragmentOf(documentId), text, threshold)) };
}

/** An edition of a reference text, with its requirement typed from its clause. */
async function edition(
  projectId: string,
  kind: "regulation" | "mandatory_standard" | "voluntary_standard",
  reference: string,
  threshold: string,
  dates: { editionOn: string; inForceOn?: string; withdrawnOn?: string },
) {
  const text = `Fabricated clause of ${reference}, edition ${dates.editionOn}.`;
  const sha = digest();
  const documentId = ok(
    await owner.db.rpc("import_reference_text", {
      p_project_id: projectId,
      p_file_name: `${reference}-${dates.editionOn}.md`,
      p_sha256: sha,
      p_storage_path: (kind === "regulation" ? `${projectId}/${sha}` : null) as string,
      p_fragments:
        kind === "regulation"
          ? [{ ordinal: 0, section_path: ["2 Limits"], article: "2.1", page: null, text }]
          : [],
      p_clauses: ["2.1"],
      p_piece_kind: kind,
      p_reference_code: reference,
      p_edition_on: dates.editionOn,
      ...(dates.inForceOn && { p_in_force_on: dates.inForceOn }),
      ...(dates.withdrawnOn && { p_withdrawn_on: dates.withdrawnOn }),
    }),
  );
  if (kind === "regulation")
    return { documentId, ...(await requirementOn(await fragmentOf(documentId), text, threshold)) };
  const clause = ok(
    await owner.db.from("reference_clause").select("id").eq("document_id", documentId).single(),
  );
  const proposed = ok(
    await owner.db.rpc("propose_clause_requirement", {
      p_clause_id: clause.id,
      p_text: `Requirement of ${reference}.`,
    }),
  );
  const versionId = ok(
    await owner.db.rpc("decide_requirement", {
      p_revises_id: proposed,
      p_status: "validated",
      p_text: "Fabricated requirement, validated.",
      p_passage: null as unknown as string,
      ...velocity(threshold),
    }),
  );
  const v = ok(
    await owner.db
      .from("requirement_version")
      .select("requirement_id")
      .eq("id", versionId)
      .single(),
  );
  return { documentId, requirementId: v.requirement_id, versionId };
}

/** A change order with one fragment, accepted from a date (today by default). */
async function acceptedChangeOrder(
  projectId: string,
  number: string,
  text: string,
  effectiveOn = today(),
) {
  const documentId = ok(
    await owner.db.rpc("import_change_order", {
      p_project_id: projectId,
      p_file_name: `${number}.pdf`,
      p_sha256: digest(),
      p_storage_path: `${projectId}/${digest()}`,
      p_fragments: [{ ordinal: 0, article: "1", page: 1, text }],
      p_number: number,
    }),
  );
  for (const status of ["submitted", "accepted"] as const)
    done(
      await owner.db.rpc("record_change_order_status", {
        p_document_id: documentId,
        p_status: status,
        p_reason: `Recorded ${status}`,
        ...(status === "accepted" && { p_effective_on: effectiveOn }),
      }),
    );
  return { documentId, fragmentId: await fragmentOf(documentId) };
}

const group = (projectId: string, ids: string[], db: Db = owner.db) =>
  db.rpc("create_precedence_group", {
    p_project_id: projectId,
    p_subject: "Supply duct of zone 2, air velocity",
    p_requirement_ids: ids,
  });

const proposal = async (groupId: string) =>
  ok(await owner.db.rpc("precedence_proposal", { p_group_id: groupId }));

async function outcome(groupId: string) {
  const rows = await proposal(groupId);
  return {
    applies: rows.find((r) => r.applies)?.requirement_id ?? null,
    reason: rows[0]?.reason_code,
  };
}

const editions = async (projectId: string, db: Db = owner.db) =>
  ok(await db.rpc("edition_proposal", { p_project_id: projectId }));

beforeAll(async () => {
  [owner, stranger] = await Promise.all([newUser(), newUser()]);
});

describe("precedence, change-order side (R36)", () => {
  it("lets a change order in force replace the contract value, even less demanding", async () => {
    const projectId = await newProject();
    const cctp = await contract(projectId, "Air velocity in main ducts is at most 4 m/s.", "4");
    const regulation = await edition(projectId, "regulation", "FAB-REG-3601", "5", {
      editionOn: "2024-01-01",
    });
    const groupId = ok(await group(projectId, [cctp.requirementId, regulation.requirementId]));
    expect(await outcome(groupId)).toEqual({
      applies: cctp.requirementId,
      reason: "more_demanding",
    });
    done(await owner.db.rpc("record_precedence", { p_group_id: groupId }));

    // The change order raises the contract value to 6 m/s: it replaces 4 m/s, and the
    // regulation, which applies whatever the contract says, is now the more demanding.
    const order = await acceptedChangeOrder(
      projectId,
      "FM-3601",
      "Article 1 modifié : la vitesse est portée à 6 m/s.",
    );
    const amended = ok(
      await owner.db.rpc("decide_requirement", {
        p_revises_id: cctp.versionId,
        p_status: "validated",
        p_text: "Air velocity in main ducts, amended.",
        p_passage: "portée à 6 m/s",
        p_fragment_id: order.fragmentId,
        ...velocity("6"),
      }),
    );
    const rows = await proposal(groupId);
    const contractSide = rows.find((r) => r.requirement_id === cctp.requirementId);
    expect(contractSide).toMatchObject({
      version_id: amended,
      piece_kind: "change_order",
      document_id: order.documentId,
      applicable: true,
    });
    expect(await outcome(groupId)).toEqual({
      applies: regulation.requirementId,
      reason: "more_demanding",
    });
    // A change order amends the contract, never the regulation: a version of the regulation's
    // requirement taken from the change order is refused, and the regulation stays at 5 m/s.
    expect(
      code(
        await owner.db.rpc("decide_requirement", {
          p_revises_id: regulation.versionId,
          p_status: "validated",
          p_text: "Regulation lowered by a change order.",
          p_passage: "portée à 6 m/s",
          p_fragment_id: order.fragmentId,
          ...velocity("6"),
        }),
      ),
    ).toBe(CHECK_VIOLATION);
    const regulationSide = (await proposal(groupId)).find(
      (r) => r.requirement_id === regulation.requirementId,
    );
    expect(regulationSide).toMatchObject({
      version_id: regulation.versionId,
      piece_kind: "regulation",
      document_id: regulation.documentId,
    });
    // Recording again moves what applies; the earlier decision stays readable.
    const decisionId = ok(await owner.db.rpc("record_precedence", { p_group_id: groupId }));
    const decisions = ok(
      await owner.db
        .from("precedence_decision")
        .select("id, applies_version_id")
        .eq("group_id", groupId)
        .order("seq"),
    );
    expect(decisions.map((d) => d.applies_version_id)).toEqual([
      cctp.versionId,
      regulation.versionId,
    ]);
    expect(decisions.at(-1)?.id).toBe(decisionId);

    // Withdrawn: the signed value applies again.
    done(
      await owner.db.rpc("record_change_order_status", {
        p_document_id: order.documentId,
        p_status: "withdrawn",
        p_reason: "Withdrawn",
      }),
    );
    expect(await outcome(groupId)).toEqual({
      applies: cctp.requirementId,
      reason: "more_demanding",
    });
  });

  it("puts a requirement a change order introduces on the contract side", async () => {
    const projectId = await newProject();
    const cctp = await contract(projectId, "Air velocity in main ducts is at most 4 m/s.", "4");
    const regulation = await edition(projectId, "regulation", "FAB-REG-3602", "5", {
      editionOn: "2024-01-01",
    });
    const text = "Article 7 ajouté : la vitesse dans les gaines secondaires est d'au plus 3 m/s.";
    const order = await acceptedChangeOrder(projectId, "FM-3602", text);
    const added = await requirementOn(order.fragmentId, text, "3");
    const groupId = ok(await group(projectId, [added.requirementId, regulation.requirementId]));
    expect(await outcome(groupId)).toEqual({
      applies: added.requirementId,
      reason: "more_demanding",
    });
    // One contract-side requirement at most: the signed piece and the change order are not
    // compared with each other.
    expect(
      code(
        await group(projectId, [cctp.requirementId, added.requirementId, regulation.requirementId]),
      ),
    ).toBe(CHECK_VIOLATION);
  });
});

describe("the applicable edition of a reference (R36, step 67)", () => {
  it("proposes the edition in force on the date of the citing piece, and compares the recorded one", async () => {
    const projectId = await newProject();
    const cctp = await contract(
      projectId,
      "Air velocity is at most 6 m/s; fittings follow FAB-STD-3603.",
      "6",
    );
    // The CCTP binds from 2024-01-01.
    done(
      await owner.db.rpc("record_baseline_entry", {
        p_document_id: cctp.documentId,
        p_in_baseline: true,
        p_effective_on: "2024-01-01",
      }),
    );
    const older = await edition(projectId, "voluntary_standard", "FAB-STD-3603", "5", {
      editionOn: "2020-01-01",
      inForceOn: "2020-01-01",
      withdrawnOn: "2025-06-01",
    });
    const newer = await edition(projectId, "voluntary_standard", "FAB-STD-3603", "3", {
      editionOn: "2025-06-01",
      inForceOn: "2025-06-01",
    });
    const regulation = await edition(projectId, "regulation", "FAB-REG-3603", "7", {
      editionOn: "2023-01-01",
      inForceOn: "2023-01-01",
    });
    const uncited = await edition(projectId, "voluntary_standard", "FAB-STD-3699", "2", {
      editionOn: "2023-01-01",
    });

    const byCode = new Map((await editions(projectId)).map((e) => [e.reference_code, e]));
    expect(byCode.get("FAB-STD-3603")).toMatchObject({
      proposed_document_id: older.documentId,
      basis: "cited_piece_date",
      basis_document_id: cctp.documentId,
      basis_on: "2024-01-01",
      recorded_id: null,
    });
    expect(byCode.get("FAB-REG-3603")).toMatchObject({
      proposed_document_id: regulation.documentId,
      basis: "in_force_today",
    });
    expect(byCode.get("FAB-STD-3699")).toMatchObject({
      proposed_document_id: null,
      basis: "not_cited",
    });

    // Before a person records the edition, R18's rule: the older one is withdrawn today.
    const groupId = ok(
      await group(projectId, [cctp.requirementId, older.requirementId, newer.requirementId]),
    );
    expect(await outcome(groupId)).toEqual({ applies: null, reason: "edition_not_in_force" });

    // Recorded as proposed: the older edition is compared, the newer one does not apply.
    const record = (documentId: string, reason?: string, db: Db = owner.db) =>
      db.rpc("record_reference_edition", {
        p_project_id: projectId,
        p_reference_code: "FAB-STD-3603",
        p_document_id: documentId,
        ...(reason && { p_reason: reason }),
      });
    expect(code(await record(newer.documentId))).toBe(CHECK_VIOLATION);
    const recordedId = ok(await record(older.documentId));
    expect(ok(await record(older.documentId))).toBe(recordedId);
    const recorded = ok(
      await owner.db.from("reference_edition").select("*").eq("id", recordedId).single(),
    );
    expect(recorded).toMatchObject({
      basis: "cited_piece_date",
      basis_document_id: cctp.documentId,
      basis_on: "2024-01-01",
      reason: null,
      decided_by: owner.userId,
    });
    const rows = await proposal(groupId);
    expect(rows.find((r) => r.requirement_id === newer.requirementId)?.applicable).toBe(false);
    expect(await outcome(groupId)).toEqual({
      applies: older.requirementId,
      reason: "more_demanding",
    });

    // A person chooses the newer edition, saying why: it is compared instead.
    ok(await record(newer.documentId, "The contract makes the latest edition applicable."));
    expect(await outcome(groupId)).toEqual({
      applies: newer.requirementId,
      reason: "more_demanding",
    });
    // An edition of another reference, a text cited by no piece without a reason, an outsider.
    expect(code(await record(regulation.documentId, "Wrong reference."))).toBe(CHECK_VIOLATION);
    expect(
      code(
        await owner.db.rpc("record_reference_edition", {
          p_project_id: projectId,
          p_reference_code: "FAB-STD-3699",
          p_document_id: uncited.documentId,
        }),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(code(await record(older.documentId, undefined, stranger.db))).toBe(PERMISSION_DENIED);
    expect(await editions(projectId, stranger.db)).toEqual([]);
    // Insert-only.
    expect(
      code(
        await owner.db.from("reference_edition").update({ reason: "changed" }).eq("id", recordedId),
      ),
    ).toBeDefined();
  });
});

describe("R36 review", () => {
  it("flags a result on another version of the requirement the precedence chose", async () => {
    const projectId = await newProject();
    const cctp = await contract(projectId, "Air velocity in main ducts is at most 4 m/s.", "4");
    const regulation = await edition(projectId, "regulation", "FAB-REG-3610", "5", {
      editionOn: "2024-01-01",
    });
    const onContract = await ductCheck(owner.db, projectId, cctp.requirementId);
    const groupId = ok(await group(projectId, [cctp.requirementId, regulation.requirementId]));
    done(await owner.db.rpc("record_precedence", { p_group_id: groupId }));
    // A change order raises the contract to 4.5 m/s, still the more demanding: the decision
    // recorded the signed version, so a result on the amended one waits for a person.
    const order = await acceptedChangeOrder(
      projectId,
      "FM-3610",
      "Article 1 modifié : la vitesse est portée à 4,5 m/s.",
    );
    done(
      await owner.db.rpc("decide_requirement", {
        p_revises_id: cctp.versionId,
        p_status: "validated",
        p_text: "Air velocity in main ducts, amended.",
        p_passage: "portée à 4,5 m/s",
        p_fragment_id: order.fragmentId,
        ...velocity("4.5"),
      }),
    );
    await runCheck(owner.db, serviceClient(), owner.userId, onContract.checkId);
    const state = async () =>
      ok(await owner.db.rpc("checks_as_of", { p_project_id: projectId })).find(
        (r) => r.check_id === onContract.checkId,
      )?.state;
    expect(await state()).toBe("to_revalidate");
    // Recorded again on the amended version, a new run is cleared.
    done(await owner.db.rpc("record_precedence", { p_group_id: groupId }));
    await runCheck(owner.db, serviceClient(), owner.userId, onContract.checkId);
    expect(await state()).toBe("satisfied");
  });

  it("takes an edition without an in-force date as in force from its edition date", async () => {
    const projectId = await newProject();
    const cctp = await contract(projectId, "Fittings follow FAB-STD-3611.", "6");
    done(
      await owner.db.rpc("record_baseline_entry", {
        p_document_id: cctp.documentId,
        p_in_baseline: true,
        p_effective_on: "2024-01-01",
      }),
    );
    const older = await edition(projectId, "voluntary_standard", "FAB-STD-3611", "5", {
      editionOn: "2020-01-01",
      inForceOn: "2020-01-01",
    });
    await edition(projectId, "voluntary_standard", "FAB-STD-3611", "3", {
      editionOn: "2025-01-01",
    });
    const proposed = (await editions(projectId)).find((e) => e.reference_code === "FAB-STD-3611");
    expect(proposed).toMatchObject({
      proposed_document_id: older.documentId,
      basis_on: "2024-01-01",
    });
  });

  it("cites a standard through a change order only once it is in force, and the earliest piece first", async () => {
    const projectId = await newProject();
    const cctp = await contract(projectId, "Air velocity is at most 6 m/s.", "6");
    done(
      await owner.db.rpc("record_baseline_entry", {
        p_document_id: cctp.documentId,
        p_in_baseline: true,
        p_effective_on: "2024-01-01",
      }),
    );
    const older = await edition(projectId, "voluntary_standard", "FAB-STD-3612", "5", {
      editionOn: "2020-01-01",
    });
    const newer = await edition(projectId, "voluntary_standard", "FAB-STD-3612", "4", {
      editionOn: "2025-01-01",
    });
    const proposalOf = async () =>
      (await editions(projectId)).find((e) => e.reference_code === "FAB-STD-3612");
    // Accepted, effective next year: not in force, so it cites nothing yet.
    const future = new Date(Date.now() + 366 * 86_400_000).toISOString().slice(0, 10);
    const later = await acceptedChangeOrder(
      projectId,
      "FM-3612",
      "Article 2 ajouté : les raccords suivent FAB-STD-3612.",
      future,
    );
    expect(await proposalOf()).toMatchObject({ basis: "not_cited", proposed_document_id: null });
    // In force from today: its date sets the edition.
    const now = await acceptedChangeOrder(
      projectId,
      "FM-3613",
      "Article 3 ajouté : les raccords suivent FAB-STD-3612.",
    );
    expect(await proposalOf()).toMatchObject({
      basis: "cited_piece_date",
      basis_document_id: now.documentId,
      proposed_document_id: newer.documentId,
    });
    const recordedId = ok(
      await owner.db.rpc("record_reference_edition", {
        p_project_id: projectId,
        p_reference_code: "FAB-STD-3612",
        p_document_id: newer.documentId,
      }),
    );
    expect((await proposalOf())?.recorded_stale).toBe(false);
    // Withdrawn, the change order cites nothing more: the recorded edition is stale, and a
    // precedence comparing the standard waits for a person.
    done(
      await owner.db.rpc("record_change_order_status", {
        p_document_id: now.documentId,
        p_status: "withdrawn",
        p_reason: "Withdrawn",
      }),
    );
    expect(await proposalOf()).toMatchObject({
      basis: "not_cited",
      recorded_id: recordedId,
      recorded_stale: true,
    });
    // Once the CCTP cites it too, the earliest piece sets the edition: the CCTP's 2024 date.
    const cctp2 = await contract(projectId, "Fittings follow FAB-STD-3612.", "6");
    done(
      await owner.db.rpc("record_baseline_entry", {
        p_document_id: cctp2.documentId,
        p_in_baseline: true,
        p_effective_on: "2024-01-01",
      }),
    );
    expect(await proposalOf()).toMatchObject({
      basis: "cited_piece_date",
      basis_document_id: cctp2.documentId,
      proposed_document_id: older.documentId,
      recorded_stale: true,
    });
    const groupId = ok(
      await group(projectId, [cctp.requirementId, older.requirementId, newer.requirementId]),
    );
    expect(await outcome(groupId)).toEqual({ applies: null, reason: "edition_changed" });
    // A decision recorded now goes stale once the edition is recorded again.
    done(
      await owner.db.rpc("record_precedence", {
        p_group_id: groupId,
        p_requirement_id: cctp.requirementId,
        p_reason: "Fabricated choice while the edition is reviewed.",
      }),
    );
    ok(
      await owner.db.rpc("record_reference_edition", {
        p_project_id: projectId,
        p_reference_code: "FAB-STD-3612",
        p_document_id: older.documentId,
      }),
    );
    expect((await proposalOf())?.recorded_stale).toBe(false);
    const latest = ok(
      await owner.db
        .from("precedence_decision")
        .select("reason_code")
        .eq("group_id", groupId)
        .order("seq", { ascending: false })
        .limit(1)
        .single(),
    );
    expect(latest.reason_code).toBe("edition_changed");
    expect(await outcome(groupId)).toEqual({
      applies: older.requirementId,
      reason: "more_demanding",
    });
    expect(later.documentId).toBeDefined();
  });

  it("refuses the edition to an account limited to some work packages and to a design office", async () => {
    const p = await accessProject();
    const sha = digest();
    const documentId = ok(
      await p.owner.db.rpc("import_reference_text", {
        p_project_id: p.projectId,
        p_file_name: "FAB-REG-3614.md",
        p_sha256: sha,
        p_storage_path: `${p.projectId}/${sha}`,
        p_fragments: [
          {
            ordinal: 0,
            section_path: ["1"],
            article: "1.1",
            page: null,
            text: "Fabricated clause.",
          },
        ],
        p_clauses: ["1.1"],
        p_piece_kind: "regulation",
        p_reference_code: "FAB-REG-3614",
        p_edition_on: "2024-01-01",
      }),
    );
    expect(
      ok(await p.owner.db.rpc("edition_proposal", { p_project_id: p.projectId })),
    ).toHaveLength(1);
    for (const caller of [p.limited, p.do1]) {
      expect(await editions(p.projectId, caller.db)).toEqual([]);
      expect(
        code(
          await caller.db.rpc("record_reference_edition", {
            p_project_id: p.projectId,
            p_reference_code: "FAB-REG-3614",
            p_document_id: documentId,
          }),
        ),
      ).toBe(PERMISSION_DENIED);
    }
    ok(
      await p.owner.db.rpc("record_reference_edition", {
        p_project_id: p.projectId,
        p_reference_code: "FAB-REG-3614",
        p_document_id: documentId,
      }),
    );
  });
});
