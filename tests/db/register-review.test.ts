import { describe, expect, it } from "vitest";
import { saveMapping } from "@/lib/comments/mapping.server";
import { newUser, ownerSql, serviceClient, storedAt } from "./helpers";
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
    const entryId = await newEntry(t.owner.db, t.projectId, "REV-001", { kind: "drawing" });
    expect((await event(t.owner.db, entryId, "drafted", { index: "A" })).error).toBeNull();
    expect((await event(t.checker.db, entryId, "verified")).error).toBeNull();
    const early = await t.owner.db.rpc("import_review_return", {
      p_project_id: t.projectId,
      p_file_name: "early.xlsx",
      ...storedAt(t.projectId),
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
    // Without its code the return does not end the cycle (audit lot 4, J9).
    expect((await stateOf(t.owner.db, entryId)).step).toBe("code");
  });

  it("waits for the code of a return imported without one, entered by a person", async () => {
    const t = await registerTeam();
    const code = (db: typeof t.owner.db, entry: string, value: string) =>
      db.rpc("record_return_code", { p_entry_id: entry, p_code: value });
    await must(
      t.owner.db
        .from("review_code_meaning")
        .insert({ project_id: t.projectId, code: "VSO", meaning: "accepted" })
        .select("id"),
    );
    const entryId = await newEntry(t.owner.db, t.projectId, "REV-020", { kind: "drawing" });
    await deposit(t, entryId, "A");
    // Before the return, the entry does not wait for a code.
    expect((await code(t.owner.db, entryId, "VSO")).error?.code).toBe(WRONG_STEP);
    await importReturn(t.owner.db, t.projectId, "REV-020", "A", null, []);
    let s = await stateOf(t.owner.db, entryId);
    expect([s.step, s.holder, s.derived_status, s.derived_reason]).toEqual([
      "code",
      "us",
      "in_progress",
      "no_code",
    ]);
    // An approver does not import a client's return, an outsider reads nothing of the project.
    expect((await code(t.approver.db, entryId, "VSO")).error?.code).toBe(PERMISSION_DENIED);
    expect((await code(t.outsider.db, entryId, "VSO")).error?.code).toBe(PERMISSION_DENIED);
    expect((await code(t.owner.db, entryId, "  ")).error?.code).toBe("22023");
    // A code the project does not map is kept, and the entry still waits.
    expect((await code(t.owner.db, entryId, "ZZ")).error).toBeNull();
    s = await stateOf(t.owner.db, entryId);
    expect([s.step, s.latest_code, s.derived_reason]).toEqual(["code", "ZZ", "code_not_mapped"]);
    const entered = await code(t.owner.db, entryId, " VSO ");
    expect(entered.error).toBeNull();
    s = await stateOf(t.owner.db, entryId);
    expect([s.step, s.holder, s.derived_status, s.latest_code]).toEqual([
      "done",
      null,
      "validated",
      "VSO",
    ]);
    // Once read as accepted, the cycle is ended and no code is entered any more.
    expect((await code(t.owner.db, entryId, "ZZ")).error?.code).toBe(WRONG_STEP);
    // The import's own row is untouched, each entry of a code is a row nobody rewrites.
    const rows = await must(
      t.owner.db
        .from("review_return_code")
        .select("id, return_id, code, author_id, review_return(review_code)")
        .eq("project_id", t.projectId)
        .order("seq"),
    );
    expect(rows.map((r) => [r.code, r.author_id, r.review_return?.review_code])).toEqual([
      ["ZZ", t.owner.userId, null],
      ["VSO", t.owner.userId, null],
    ]);
    expect(
      (
        await t.owner.db
          .from("review_return_code")
          .update({ code: "X" })
          .eq("project_id", t.projectId)
          .select("id")
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
    expect(
      (
        await t.owner.db.from("review_return_code").insert({
          project_id: t.projectId,
          return_id: rows.map((r) => r.return_id)[0] ?? "",
          code: "X",
          author_id: t.owner.userId,
        })
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
    expect(await must(t.outsider.db.from("review_return_code").select("id"))).toEqual([]);
    const audited = await must(
      serviceClient()
        .from("audit_event")
        .select("row_id")
        .eq("project_id", t.projectId)
        .eq("table_name", "review_return_code"),
    );
    expect(audited.map((a) => a.row_id).sort()).toEqual(rows.map((r) => r.id).sort());

    // Expert review of the lot: a producer imports a client's return and enters the code of one
    // that came without, but over a code the import carried and the project does not map, only
    // who maps the codes of the project enters another.
    const producer = await newUser();
    await must(
      t.owner.db.rpc("grant_role", {
        p_project_id: t.projectId,
        p_email: producer.email,
        p_role: "producer",
      }),
    );
    const without = await newEntry(t.owner.db, t.projectId, "REV-021", { kind: "drawing" });
    const unmapped = await newEntry(t.owner.db, t.projectId, "REV-022", { kind: "drawing" });
    for (const id of [without, unmapped]) await deposit(t, id, "A");
    await importReturn(t.owner.db, t.projectId, "REV-021", "A", null, []);
    await importReturn(t.owner.db, t.projectId, "REV-022", "A", "OBS", []);
    expect((await stateOf(t.owner.db, unmapped)).derived_reason).toBe("code_not_mapped");
    expect((await code(producer.db, without, "VSO")).error).toBeNull();
    expect((await code(producer.db, unmapped, "VSO")).error?.code).toBe(PERMISSION_DENIED);
    expect((await stateOf(t.owner.db, unmapped)).step).toBe("code");
    expect((await code(t.owner.db, unmapped, "VSO")).error).toBeNull();
    expect((await stateOf(t.owner.db, unmapped)).step).toBe("done");
  });

  it("counts the cycle a code entered by a person calls for", async () => {
    const t = await registerTeam();
    await must(
      t.owner.db
        .from("review_code_meaning")
        .insert({ project_id: t.projectId, code: "VAR", meaning: "resubmit" })
        .select("id"),
    );
    const entryId = await newEntry(t.owner.db, t.projectId, "REV-025", { kind: "drawing" });
    await deposit(t, entryId, "A");
    await importReturn(t.owner.db, t.projectId, "REV-025", "A", null, []);
    const cycles = () =>
      ownerSql(`select value from public.duration_observation_rows('${t.projectId}', current_date)
        where duration = 'review_cycles' and source_id = '${entryId}'`).trim();
    // One index deposited, and nothing read of its return yet.
    expect(cycles()).toBe("1");
    await must(t.owner.db.rpc("record_return_code", { p_entry_id: entryId, p_code: "VAR" }));
    // The entered code reads as "to resubmit": one more index is to come.
    expect(cycles()).toBe("2");
  });

  it("records a deposit and a visa in the audit trail", async () => {
    const t = await registerTeam();
    const entryId = await newEntry(t.owner.db, t.projectId, "REV-002", { kind: "drawing" });
    await deposit(t, entryId, "A");
    const submission = await must(
      t.owner.db.from("submission").select("id").eq("document_code", "REV-002").single(),
    );
    await importReturn(t.owner.db, t.projectId, "REV-002", "A", null, []);
    const visa = await must(
      t.owner.db.from("review_return").select("id").eq("submission_id", submission.id).single(),
    );
    const audited = await must(
      serviceClient()
        .from("audit_event")
        .select("table_name, row_id, actor_id")
        .eq("project_id", t.projectId)
        .in("table_name", ["submission", "review_return"]),
    );
    expect(audited).toEqual(
      expect.arrayContaining([
        { table_name: "submission", row_id: submission.id, actor_id: t.owner.userId },
        { table_name: "review_return", row_id: visa.id, actor_id: t.owner.userId },
      ]),
    );
  });

  it("lets only the roles that import returns save a review sheet mapping, and only a usable one", async () => {
    const t = await registerTeam();
    const mapping = (columns: object, created_by?: string) => ({
      project_id: t.projectId,
      sheet: "Visa",
      columns: columns as never,
      ...(created_by ? { created_by } : {}),
    });
    const good = { comment: { column: "C", header: "Remarque" } };
    expect(
      (await t.approver.db.from("review_sheet_mapping").insert(mapping(good))).error?.code,
    ).toBe(PERMISSION_DENIED);
    expect(
      (await t.owner.db.from("review_sheet_mapping").insert(mapping(good, t.checker.userId))).error
        ?.code,
    ).toBe(PERMISSION_DENIED);
    for (const bad of [
      { comment: { column: "C", header: " " } },
      { comment: { column: "C" } },
      { comment: { column: "C", header: "Remarque" }, author: { column: "C", header: "Remarque" } },
    ])
      expect((await t.owner.db.from("review_sheet_mapping").insert(mapping(bad))).error?.code).toBe(
        CHECK_VIOLATION,
      );
    expect((await t.owner.db.from("review_sheet_mapping").insert(mapping(good))).error).toBeNull();
    // The import skips a layout the database would refuse instead of failing after its writes.
    await saveMapping(
      t.owner.db,
      t.projectId,
      { name: "Visa", headerRow: 1, columns: [{ letter: "D", header: "Remarque" }] },
      { sheet: "Visa", mapping: { comment: "D", author: "D" }, codeCell: null },
    );
    const saved = await must(
      t.owner.db.from("review_sheet_mapping").select("id").eq("project_id", t.projectId),
    );
    expect(saved).toHaveLength(1);
  });

  it("holds an unmapped review code with us instead of ending the cycle", async () => {
    const t = await registerTeam();
    const entryId = await newEntry(t.owner.db, t.projectId, "REV-004", { kind: "drawing" });
    await deposit(t, entryId, "A");
    await importReturn(t.owner.db, t.projectId, "REV-004", "A", "XYZ", []);
    let s = await stateOf(t.owner.db, entryId);
    expect([s.step, s.holder, s.derived_reason]).toEqual(["code", "us", "code_not_mapped"]);
    await must(
      t.owner.db
        .from("review_code_meaning")
        .insert({ project_id: t.projectId, code: "XYZ", meaning: "accepted" })
        .select("id"),
    );
    s = await stateOf(t.owner.db, entryId);
    expect([s.step, s.holder]).toEqual(["done", null]);
  });

  it("keeps the checker of any draft of an index from approving it", async () => {
    const t = await registerTeam();
    await grant(t, t.checker.email, "approver");
    await grant(t, t.outsider.email, "checker");
    const entryId = await newEntry(t.owner.db, t.projectId, "REV-005", { kind: "drawing" });
    expect((await event(t.owner.db, entryId, "drafted", { index: "A" })).error).toBeNull();
    expect((await event(t.checker.db, entryId, "verified")).error).toBeNull();
    expect(
      (await event(t.approver.db, entryId, "approval_returned", { reason: "Hypothèses" })).error,
    ).toBeNull();
    // Redrafted under the same name and verified by someone else.
    expect((await event(t.owner.db, entryId, "drafted", { index: "A" })).error).toBeNull();
    expect((await event(t.outsider.db, entryId, "verified")).error).toBeNull();
    expect((await event(t.checker.db, entryId, "approved")).error?.code).toBe(SEPARATION);
    expect((await event(t.approver.db, entryId, "approved")).error).toBeNull();
  });

  it("never brings back an abandoned index after a later one was deposited", async () => {
    const t = await registerTeam();
    const entryId = await newEntry(t.owner.db, t.projectId, "REV-006", { kind: "drawing" });
    expect((await event(t.owner.db, entryId, "drafted", { index: "A" })).error).toBeNull();
    expect(
      (await event(t.checker.db, entryId, "verification_returned", { reason: "Abandonné" })).error,
    ).toBeNull();
    await deposit(t, entryId, "B");
    await rework(t, await importReturn(t.owner.db, t.projectId, "REV-006", "B", null, ["Revoir."]));
    expect((await event(t.owner.db, entryId, "drafted", { index: "A" })).error?.code).toBe(
      WRONG_STEP,
    );
    expect((await event(t.owner.db, entryId, "drafted", { index: "C" })).error).toBeNull();
  });

  it("dates a deposit between its approval and today in Paris", async () => {
    const t = await registerTeam();
    const entryId = await newEntry(t.owner.db, t.projectId, "REV-007", { kind: "drawing" });
    for (const [db, kind] of [
      [t.owner.db, "drafted"],
      [t.checker.db, "verified"],
      [t.approver.db, "approved"],
    ] as const)
      expect((await event(db, entryId, kind, { index: "A" })).error).toBeNull();
    const day = (offset: number) =>
      new Date(Date.parse(TODAY) + offset * 86_400_000).toISOString().slice(0, 10);
    expect((await event(t.owner.db, entryId, "deposited", { on: day(-2) })).error).not.toBeNull();
    expect((await event(t.owner.db, entryId, "deposited", { on: day(1) })).error).not.toBeNull();
    expect((await event(t.owner.db, entryId, "deposited", { on: TODAY })).error).toBeNull();
  });

  it("gives one refusal for unknown and foreign remarks", async () => {
    const t = await registerTeam();
    const other = await registerTeam();
    const entryId = await newEntry(other.owner.db, other.projectId, "REV-008", { kind: "drawing" });
    await deposit(other, entryId, "A");
    const doc = await importReturn(other.owner.db, other.projectId, "REV-008", "A", null, ["X."]);
    const foreign = (
      await must(other.owner.db.from("comment").select("id").eq("document_id", doc))
    ).map((c) => c.id);
    const refusal = async (ids: string[]) => {
      const { error } = await t.owner.db.rpc("sort_remarks", {
        p_comment_ids: ids,
        p_action: "rework",
      });
      return [error?.code, error?.message];
    };
    const unknown = await refusal([crypto.randomUUID()]);
    expect(unknown[0]).toBe(PERMISSION_DENIED);
    expect(await refusal(foreign)).toEqual(unknown);
  });
});
