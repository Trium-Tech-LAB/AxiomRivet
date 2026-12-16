// An in-house design office records its index with its file (R12, R15; maintainer 2026-12-06):
// everything that can refuse the file is checked before the index is recorded, so a refused file
// never leaves a recorded index without it (review of PR 50).
import { beforeAll, describe, expect, it } from "vitest";
import { importExecutionFile, recordIndexWithFile } from "@/lib/execution/import.server";
import { outcome } from "@/lib/workflow/workflow";
import { fixtureBytes } from "./deposit-setup";
import type { Db } from "./helpers";
import { event, must, newEntry, registerTeam, stateOf } from "./register-setup";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const note = {
  name: "note-calcul-be.docx",
  type: DOCX,
  bytes: fixtureBytes("note-calcul-be.docx"),
};

const draft = (db: Db, projectId: string, entryId: string, file: typeof note, index = "A") =>
  recordIndexWithFile(db, projectId, file, { entryId, index }, async () =>
    outcome((await event(db, entryId, "drafted", { index })).error),
  );

const documentsOf = (db: Db, entryId: string) =>
  must(db.from("document").select("id, index_label, type").eq("register_entry_id", entryId));

describe("an index recorded with its file", () => {
  // One team for the file: each test works on its own entries.
  let t: Awaited<ReturnType<typeof registerTeam>>;
  beforeAll(async () => {
    t = await registerTeam();
  });

  it("records the index and imports its file as the index's execution document", async () => {
    const entryId = await newEntry(t.owner.db, t.projectId, "NDC-01", { kind: "calculation_note" });
    await expect(draft(t.owner.db, t.projectId, entryId, note)).resolves.toEqual({ ok: true });
    expect(await stateOf(t.owner.db, entryId)).toMatchObject({ step: "verification" });
    expect(await documentsOf(t.owner.db, entryId)).toEqual([
      expect.objectContaining({ index_label: "A", type: "execution_document" }),
    ]);
  });

  it("records nothing when the file cannot be read", async () => {
    const entryId = await newEntry(t.owner.db, t.projectId, "NDC-02", { kind: "calculation_note" });
    const scan = { name: "scan.pdf", type: "application/pdf", bytes: fixtureBytes("scan.pdf") };
    const refused = await draft(t.owner.db, t.projectId, entryId, scan);
    expect(refused.ok).toBe(false);
    expect(await stateOf(t.owner.db, entryId)).toMatchObject({ step: "drafting" });
    expect(await documentsOf(t.owner.db, entryId)).toEqual([]);
  });

  it("records nothing when the same bytes are another index's document", async () => {
    const first = await newEntry(t.owner.db, t.projectId, "NDC-03", { kind: "calculation_note" });
    const second = await newEntry(t.owner.db, t.projectId, "NDC-04", { kind: "calculation_note" });
    await must(event(t.owner.db, first, "drafted", { index: "A" }));
    const imported = await importExecutionFile(t.owner.db, t.projectId, note, {
      entryId: first,
      index: "A",
    });
    expect(imported.ok).toBe(true);
    await expect(draft(t.owner.db, t.projectId, second, note)).resolves.toEqual({
      ok: false,
      error: "depositSameAsEarlier",
    });
    expect(await stateOf(t.owner.db, second)).toMatchObject({ step: "drafting" });
  });

  it("records nothing for an account that may not import", async () => {
    const entryId = await newEntry(t.owner.db, t.projectId, "NDC-05", { kind: "calculation_note" });
    // An approver is no producer: it imports no file and records no index.
    await expect(draft(t.approver.db, t.projectId, entryId, note)).resolves.toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await stateOf(t.owner.db, entryId)).toMatchObject({ step: "drafting" });
  });

  it("reports the recording's refusal without importing the file", async () => {
    const entryId = await newEntry(t.owner.db, t.projectId, "NDC-06", { kind: "calculation_note" });
    await must(event(t.owner.db, entryId, "drafted", { index: "A" }));
    // The entry already awaits verification: a second drafting is refused, nothing is imported.
    const refused = await draft(t.owner.db, t.projectId, entryId, note, "B");
    expect(refused.ok).toBe(false);
    expect(await documentsOf(t.owner.db, entryId)).toEqual([]);
  });

  it("never verifies a note index recorded without its file, and verifies another kind", async () => {
    // Maintainer, 2026-12-07 ("Exiger le fichier"): nothing read, nothing verified.
    const noteId = await newEntry(t.owner.db, t.projectId, "NDC-07", { kind: "calculation_note" });
    await must(event(t.owner.db, noteId, "drafted", { index: "A" }));
    const refused = await event(t.checker.db, noteId, "verified");
    expect(refused.error?.code).toBe("AR070");
    expect(refused.error?.message).toContain("no file read");
    expect(await stateOf(t.owner.db, noteId)).toMatchObject({ step: "verification" });
    const drawingId = await newEntry(t.owner.db, t.projectId, "PLN-07", { kind: "drawing" });
    await must(event(t.owner.db, drawingId, "drafted", { index: "A" }));
    expect((await event(t.checker.db, drawingId, "verified")).error).toBeNull();
  });
});
