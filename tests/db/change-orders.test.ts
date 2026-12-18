import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { importChangeOrderFile } from "@/lib/change-orders/import.server";
import { runCheck } from "@/lib/checks/run.server";
import { importSpecificationFile } from "@/lib/specification/import.server";
import { CCAP_DOCX, CHANGE_ORDER_DOCX } from "../fixtures/baseline";
import { done, ductCheck, ok, projectWithAirVelocity } from "./checks-setup";
import { type Db, newUser, serviceClient, storedAt } from "./helpers";

// R35 (step 45 of docs/PLAN-v3.md): change orders, the baseline in force at a date, requirements
// amended by an accepted change order, checks to revalidate, retroactive change. Fabricated texts.

const AMENDED =
  "Article 2.1 modifié : la vitesse maximale admise dans les gaines principales est portée à 2,5 m/s.";

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const code = (r: { error: { code?: string } | null }) => r.error?.code;
const pause = () => new Promise((resolve) => setTimeout(resolve, 50));

async function importOrder(db: Db, projectId: string, number: string, text = AMENDED) {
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

const status = (
  db: Db,
  documentId: string,
  value: "draft" | "submitted" | "accepted" | "refused" | "withdrawn",
  effectiveOn?: string,
) =>
  db.rpc("record_change_order_status", {
    p_document_id: documentId,
    p_status: value,
    p_reason: `Recorded ${value}`,
    ...(effectiveOn && { p_effective_on: effectiveOn }),
  });

async function amend(db: Db, requirementId: string, fragmentId: string, passage: string) {
  const current = ok(
    await db.from("current_requirement").select("*").eq("requirement_id", requirementId).single(),
  );
  return db.rpc("decide_requirement", {
    p_revises_id: current.id as string,
    p_status: "validated",
    p_text: "Vitesse maximale en gaine principale",
    p_passage: passage,
    p_quantity_kind: "velocity",
    p_comparator: "le",
    p_threshold: "2,5",
    p_unit: "m/s",
    p_fragment_id: fragmentId,
  });
}

const inForce = async (db: Db, projectId: string, on: string, at?: string) =>
  ok(
    await db.rpc("baseline_in_force", {
      p_project_id: projectId,
      p_effective_on: on,
      ...(at && { p_recorded_at: at }),
    }),
  ).map((r) => r.piece_kind);

// The amendment test runs a check twice through the engine and Lean (about 26 s on a CI runner,
// near the default 30 s): the block allows 120 s like the other Lean-backed tests.
describe("change orders (R35)", { timeout: 120_000 }, () => {
  it("amends a requirement once accepted, flags the check, and leaves the earlier reading as it was", async () => {
    const owner = await newUser();
    const s = await projectWithAirVelocity(owner.db);
    const { checkId } = await ductCheck(owner.db, s.projectId, s.requirementId);
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const satisfiedAt = new Date().toISOString();
    await pause();

    const order = await importOrder(owner.db, s.projectId, "FM-01");
    // Not accepted: no validated version cites it, whatever its status.
    expect(code(await amend(owner.db, s.requirementId, order.fragmentId, "portée à 2,5 m/s"))).toBe(
      "AR045",
    );
    done(await status(owner.db, order.documentId, "submitted"));
    expect(code(await amend(owner.db, s.requirementId, order.fragmentId, "portée à 2,5 m/s"))).toBe(
      "AR045",
    );
    done(await status(owner.db, order.documentId, "accepted", day(0)));
    // A passage that is not in the change order is refused by the database.
    expect(code(await amend(owner.db, s.requirementId, order.fragmentId, "portée à 3 m/s"))).toBe(
      "23514",
    );
    const versionId = ok(
      await amend(owner.db, s.requirementId, order.fragmentId, "portée à 2,5 m/s"),
    );
    const version = ok(
      await owner.db
        .from("requirement_version")
        .select("cause, change_order_id, version")
        .eq("id", versionId)
        .single(),
    );
    expect(version).toEqual({
      cause: "change_order",
      change_order_id: order.documentId,
      version: 2,
    });

    const states = async (asOf?: string) =>
      ok(
        await owner.db.rpc("checks_as_of", {
          p_project_id: s.projectId,
          ...(asOf && { p_as_of: asOf }),
        }),
      ).find((r) => r.check_id === checkId);
    const flagged = await states();
    expect(flagged?.state).toBe("to_revalidate");
    expect(flagged?.revalidation_reason).toBe(
      "requirement version 2 validated, amended by change order FM-01",
    );
    const cause = ok(
      await owner.db
        .from("check_revalidation")
        .select("cause")
        .eq("check_id", checkId)
        .order("seq", { ascending: false })
        .limit(1)
        .single(),
    );
    expect(cause.cause).toBe("change_order");
    // Read as of before the change order: unchanged.
    expect((await states(satisfiedAt))?.state).toBe("satisfied");

    // Run again: 2000 m3/h in 0.20 m2 is above 2.5 m/s, on the amended version.
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const amended = ok(
      await serviceClient()
        .from("check_result")
        .select("state, requirement_version_id")
        .eq("check_id", checkId)
        .order("seq", { ascending: false })
        .limit(1)
        .single(),
    );
    expect(amended).toEqual({ state: "violated", requirement_version_id: versionId });

    // Withdrawn: the change order amends nothing any more; the check is flagged again and runs
    // on the earlier version.
    done(await status(owner.db, order.documentId, "withdrawn"));
    expect((await states())?.state).toBe("to_revalidate");
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const back = ok(
      await serviceClient()
        .from("check_result")
        .select("state, requirement_version_id")
        .eq("check_id", checkId)
        .order("seq", { ascending: false })
        .limit(1)
        .single(),
    );
    expect(back).toEqual({ state: "satisfied", requirement_version_id: s.validatedVersionId });
    // Final: nothing after a withdrawal.
    expect(code(await status(owner.db, order.documentId, "accepted", day(0)))).toBe("AR045");
  });

  it("reads the baseline at a date X as recorded at T, and lists the decisions a retroactive change order affects", async () => {
    const owner = await newUser();
    const s = await projectWithAirVelocity(owner.db);
    const { checkId } = await ductCheck(owner.db, s.projectId, s.requirementId);
    const order = await importOrder(owner.db, s.projectId, "FM-02");
    expect(await inForce(owner.db, s.projectId, day(0))).toEqual(["cctp"]);

    done(await status(owner.db, order.documentId, "submitted"));
    await pause();
    const beforeAcceptance = new Date().toISOString();
    await pause();
    done(await status(owner.db, order.documentId, "accepted", day(10)));
    await pause();
    const acceptedFuture = new Date().toISOString();
    expect(await inForce(owner.db, s.projectId, day(5))).toEqual(["cctp"]);
    expect(await inForce(owner.db, s.projectId, day(10))).toEqual(["cctp", "change_order"]);
    expect(await inForce(owner.db, s.projectId, day(10), beforeAcceptance)).toEqual(["cctp"]);

    // A check run now, then the effective date corrected to 30 days ago: that run was made on a
    // baseline now known to have been different.
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const result = ok(
      await owner.db.from("check_result").select("id").eq("check_id", checkId).single(),
    );
    await pause();
    done(await status(owner.db, order.documentId, "accepted", day(-30)));
    // The CCTP is in force from today (its import), the change order now from 30 days ago.
    expect(await inForce(owner.db, s.projectId, day(-10))).toEqual(["change_order"]);
    // As recorded before the correction, 10 days ago it was not in force.
    expect(await inForce(owner.db, s.projectId, day(-10), acceptedFuture)).toEqual([]);

    const listed = ok(
      await owner.db.rpc("change_order_retroactive", { p_document_id: order.documentId }),
    );
    expect(listed.map((r) => [r.kind, r.id])).toContainEqual(["check_result", result.id]);
    expect(listed.map((r) => [r.kind, r.id])).toContainEqual([
      "requirement_version",
      s.validatedVersionId,
    ]);
  });

  it("applies from its effective date only, derived at read, and not after a person rejects the amendment", async () => {
    const owner = await newUser();
    const s = await projectWithAirVelocity(owner.db);
    const { checkId } = await ductCheck(owner.db, s.projectId, s.requirementId);
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const order = await importOrder(owner.db, s.projectId, "FM-05");
    // The model is offered only change orders in force.
    const offered = async () =>
      ok(
        await owner.db.rpc("search_fragments", {
          p_project_id: s.projectId,
          p_query: "vitesse gaines principales",
        }),
      ).map((f) => f.piece_kind);
    expect(await offered()).not.toContain("change_order");
    // Nor cited as a contract source.
    const cite = () =>
      owner.db.rpc("record_precedence_order", {
        p_project_id: s.projectId,
        p_ranks: [{ piece_kind: "cctp" }],
        p_citation_fragment_id: order.fragmentId,
        p_citation_passage: "portée à 2,5 m/s",
      });
    expect(code(await cite())).toBe("AR040");
    done(await status(owner.db, order.documentId, "submitted"));
    done(await status(owner.db, order.documentId, "accepted", day(30)));
    expect(await offered()).not.toContain("change_order");
    expect(code(await cite())).toBe("AR040");

    const versionId = ok(
      await amend(owner.db, s.requirementId, order.fragmentId, "portée à 2,5 m/s"),
    );
    const decision = async () =>
      ok(
        await owner.db
          .from("requirement_decision")
          .select("id")
          .eq("requirement_id", s.requirementId)
          .single(),
      ).id;
    const at = async (asOf?: string) =>
      ok(
        await owner.db.rpc("checks_as_of", {
          p_project_id: s.projectId,
          ...(asOf && { p_as_of: asOf }),
        }),
      ).find((r) => r.check_id === checkId);
    // Not effective yet: the reading applies and the check stands.
    expect(await decision()).toBe(s.validatedVersionId);
    expect((await at())?.state).toBe("satisfied");
    // Once its date has come, the check reads as to revalidate with no new event.
    const later = await at(new Date(Date.now() + 31 * 86_400_000).toISOString());
    expect(later?.state).toBe("to_revalidate");
    expect(later?.revalidation_reason).toBe("requirement version in force changed");

    // Corrected to today: in force, offered to the model, and the amended version applies.
    done(await status(owner.db, order.documentId, "accepted", day(0)));
    expect(await offered()).toContain("change_order");
    done(await cite());
    expect(await decision()).toBe(versionId);
    expect((await at())?.state).toBe("to_revalidate");

    // A person rejects the amendment: the reading applies again, and a run uses it.
    const current = ok(
      await owner.db
        .from("current_requirement")
        .select("*")
        .eq("requirement_id", s.requirementId)
        .single(),
    );
    done(
      await owner.db.rpc("decide_requirement", {
        p_revises_id: current.id as string,
        p_status: "rejected",
        p_text: current.text as string,
        p_passage: current.passage as string,
      }),
    );
    expect(await decision()).toBe(s.validatedVersionId);
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const rerun = ok(
      await serviceClient()
        .from("check_result")
        .select("id, state, requirement_version_id")
        .eq("check_id", checkId)
        .order("seq", { ascending: false })
        .limit(1)
        .single(),
    );
    expect(rerun).toMatchObject({
      state: "satisfied",
      requirement_version_id: s.validatedVersionId,
    });
    expect((await at())?.state).toBe("satisfied");

    // Withdrawn: what was decided while it was in force is listed (the run after the
    // rejection); the amendment itself was recorded while it was not yet effective.
    done(await status(owner.db, order.documentId, "withdrawn"));
    const listed = ok(
      await owner.db.rpc("change_order_retroactive", { p_document_id: order.documentId }),
    ).map((r) => r.id);
    expect(listed).toContain(rerun.id);
    expect(listed).not.toContain(versionId);
  });

  it("follows its statuses, only from the roles that decide the baseline", async () => {
    const [owner, checker] = await Promise.all([newUser(), newUser()]);
    const s = await projectWithAirVelocity(owner.db);
    done(
      await owner.db.rpc("grant_role", {
        p_project_id: s.projectId,
        p_email: checker.email,
        p_role: "checker",
      }),
    );
    // A checker imports no change order and records no status.
    expect(
      code(
        await checker.db.rpc("import_change_order", {
          p_project_id: s.projectId,
          p_file_name: "FM-09.pdf",
          p_sha256: "0".repeat(64),
          p_storage_path: null as unknown as string,
          p_fragments: [],
          p_number: "FM-09",
        }),
      ),
    ).toBe("42501");
    const order = await importOrder(owner.db, s.projectId, "FM-03");
    expect(code(await status(checker.db, order.documentId, "submitted"))).toBe("42501");
    // The same number twice in a project is refused.
    await expect(importOrder(owner.db, s.projectId, "FM-03", "Autre texte.")).rejects.toThrow(
      /AR045/,
    );

    // Transitions: none -> accepted is refused; an accepted one needs its date, and only it.
    expect(code(await status(owner.db, order.documentId, "accepted", day(0)))).toBe("AR045");
    done(await status(owner.db, order.documentId, "draft"));
    expect(code(await status(owner.db, order.documentId, "refused"))).toBe("AR045");
    done(await status(owner.db, order.documentId, "submitted"));
    expect(code(await status(owner.db, order.documentId, "accepted"))).toBe("22023");
    expect(code(await status(owner.db, order.documentId, "refused", day(0)))).toBe("22023");
    done(await status(owner.db, order.documentId, "refused"));
    // Refused amends nothing and is final.
    expect(code(await amend(owner.db, s.requirementId, order.fragmentId, "portée à 2,5 m/s"))).toBe(
      "AR045",
    );
    expect(code(await status(owner.db, order.documentId, "submitted"))).toBe("AR045");
    expect(await inForce(owner.db, s.projectId, "9999-12-31")).toEqual(["cctp"]);

    // Insert-only, whatever the client.
    const service = serviceClient();
    const row = ok(
      await owner.db
        .from("change_order_status_entry")
        .select("id, author_id")
        .eq("document_id", order.documentId)
        .order("seq")
        .limit(1)
        .single(),
    );
    expect(row.author_id).toBe(owner.userId);
    expect(
      (
        await service
          .from("change_order_status_entry")
          .update({ status: "accepted" })
          .eq("id", row.id)
      ).error,
    ).not.toBeNull();
    expect(
      (await service.from("change_order").delete().eq("document_id", order.documentId)).error,
    ).not.toBeNull();
  });

  it("links a remark a person flagged possibly outside the contract, and no other", async () => {
    const owner = await newUser();
    const s = await projectWithAirVelocity(owner.db);
    const order = await importOrder(owner.db, s.projectId, "FM-04");
    const spec = ok(
      await owner.db
        .from("fragment")
        .select("document_id")
        .eq("id", s.air.fragment_id as string)
        .single(),
    ).document_id;
    const comment = ok(
      await serviceClient()
        .from("comment")
        .insert({
          project_id: s.projectId,
          document_id: spec,
          ordinal: 900,
          anchor: { kind: "cell", sheet: "Visa", cell: "C9" },
          original_text: "Ajouter un caisson de soufflage supplémentaire.",
        })
        .select("id")
        .single(),
    );
    const assess = (contractStatus: "in_scope" | "potentially_out_of_scope", revises?: string) =>
      owner.db.rpc("record_assessment", {
        p_comment_id: comment.id,
        p_technical_merit: "justified",
        p_contract_status: contractStatus,
        p_proposed_reply: "Demande à examiner.",
        p_origin: "human",
        p_status: "validated",
        p_citations: [{ fragment_id: s.air.fragment_id, passage: s.air.passage }],
        ...(revises && { p_revises_id: revises }),
      });
    const link = (linked = true) =>
      owner.db.rpc("link_change_order_remark", {
        p_comment_id: comment.id,
        p_document_id: order.documentId,
        p_linked: linked,
      });
    const first = ok(await assess("in_scope"));
    expect(code(await link())).toBe("AR045");
    ok(await assess("potentially_out_of_scope", first as string));
    done(await link());
    done(await link(false));
    const rows = ok(
      await owner.db
        .from("change_order_remark")
        .select("linked")
        .eq("comment_id", comment.id)
        .order("seq"),
    );
    expect(rows.map((r) => r.linked)).toEqual([true, false]);
  });
});

describe("change order import (R35)", () => {
  const load = (name: string) =>
    new Uint8Array(
      readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
    );
  const docx = (name: string) => ({
    name,
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    bytes: load(name),
  });

  it("splits the text, labels the piece with its number, and refuses a reused number or piece", async () => {
    const owner = await newUser();
    const s = await projectWithAirVelocity(owner.db);
    const first = await importChangeOrderFile(owner.db, s.projectId, docx(CHANGE_ORDER_DOCX.file), {
      number: ` ${CHANGE_ORDER_DOCX.number} `,
    });
    if (!first.ok) throw new Error(first.error);
    expect(first.duplicate).toBe(false);
    const document = ok(
      await owner.db
        .from("document")
        .select("piece_kind, piece_kind_label, phase, fragment(text)")
        .eq("id", first.documentId)
        .single(),
    );
    expect(document).toMatchObject({
      piece_kind: "change_order",
      piece_kind_label: CHANGE_ORDER_DOCX.number,
      phase: "change_order",
    });
    expect(document.fragment.map((f) => f.text).join("\n")).toContain(CHANGE_ORDER_DOCX.passage);
    // The same bytes again under the same number: the same change order.
    expect(
      await importChangeOrderFile(owner.db, s.projectId, docx(CHANGE_ORDER_DOCX.file), {
        number: CHANGE_ORDER_DOCX.number,
      }),
    ).toMatchObject({ ok: true, documentId: first.documentId, duplicate: true });
    // Under another number: refused, naming the number the file holds, and nothing linked.
    const lot = await owner.db.rpc("create_work_package", {
      p_project_id: s.projectId,
      p_code: "Z",
      p_name: "Lot Z",
      p_trade: "hvac",
    });
    if (lot.error) throw new Error(lot.error.message);
    const packages = await owner.db
      .from("document_work_package")
      .select("work_package_id", { count: "exact", head: true })
      .eq("document_id", first.documentId);
    expect(
      await importChangeOrderFile(owner.db, s.projectId, docx(CHANGE_ORDER_DOCX.file), {
        number: "FM-999",
        workPackageIds: [lot.data as string],
      }),
    ).toEqual({ ok: false, error: "otherNumber", existing: CHANGE_ORDER_DOCX.number });
    const after = await owner.db
      .from("document_work_package")
      .select("work_package_id", { count: "exact", head: true })
      .eq("document_id", first.documentId);
    expect(after.count).toBe(packages.count);
    // Another file under a number already used.
    expect(
      await importChangeOrderFile(owner.db, s.projectId, docx(CCAP_DOCX.file), {
        number: CHANGE_ORDER_DOCX.number,
      }),
    ).toEqual({ ok: false, error: "duplicateNumber" });
    // A contract piece's bytes are not made a change order.
    const ccap = await importSpecificationFile(owner.db, s.projectId, docx(CCAP_DOCX.file), {
      kind: "ccap",
    });
    expect(ccap.ok).toBe(true);
    expect(
      await importChangeOrderFile(owner.db, s.projectId, docx(CCAP_DOCX.file), { number: "FM-2" }),
    ).toEqual({ ok: false, error: "notChangeOrder" });
    // A number is registered only on its own document.
    expect(
      code(
        await owner.db.rpc("register_change_order", {
          p_document_id: first.documentId,
          p_number: "FM-OTHER",
        }),
      ),
    ).toBe("22023");
  });
});
