import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { importChangeOrderFile } from "@/lib/change-orders/import.server";
import { importSpecificationFile } from "@/lib/specification/import.server";
import { CCAP_DOCX, CHANGE_ORDER_DOCX } from "../fixtures/baseline";
import { CCTP_NUMBERED } from "../fixtures/expected";
import { accessProject, addExternal, ok } from "./access-setup";
import { type Db, newUser } from "./helpers";
import { must } from "./register-setup";

// Independent audit of 1.2 (2026-12-06), bug 1: once a design office held a work package,
// importing a contract piece into that package failed without a word (the import linked it
// without the confirmation R11 asks for, AR032). The piece is now imported, linked to the other
// packages, and the package the office holds waits for a person's confirmation.

const FILES = join(import.meta.dirname, "../fixtures/files");
const file = (name: string, type = "application/pdf") => ({
  name,
  type,
  bytes: new Uint8Array(readFileSync(join(FILES, name))),
});
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

async function projectWithOffice() {
  const [owner, office, producer] = await Promise.all([newUser(), newUser(), newUser()]);
  const { id: projectId } = await must(
    owner.db.from("project").insert({ name: "Import with an office" }).select("id").single(),
  );
  const wp = (code: string) =>
    must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: code,
        p_name: `Lot ${code}`,
        p_trade: "hvac",
      }),
    );
  const [A, B] = [await wp("A"), await wp("B")];
  const party = await must(
    owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple" }),
  );
  await addExternal(owner.db, party, office.email, [A]);
  await must(
    owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: producer.email,
      p_role: "producer",
    }),
  );
  return { owner, office, producer, projectId, A, B, party };
}

const linked = async (db: Db, documentId: string) =>
  (
    await must(
      db.from("document_work_package").select("work_package_id").eq("document_id", documentId),
    )
  ).map((r) => r.work_package_id);

describe("importing a contract piece into a package a design office holds", () => {
  it("imports it, links the other packages, and waits for the confirmation", async () => {
    const t = await projectWithOffice();
    const result = await importSpecificationFile(
      t.owner.db,
      t.projectId,
      file(CCTP_NUMBERED.file),
      {
        kind: "cctp",
        workPackageIds: [t.A, t.B],
      },
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.pendingLinks).toEqual([
      { workPackageId: t.A, readers: [{ id: t.party, name: "BE Exemple" }] },
    ]);
    expect(await linked(t.owner.db, result.documentId)).toEqual([t.B]);
    // Not read by the office until a person confirms.
    const seen = await t.office.db.from("document").select("id").eq("id", result.documentId);
    expect(seen.data).toEqual([]);
    // A confirmation holds only for the parties shown: none shown is not this office.
    const confirm = (parties: string[]) =>
      t.owner.db.rpc("link_document_work_package", {
        p_document_id: result.documentId,
        p_work_package_id: t.A,
        p_confirm_external: true,
        p_confirmed_parties: parties,
      });
    expect((await confirm([])).error?.code).toBe("AR032");
    expect(await linked(t.owner.db, result.documentId)).toEqual([t.B]);
    await ok(confirm([t.party]));
    expect((await linked(t.owner.db, result.documentId)).sort()).toEqual([t.A, t.B].sort());
  });

  it("links on a second import of the same bytes what the first left unlinked", async () => {
    const t = await projectWithOffice();
    const first = await importSpecificationFile(t.owner.db, t.projectId, file(CCTP_NUMBERED.file), {
      kind: "cctp",
    });
    if (!first.ok) throw new Error(first.error);
    const again = await importSpecificationFile(t.owner.db, t.projectId, file(CCTP_NUMBERED.file), {
      kind: "cctp",
      workPackageIds: [t.A, t.B],
    });
    if (!again.ok) throw new Error(again.error);
    expect(again).toMatchObject({ duplicate: true, documentId: first.documentId });
    expect(again.pendingLinks.map((l) => l.workPackageId)).toEqual([t.A]);
    expect(await linked(t.owner.db, first.documentId)).toEqual([t.B]);
  });

  it("links a piece the office would not read without asking (a CCAP)", async () => {
    const t = await projectWithOffice();
    const result = await importSpecificationFile(
      t.owner.db,
      t.projectId,
      file(CCAP_DOCX.file, DOCX),
      {
        kind: "ccap",
        workPackageIds: [t.A],
      },
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.pendingLinks).toEqual([]);
    expect(await linked(t.owner.db, result.documentId)).toEqual([t.A]);
  });

  it("imports a change order into that package without failing", async () => {
    const t = await projectWithOffice();
    const result = await importChangeOrderFile(
      t.owner.db,
      t.projectId,
      file(CHANGE_ORDER_DOCX.file, DOCX),
      { number: "FM-01", workPackageIds: [t.A] },
    );
    if (!result.ok) throw new Error(result.error);
    // A design office does not read change orders by default: linked without asking.
    expect(result.pendingLinks).toEqual([]);
    expect(await linked(t.owner.db, result.documentId)).toEqual([t.A]);
  });

  it("still refuses work packages to a role that may not link them, before storing anything", async () => {
    const t = await projectWithOffice();
    const result = await importSpecificationFile(
      t.producer.db,
      t.projectId,
      file(CCTP_NUMBERED.file),
      { kind: "cctp", workPackageIds: [t.B] },
    );
    expect(result).toEqual({ ok: false, error: "forbidden" });
    const documents = await must(
      t.owner.db.from("document").select("id").eq("project_id", t.projectId),
    );
    expect(documents).toEqual([]);
  });
});

// Bug 3 of the same audit: the office read its CCTP as out of the contract baseline.
describe("the contract baseline as a design office reads it", () => {
  it("shows its pieces in force, and nothing of the pieces it does not read", async () => {
    const t = await projectWithOffice();
    const cctp = await importSpecificationFile(t.owner.db, t.projectId, file(CCTP_NUMBERED.file), {
      kind: "cctp",
      workPackageIds: [t.B],
    });
    const ccap = await importSpecificationFile(
      t.owner.db,
      t.projectId,
      file(CCAP_DOCX.file, DOCX),
      { kind: "ccap", workPackageIds: [t.A] },
    );
    if (!cctp.ok || !ccap.ok) throw new Error("import refused");
    const inForce = async () =>
      (await must(t.office.db.rpc("baseline_in_force", { p_project_id: t.projectId }))).map(
        (r) => r.document_id,
      );
    // Package B is not the office's: nothing.
    expect(await inForce()).toEqual([]);
    await ok(
      t.owner.db.rpc("link_document_work_package", {
        p_document_id: cctp.documentId,
        p_work_package_id: t.A,
        p_confirm_external: true,
      }),
    );
    // Its CCTP is in force for it, as for us; the CCAP of its package stays unread.
    expect(await inForce()).toEqual([cctp.documentId]);
    // D5 holds: no baseline row, no effective date, no past state for an external account.
    for (const table of ["baseline_entry", "change_order_status_entry"] as const)
      expect(await must(t.office.db.from(table).select("id"))).toEqual([]);
    const rows = await must(
      t.office.db.rpc("baseline_in_force", {
        p_project_id: t.projectId,
        p_recorded_at: "2001-01-01T00:00:00Z",
      }),
    );
    expect(rows).toEqual([
      { document_id: cctp.documentId, piece_kind: "cctp", effective_on: null, entry_id: null },
    ]);
    // Date-blind: a piece effective later stays listed, so that no date shows the day it flips.
    await ok(
      t.owner.db.rpc("record_baseline_entry", {
        p_document_id: cctp.documentId,
        p_in_baseline: true,
        p_effective_on: "2099-01-01",
      }),
    );
    expect(await inForce()).toEqual([cctp.documentId]);
    // Withdrawn from the baseline, it is no longer listed.
    await ok(
      t.owner.db.rpc("record_baseline_entry", {
        p_document_id: cctp.documentId,
        p_in_baseline: false,
        p_effective_on: "2099-01-01",
        p_reason: "Remplacé",
      }),
    );
    expect(await inForce()).toEqual([]);
    const ours = (await must(t.owner.db.rpc("baseline_in_force", { p_project_id: t.projectId })))
      .map((r) => r.document_id)
      .sort();
    // Ours, at today: the CCTP now withdrawn, the CCAP in force.
    expect(ours).toEqual([ccap.documentId]);
  });
});

// Re-verification of main after the fixes: the confirmation lived only in the page, so a reload
// before answering left the piece with no package and no reminder. The request is recorded.
describe("pending links as recorded", () => {
  const pendingOf = async (db: Db, projectId: string) =>
    (await must(db.rpc("pending_links", { p_project_id: projectId }))).map((r) => [
      r.file_name,
      r.work_package_id,
    ]);

  it("lists what an import left waiting until a person links it or leaves it unlinked", async () => {
    const t = await projectWithOffice();
    const cctp = await importSpecificationFile(t.owner.db, t.projectId, file(CCTP_NUMBERED.file), {
      kind: "cctp",
      workPackageIds: [t.A, t.B],
    });
    // A second technical piece: the office reads it once linked (a CCAP it would not read).
    const ccap = await importSpecificationFile(
      t.owner.db,
      t.projectId,
      file("cctp-plain.docx", DOCX),
      { kind: "cctp", workPackageIds: [t.A] },
    );
    if (!cctp.ok || !ccap.ok) throw new Error("import refused");
    expect(await pendingOf(t.owner.db, t.projectId)).toEqual([
      [CCTP_NUMBERED.file, t.A],
      ["cctp-plain.docx", t.A],
    ]);
    // The same file again: still one pending link, not two.
    await importSpecificationFile(t.owner.db, t.projectId, file(CCTP_NUMBERED.file), {
      kind: "cctp",
      workPackageIds: [t.A, t.B],
    });
    expect(await pendingOf(t.owner.db, t.projectId)).toHaveLength(2);
    // The office, and a member who is not of our accounts with full access, read none of it.
    expect(await pendingOf(t.office.db, t.projectId)).toEqual([]);
    expect(await must(t.office.db.from("link_request").select("id"))).toEqual([]);
    // Linked after confirmation: no longer pending.
    await ok(
      t.owner.db.rpc("link_document_work_package", {
        p_document_id: cctp.documentId,
        p_work_package_id: t.A,
        p_confirm_external: true,
      }),
    );
    // Left unlinked by a person: no longer pending either.
    await ok(
      t.owner.db.rpc("record_link_request", {
        p_document_id: ccap.documentId,
        p_work_package_id: t.A,
        p_action: "left_unlinked",
      }),
    );
    expect(await pendingOf(t.owner.db, t.projectId)).toEqual([]);
    expect(await linked(t.owner.db, ccap.documentId)).toEqual([]);
  });

  it("is recorded only by those who may link, and never rewritten", async () => {
    const t = await projectWithOffice();
    const cctp = await importSpecificationFile(t.owner.db, t.projectId, file(CCTP_NUMBERED.file), {
      kind: "cctp",
      workPackageIds: [t.A],
    });
    if (!cctp.ok) throw new Error("import refused");
    for (const db of [t.producer.db, t.office.db]) {
      const refused = await db.rpc("record_link_request", {
        p_document_id: cctp.documentId,
        p_work_package_id: t.A,
        p_action: "left_unlinked",
      });
      expect(refused.error).not.toBeNull();
    }
    const direct = await t.owner.db.from("link_request").insert({
      project_id: t.projectId,
      document_id: cctp.documentId,
      work_package_id: t.A,
      action: "left_unlinked",
    });
    expect(direct.error).not.toBeNull();
    const invalid = await t.owner.db.rpc("record_link_request", {
      p_document_id: cctp.documentId,
      p_work_package_id: t.A,
      p_action: "linked",
    });
    expect(invalid.error).not.toBeNull();
    const update = await t.owner.db
      .from("link_request")
      .update({ action: "left_unlinked" })
      .eq("document_id", cctp.documentId)
      .select("id");
    expect(update.data ?? []).toEqual([]);
    expect(await pendingOf(t.owner.db, t.projectId)).toEqual([[CCTP_NUMBERED.file, t.A]]);
  });
});

describe("pending links within the access model", () => {
  it("shows a limited contributor the pending links of its packages, the office none, and lets it decide none", async () => {
    const t = await accessProject();
    // Package A is held by the external party X: the piece waits for a confirmation.
    const cctp = await importSpecificationFile(t.owner.db, t.projectId, file(CCTP_NUMBERED.file), {
      kind: "cctp",
      workPackageIds: [t.wp.A],
    });
    if (!cctp.ok) throw new Error(cctp.error);
    expect(cctp.pendingLinks.map((l) => l.workPackageId)).toEqual([t.wp.A]);
    const pending = async (db: Db) =>
      (await must(db.rpc("pending_links", { p_project_id: t.projectId }))).map(
        (r) => r.document_id,
      );
    expect(await pending(t.limited.db)).toEqual([cctp.documentId]);
    expect(await pending(t.do1.db)).toEqual([]);
    expect(await pending(t.do2.db)).toEqual([]);
    // The same request again returns the same row: no duplicate, no new audit event.
    const again = await must(
      t.owner.db.rpc("record_link_request", {
        p_document_id: cctp.documentId,
        p_work_package_id: t.wp.A,
        p_action: "requested",
      }),
    );
    const rows = await must(
      t.owner.db.from("link_request").select("id").eq("document_id", cctp.documentId),
    );
    expect(rows.map((r) => r.id)).toEqual([again]);
    // A limited contributor sees the pending links of its packages and decides none: leaving a
    // piece unlinked is a lead's decision, and a lead reads every work package.
    const refused = await t.limited.db.rpc("record_link_request", {
      p_document_id: cctp.documentId,
      p_work_package_id: t.wp.A,
      p_action: "left_unlinked",
    });
    expect(refused.error?.code).toBe("42501");
    expect(await pending(t.limited.db)).toEqual([cctp.documentId]);
    await ok(
      t.owner.db.rpc("record_link_request", {
        p_document_id: cctp.documentId,
        p_work_package_id: t.wp.A,
        p_action: "left_unlinked",
      }),
    );
    expect(await pending(t.owner.db)).toEqual([]);
    // Nothing to leave unlinked on a pair never requested.
    const never = await t.owner.db.rpc("record_link_request", {
      p_document_id: cctp.documentId,
      p_work_package_id: t.wp.B,
      p_action: "left_unlinked",
    });
    expect(never.error?.code).toBe("22023");
  });

  it("refuses, before storing anything, a work package of another project", async () => {
    const t = await projectWithOffice();
    const other = await projectWithOffice();
    const result = await importSpecificationFile(
      t.owner.db,
      t.projectId,
      file(CCTP_NUMBERED.file),
      {
        kind: "cctp",
        workPackageIds: [other.A],
      },
    );
    expect(result).toEqual({ ok: false, error: "forbidden" });
    expect(
      await must(t.owner.db.from("document").select("id").eq("project_id", t.projectId)),
    ).toEqual([]);
  });
});
