import { describe, expect, it } from "vitest";
import { serviceClient } from "./helpers";
import {
  deposit,
  event,
  importReturn,
  must,
  newEntry,
  registerTeam,
  stateOf,
  TODAY,
} from "./register-setup";

const PERMISSION_DENIED = "42501";
const CHECK_VIOLATION = "23514";
const SEPARATION = "AR002";
const WRONG_STEP = "AR005";

type Team = Awaited<ReturnType<typeof registerTeam>>;

const grant = (t: Team, email: string, role: "checker" | "approver") =>
  must(t.owner.db.rpc("grant_role", { p_project_id: t.projectId, p_email: email, p_role: role }));

const rework = async (t: Team, documentId: string) => {
  const ids = (
    await must(t.owner.db.from("comment").select("id").eq("document_id", documentId))
  ).map((c) => c.id);
  await must(t.owner.db.rpc("sort_remarks", { p_comment_ids: ids, p_action: "rework" }));
};

describe("review of the register (R10)", () => {
  it("refuses a visa before the deposit of a drafted index, and leaves chains without entry free", async () => {
    const t = await registerTeam();
    const entryId = await newEntry(t.owner.db, t.projectId, "REV-001");
    expect((await event(t.owner.db, entryId, "drafted", { index: "A" })).error).toBeNull();
    expect((await event(t.checker.db, entryId, "verified")).error).toBeNull();
    const early = await t.owner.db.rpc("import_review_return", {
      p_project_id: t.projectId,
      p_file_name: "early.xlsx",
      p_sha256: "a".repeat(64),
      p_storage_path: `${t.projectId}/early`,
      p_source_entry_count: 0,
      p_skipped_entries: [],
      p_comments: [],
      p_document_code: "REV-001",
      p_revision: "A",
      p_type: "review_sheet",
    });
    expect(early.error?.code).toBe(WRONG_STEP);
    expect((await event(t.approver.db, entryId, "approved")).error).toBeNull();
    expect((await stateOf(t.owner.db, entryId)).step).toBe("deposit");
    // A revision the entry never drafted, and a code without entry, keep the v1 chains.
    await importReturn(t.owner.db, t.projectId, "REV-001", "Z", null, []);
    await importReturn(t.owner.db, t.projectId, "NO-ENTRY", "A", null, []);
    expect((await event(t.owner.db, entryId, "deposited", { on: TODAY })).error).toBeNull();
    await importReturn(t.owner.db, t.projectId, "REV-001", "A", null, []);
    expect((await stateOf(t.owner.db, entryId)).step).toBe("done");
  });
});
