import { beforeAll, describe, expect, it } from "vitest";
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
const SEPARATION = "AR002";
const WRONG_STEP = "AR005";

type Team = Awaited<ReturnType<typeof registerTeam>>;

const commentsOf = async (t: Team, documentId: string) =>
  (
    await must(
      t.owner.db.from("comment").select("id").eq("document_id", documentId).order("ordinal"),
    )
  ).map((c) => c.id);

const sortStates = async (t: Team, documentId: string) =>
  must(
    t.owner.db
      .from("remark_sort_state")
      .select("comment_id, action, proposed_action")
      .eq("document_id", documentId),
  );

describe("lifecycle of a deliverable, index by index", () => {
  let t: Team;
  beforeAll(async () => {
    t = await registerTeam();
  });

  it("derives holder, step and deposit date from the recorded rows through indices A and B", async () => {
    const code = "CVC-NDC-001";
    const entryId = await newEntry(t.owner.db, t.projectId, code, { kind: "drawing" });
    const seen: { step: string; holder: string | null; index: string | null }[] = [];
    const look = async () => {
      const s = await stateOf(t.owner.db, entryId);
      seen.push({ step: s.step ?? "", holder: s.holder, index: s.index_label });
      return s;
    };
    const ok = async (q: ReturnType<typeof event>) => {
      const { error } = await q;
      expect(error).toBeNull();
    };

    await look(); // drafting A: design office
    await ok(event(t.owner.db, entryId, "drafted", { index: "A" }));
    await look(); // verification: us
    await ok(event(t.checker.db, entryId, "verified"));
    await look(); // approval: us
    await ok(event(t.approver.db, entryId, "approved"));
    await look(); // deposit: us
    await ok(event(t.owner.db, entryId, "deposited", { on: TODAY }));
    const deposited = await look(); // visa: project manager
    expect(deposited.deposited_on).toBe(TODAY);
    const documentId = await importReturn(t.owner.db, t.projectId, code, "A", "VAO", [
      "Préciser le débit de la CTA 01.",
      "Reprendre la note de calcul des pertes de charge.",
    ]);
    await look(); // sort: us
    const [replyOnly, rework] = await commentsOf(t, documentId);
    await must(
      t.owner.db.rpc("sort_remarks", { p_comment_ids: [replyOnly ?? ""], p_action: "reply_only" }),
    );
    await must(
      t.owner.db.rpc("sort_remarks", { p_comment_ids: [rework ?? ""], p_action: "rework" }),
    );
    const next = await look(); // drafting B: design office
    expect(next.next_index).toBe(true);
    await ok(event(t.owner.db, entryId, "drafted", { index: "B" }));
    await look(); // verification of B: us

    const byStep = seen.filter((s) => s.step !== "deposit");
    expect(byStep.map((s) => s.holder)).toEqual([
      "design_office",
      "us",
      "us",
      "project_manager",
      "us",
      "design_office",
      "us",
    ]);
    expect(seen.map((s) => s.step)).toEqual([
      "drafting",
      "verification",
      "approval",
      "deposit",
      "visa",
      "sort",
      "drafting",
      "verification",
    ]);
    // Waiting for the deposit is ours too.
    expect(seen.find((s) => s.step === "deposit")?.holder).toBe("us");
    expect(seen.at(-1)?.index).toBe("B");
  });

  it("ends the cycle on a visa without remarks, once its code reads as accepted", async () => {
    const entryId = await newEntry(t.owner.db, t.projectId, "CVC-PLN-010", { kind: "drawing" });
    await deposit(t, entryId, "A");
    await importReturn(t.owner.db, t.projectId, "CVC-PLN-010", "A", null, []);
    // A return without its code waits for a person to enter it (audit lot 4, J9).
    let s = await stateOf(t.owner.db, entryId);
    expect([s.step, s.holder]).toEqual(["code", "us"]);
    await must(
      t.owner.db
        .from("review_code_meaning")
        .insert({ project_id: t.projectId, code: "PLN-OK", meaning: "accepted" })
        .select("id"),
    );
    await must(t.owner.db.rpc("record_return_code", { p_entry_id: entryId, p_code: "PLN-OK" }));
    s = await stateOf(t.owner.db, entryId);
    expect([s.step, s.holder]).toEqual(["done", null]);
  });

  it("refuses a deposit before approval, and an approval by the checker", async () => {
    const entryId = await newEntry(t.owner.db, t.projectId, "CVC-PLN-020", { kind: "drawing" });
    expect((await event(t.owner.db, entryId, "deposited", { on: TODAY })).error?.code).toBe(
      WRONG_STEP,
    );
    expect((await event(t.owner.db, entryId, "drafted", { index: "A" })).error).toBeNull();
    expect((await event(t.owner.db, entryId, "deposited", { on: TODAY })).error?.code).toBe(
      WRONG_STEP,
    );
    // Approval before verification is not the step.
    expect((await event(t.approver.db, entryId, "approved")).error?.code).toBe(WRONG_STEP);
    expect((await event(t.checker.db, entryId, "verified")).error).toBeNull();
    expect((await event(t.owner.db, entryId, "deposited", { on: TODAY })).error?.code).toBe(
      WRONG_STEP,
    );

    // A checker who also holds the approver role still does not approve what they verified.
    await must(
      t.owner.db.rpc("grant_role", {
        p_project_id: t.projectId,
        p_email: t.checker.email,
        p_role: "approver",
      }),
    );
    expect((await event(t.checker.db, entryId, "approved")).error?.code).toBe(SEPARATION);
    expect(
      (await event(t.checker.db, entryId, "approval_returned", { reason: "x" })).error?.code,
    ).toBe(SEPARATION);
    expect((await event(t.approver.db, entryId, "approved")).error).toBeNull();
    expect(
      (await event(t.owner.db, entryId, "deposited", { on: "2999-01-01" })).error,
    ).not.toBeNull();
    expect((await event(t.owner.db, entryId, "deposited", { on: TODAY })).error).toBeNull();
    // Deposited twice: no.
    expect((await event(t.owner.db, entryId, "deposited", { on: TODAY })).error?.code).toBe(
      WRONG_STEP,
    );
    // The deposit joined the revision chain of the code.
    const submissions = await must(
      t.owner.db.from("submission").select("revision").eq("document_code", "CVC-PLN-020"),
    );
    expect(submissions.map((s) => s.revision)).toEqual(["A"]);
  });

  it("gives each act to its role, and returns an index to the design office with a reason", async () => {
    const entryId = await newEntry(t.owner.db, t.projectId, "CVC-PLN-030", { kind: "drawing" });
    // Drafting is the producer's: an approver, who is no producer, does not draft.
    expect((await event(t.approver.db, entryId, "drafted", { index: "A" })).error?.code).toBe(
      PERMISSION_DENIED,
    );
    expect((await event(t.owner.db, entryId, "drafted", { index: "A" })).error).toBeNull();
    // The owner holds the checker role too, and drafted this index: it does not verify it.
    expect((await event(t.owner.db, entryId, "verified")).error?.code).toBe(SEPARATION);
    // Verifying is the checker's: an approver, who is no checker, does not verify.
    expect((await event(t.approver.db, entryId, "verified")).error?.code).toBe(PERMISSION_DENIED);
    expect((await event(t.checker.db, entryId, "verification_returned")).error).not.toBeNull();
    expect(
      (await event(t.checker.db, entryId, "verification_returned", { reason: "Hypothèses" })).error,
    ).toBeNull();
    expect((await stateOf(t.owner.db, entryId)).holder).toBe("design_office");
    // The corrected index comes back under the same name: it never left the house.
    expect((await event(t.owner.db, entryId, "drafted", { index: "A" })).error).toBeNull();
    expect((await stateOf(t.owner.db, entryId)).step).toBe("verification");
    expect((await event(t.outsider.db, entryId, "verified")).error?.code).toBe(PERMISSION_DENIED);
  });

  it("never reuses the name of a deposited index", async () => {
    const entryId = await newEntry(t.owner.db, t.projectId, "CVC-PLN-040", { kind: "drawing" });
    await deposit(t, entryId, "A");
    const documentId = await importReturn(t.owner.db, t.projectId, "CVC-PLN-040", "A", "REF", [
      "Reprendre.",
    ]);
    await must(
      t.owner.db.rpc("sort_remarks", {
        p_comment_ids: await commentsOf(t, documentId),
        p_action: "rework",
      }),
    );
    expect((await event(t.owner.db, entryId, "drafted", { index: "A" })).error?.code).toBe(
      WRONG_STEP,
    );
    expect((await event(t.owner.db, entryId, "drafted", { index: "B" })).error).toBeNull();
  });
});

describe("rows that record decisions", () => {
  let t: Team;
  let entryId: string;
  beforeAll(async () => {
    t = await registerTeam();
    entryId = await newEntry(t.owner.db, t.projectId, "CVC-INS-001", { kind: "drawing" });
    await deposit(t, entryId, "A");
    const documentId = await importReturn(t.owner.db, t.projectId, "CVC-INS-001", "A", "VAO", [
      "Une remarque.",
    ]);
    await must(
      t.owner.db.rpc("sort_remarks", {
        p_comment_ids: await commentsOf(t, documentId),
        p_action: "reply_only",
      }),
    );
    await must(
      t.owner.db
        .from("review_code_meaning")
        .insert({ project_id: t.projectId, code: "VAO", meaning: "accepted" })
        .select("id"),
    );
    await must(
      t.owner.db
        .from("register_pin")
        .insert({ project_id: t.projectId, entry_id: entryId, position: 1, reason: "Urgent" })
        .select("id"),
    );
    await must(
      t.owner.db
        .from("register_status_record")
        .insert({
          project_id: t.projectId,
          entry_id: entryId,
          status: "validated",
          reason: "Validé en réunion",
        })
        .select("id"),
    );
  });

  const tables = [
    "register_entry",
    "register_index_event",
    "remark_sort",
    "review_code_meaning",
    "register_pin",
    "register_status_record",
  ] as const;

  it("are insert-only, even for the service role", async () => {
    const service = serviceClient();
    for (const table of tables) {
      const update = await service
        .from(table)
        .update({ created_at: new Date().toISOString() } as never)
        .eq("project_id", t.projectId);
      expect(update.error, table).not.toBeNull();
      const remove = await service.from(table).delete().eq("project_id", t.projectId);
      expect(remove.error, table).not.toBeNull();
      const left = await service.from(table).select("id").eq("project_id", t.projectId);
      expect(left.data?.length, table).toBeGreaterThan(0);
    }
  });

  it("has no typed holder or step: the lifecycle is written only through its checks", async () => {
    const row = {
      project_id: t.projectId,
      entry_id: entryId,
      index_label: "Z",
      kind: "deposited" as const,
      occurred_on: "2025-11-02",
      author_id: t.owner.userId,
    };
    expect((await t.owner.db.from("register_index_event").insert(row)).error).not.toBeNull();
    expect((await serviceClient().from("register_index_event").insert(row)).error).not.toBeNull();
    const columns = Object.keys(await stateOf(t.owner.db, entryId));
    expect(columns).toEqual(expect.arrayContaining(["holder", "step"]));
    const entry = await must(
      t.owner.db.from("register_entry").select("*").eq("id", entryId).single(),
    );
    expect(Object.keys(entry)).not.toContain("holder");
    expect(Object.keys(entry)).not.toContain("step");
  });

  it("are read by members only, and written by the roles that hold them", async () => {
    for (const table of [...tables, "register_entry_state", "remark_sort_state"] as const) {
      const read = await t.outsider.db
        .from(table as "register_pin")
        .select("project_id")
        .eq("project_id", t.projectId);
      expect(read.data, table).toEqual([]);
      const member = await t.checker.db
        .from(table as "register_pin")
        .select("project_id")
        .eq("project_id", t.projectId);
      expect(member.data?.length, table).toBeGreaterThan(0);
    }
    const insertEntry = (db: typeof t.owner.db) =>
      db
        .from("register_entry")
        .insert({ project_id: t.projectId, code: `X-${Math.random()}`, title: "X", kind: "other" });
    expect((await insertEntry(t.outsider.db)).error?.code).toBe(PERMISSION_DENIED);
    // An approver, who is no producer and no lead, writes none of them.
    expect((await insertEntry(t.approver.db)).error?.code).toBe(PERMISSION_DENIED);
    expect(
      (
        await t.approver.db
          .from("review_code_meaning")
          .insert({ project_id: t.projectId, code: "X", meaning: "accepted" })
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
    expect(
      (
        await t.owner.db.from("register_pin").insert({
          project_id: t.projectId,
          entry_id: entryId,
          position: 2,
          reason: "Signed by someone else",
          created_by: t.checker.userId,
        })
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
  });
});

describe("the sort of remarks at intake", () => {
  let t: Team;
  let documentId: string;
  let ids: string[];
  beforeAll(async () => {
    t = await registerTeam();
    const entryId = await newEntry(t.owner.db, t.projectId, "CVC-TRI-001", { kind: "drawing" });
    await deposit(t, entryId, "A");
    documentId = await importReturn(t.owner.db, t.projectId, "CVC-TRI-001", "A", "VAO", [
      "Remarque un.",
      "Remarque deux.",
      "Remarque trois.",
    ]);
    ids = await commentsOf(t, documentId);
  });

  it("gives every remark of an imported return reply_only, rework or to_sort", async () => {
    const states = await sortStates(t, documentId);
    expect(states).toHaveLength(3);
    expect(states.every((s) => s.action === "to_sort")).toBe(true);
    expect(
      (
        await stateOf(
          t.owner.db,
          (
            await must(
              t.owner.db.from("register_entry").select("id").eq("code", "CVC-TRI-001").single(),
            )
          ).id,
        )
      ).to_sort,
    ).toBe(3);
  });

  it("never sets an action from a proposal without a person's confirmation", async () => {
    const service = serviceClient();
    await must(
      service
        .from("remark_sort")
        .insert(
          ids.map((comment_id) => ({
            project_id: t.projectId,
            comment_id,
            action: "rework" as const,
            origin: "model" as const,
            model: "simulated",
            prompt_version: "sort-1",
          })),
        )
        .select("id"),
    );
    let states = await sortStates(t, documentId);
    expect(states.map((s) => [s.action, s.proposed_action])).toEqual(
      ids.map(() => ["to_sort", "rework"]),
    );

    // No one writes a person's row but that person, through the function.
    const human = {
      project_id: t.projectId,
      comment_id: ids[0] ?? "",
      action: "rework" as const,
      origin: "human" as const,
      author_id: t.owner.userId,
    };
    expect((await service.from("remark_sort").insert(human)).error).not.toBeNull();
    expect((await t.owner.db.from("remark_sort").insert(human)).error).not.toBeNull();

    // One by one, or for a selection; the latest sort is the one in force.
    expect(
      await must(
        t.checker.db.rpc("sort_remarks", { p_comment_ids: [ids[0] ?? ""], p_action: "rework" }),
      ),
    ).toBe(1);
    expect(
      await must(
        t.owner.db.rpc("sort_remarks", {
          p_comment_ids: [ids[1] ?? "", ids[2] ?? ""],
          p_action: "reply_only",
        }),
      ),
    ).toBe(2);
    await must(
      t.owner.db.rpc("sort_remarks", { p_comment_ids: [ids[2] ?? ""], p_action: "rework" }),
    );
    states = await sortStates(t, documentId);
    const byId = new Map(states.map((s) => [s.comment_id, s.action]));
    expect(ids.map((id) => byId.get(id))).toEqual(["rework", "reply_only", "rework"]);
    const rows = await must(
      t.owner.db
        .from("remark_sort")
        .select("origin, author_id")
        .eq("origin", "human")
        .in("comment_id", ids),
    );
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.author_id !== null)).toBe(true);
  });

  it("refuses a sort by an outsider and across projects", async () => {
    expect(
      (await t.outsider.db.rpc("sort_remarks", { p_comment_ids: ids, p_action: "rework" })).error
        ?.code,
    ).toBe(PERMISSION_DENIED);
    const other = await registerTeam();
    const otherEntry = await newEntry(other.owner.db, other.projectId, "CVC-TRI-002", {
      kind: "drawing",
    });
    await deposit(other, otherEntry, "A");
    const otherDoc = await importReturn(other.owner.db, other.projectId, "CVC-TRI-002", "A", null, [
      "Autre.",
    ]);
    const otherIds = (
      await must(other.owner.db.from("comment").select("id").eq("document_id", otherDoc))
    ).map((c) => c.id);
    expect(
      (
        await t.owner.db.rpc("sort_remarks", {
          p_comment_ids: [...ids, ...otherIds],
          p_action: "rework",
        })
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
  });
});

describe("register status from the project's review codes", () => {
  it("derives to do, in progress and validated with their reason, and lets a person record one", async () => {
    const t = await registerTeam();
    const [toDo, waiting, unmapped, accepted, refused] = await Promise.all(
      ["S-1", "S-2", "S-3", "S-4", "S-5"].map((code) =>
        newEntry(t.owner.db, t.projectId, code, { kind: "drawing", planned_on: "2025-01-10" }),
      ),
    );
    for (const id of [waiting, unmapped, accepted, refused]) await deposit(t, id ?? "", "A");
    await importReturn(t.owner.db, t.projectId, "S-3", "A", "XYZ", []);
    await importReturn(t.owner.db, t.projectId, "S-4", "A", "VSO", []);
    await importReturn(t.owner.db, t.projectId, "S-5", "A", "REF", ["Refusé."]);
    await must(
      t.owner.db
        .from("review_code_meaning")
        .insert([
          { project_id: t.projectId, code: "VSO", meaning: "accepted" },
          { project_id: t.projectId, code: "REF", meaning: "refused" },
        ])
        .select("id"),
    );
    const read = async (id: string | undefined) => {
      const s = await stateOf(t.owner.db, id ?? "");
      return [s.derived_status, s.derived_reason];
    };
    expect(await read(toDo)).toEqual(["to_do", "no_submission"]);
    expect(await read(waiting)).toEqual(["in_progress", "awaiting_return"]);
    expect(await read(unmapped)).toEqual(["in_progress", "code_not_mapped"]);
    expect(await read(accepted)).toEqual(["validated", "accepted"]);
    expect(await read(refused)).toEqual(["in_progress", "refused"]);

    // A later mapping of the code changes the status: the latest row of a code is its meaning.
    await must(
      t.owner.db
        .from("review_code_meaning")
        .insert({ project_id: t.projectId, code: "XYZ", meaning: "accepted" })
        .select("id"),
    );
    expect(await read(unmapped)).toEqual(["validated", "accepted"]);

    // A recorded status wins and the derived one stays readable; withdrawn, the derived is back.
    await must(
      t.owner.db
        .from("register_status_record")
        .insert({
          project_id: t.projectId,
          entry_id: toDo ?? "",
          status: "validated",
          reason: "Validé en réunion",
        })
        .select("id"),
    );
    const recorded = await stateOf(t.owner.db, toDo ?? "");
    expect([recorded.recorded_status, recorded.recorded_reason, recorded.derived_status]).toEqual([
      "validated",
      "Validé en réunion",
      "to_do",
    ]);
    await must(
      t.owner.db
        .from("register_status_record")
        .insert({
          project_id: t.projectId,
          entry_id: toDo ?? "",
          status: null,
          reason: "Erreur de saisie",
        })
        .select("id"),
    );
    expect((await stateOf(t.owner.db, toDo ?? "")).recorded_status).toBeNull();
  });
});
