import { createHash, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { addExternal } from "./access-setup";
import { type Db, newUser, noteStored, ownerSql, serviceClient } from "./helpers";
import { event, importReturn, must, newEntry, registerTeam, TODAY } from "./register-setup";

// R12b: a returned index and a remark of the project manager we do not accept each record a cause
// in the register of refusals; a refusal is never edited nor deleted, only withdrawn by a new row;
// a design office reads the returns of its own entries with their cause, never our remarks not
// accepted.

const PERMISSION_DENIED = "42501";
const WRONG_STEP = "AR005";
const INVALID = "22023";

type Team = Awaited<ReturnType<typeof registerTeam>>;
let t: Team & {
  do1: Awaited<ReturnType<typeof newUser>>;
  do2: Awaited<ReturnType<typeof newUser>>;
  limitedB: Awaited<ReturnType<typeof newUser>>;
  A: string;
  B: string;
  X: string;
  Y: string;
  internal: string;
  entry: string;
  ours: string;
};

async function officeDeposit(db: Db, entryId: string, index: string) {
  const bytes = new TextEncoder().encode(randomUUID());
  const sha = createHash("sha256").update(bytes).digest("hex");
  const upload = await serviceClient()
    .storage.from("documents")
    .upload(`${t.projectId}/${sha}`, bytes, { contentType: "application/pdf" });
  if (upload.error && !/exists/i.test(upload.error.message)) throw upload.error;
  await noteStored(db, t.projectId, sha);
  return db.rpc("deposit_index_file", {
    p_entry_id: entryId,
    p_index: index,
    p_file_name: `note-${index}.pdf`,
    p_sha256: sha,
    p_byte_size: bytes.length,
  });
}

const refusals = async (db: Db) =>
  must(db.from("refusal").select("*").eq("project_id", t.projectId).order("seq"));

beforeAll(async () => {
  const team = await registerTeam();
  const [do1, do2, limitedB] = await Promise.all([newUser(), newUser(), newUser()]);
  const wp = (code: string) =>
    must(
      team.owner.db.rpc("create_work_package", {
        p_project_id: team.projectId,
        p_code: code,
        p_name: `Lot ${code}`,
        p_trade: "hvac",
      }),
    );
  const A = await wp("A");
  const B = await wp("B");
  const party = (name: string) =>
    must(team.owner.db.rpc("create_party", { p_project_id: team.projectId, p_name: name }));
  const X = await party("BE Exemple X");
  const Y = await party("BE Exemple Y");
  const entry = await newEntry(team.owner.db, team.projectId, "NDC-RF-A", {
    work_package_id: A,
    // A drawing: what is tested is the remark, not the reading of a note (R19).
    kind: "drawing",
  });
  const ours = await newEntry(team.owner.db, team.projectId, "NDC-RF-US", {
    kind: "drawing",
    work_package_id: A,
  });
  await must(team.owner.db.rpc("assign_register_entry", { p_entry_id: entry, p_party_id: X }));
  await addExternal(team.owner.db, X, do1.email, [A]);
  // Another office on the same package: it produces none of these entries.
  await addExternal(team.owner.db, Y, do2.email, [A]);
  const internal = (
    await must(
      team.owner.db
        .from("party")
        .select("id")
        .eq("project_id", team.projectId)
        .eq("kind", "internal")
        .single(),
    )
  ).id;
  await must(
    team.owner.db.rpc("add_party_member", {
      p_party_id: internal,
      p_email: limitedB.email,
      p_work_package_ids: [B],
    }),
  );
  t = { ...team, do1, do2, limitedB, A, B, X, Y, internal, entry, ours };
}, 300_000);

describe("a returned index", () => {
  it("records its cause with the document, index, package, party, author and date", async () => {
    await must(officeDeposit(t.do1.db, t.entry, "A"));
    const giveBack = (db: Db, cause: string) =>
      db.rpc("return_index", {
        p_entry_id: t.entry,
        p_kind: "verification_returned",
        p_reason: "Bilan des débits à reprendre",
        p_remarks: ["Le débit du local 104 manque."],
        // biome-ignore lint/suspicious/noExplicitAny: a cause outside the list, on purpose.
        p_cause: cause as any,
      });
    // A cause of the other kind's list is refused, and the return with it.
    expect((await giveBack(t.checker.db, "outside_contract")).error?.code).toBe(INVALID);
    expect(await refusals(t.owner.db)).toEqual([]);
    const eventId = await must(giveBack(t.checker.db, "calculation_to_redo"));
    const [row] = await refusals(t.owner.db);
    expect(row).toMatchObject({
      kind: "index_returned",
      cause: "calculation_to_redo",
      note: "Bilan des débits à reprendre",
      entry_id: t.entry,
      event_id: eventId,
      comment_id: null,
      document_code: "NDC-RF-A",
      index_label: "A",
      work_package_id: t.A,
      party_id: t.X,
      author_id: t.checker.userId,
    });
    expect(row?.created_at).toBeTruthy();
  });

  it("records `other` and its reason when it comes through R10's path", async () => {
    await must(event(t.owner.db, t.ours, "drafted", { index: "A" }));
    await must(
      event(t.checker.db, t.ours, "verification_returned", { reason: "Hypothèses absentes" }),
    );
    const row = (await refusals(t.owner.db)).find((r) => r.entry_id === t.ours);
    expect(row).toMatchObject({
      cause: "other",
      note: "Hypothèses absentes",
      party_id: t.internal,
      index_label: "A",
    });
  });
});

describe("a remark not accepted", () => {
  let remarks: string[] = [];

  beforeAll(async () => {
    await must(event(t.owner.db, t.ours, "drafted", { index: "A" }));
    for (const [db, kind, extra] of [
      [t.checker.db, "verified", {}],
      [t.approver.db, "approved", {}],
      [t.owner.db, "deposited", { on: TODAY }],
    ] as const)
      await must(event(db, t.ours, kind, extra));
    const doc = await importReturn(t.owner.db, t.projectId, "NDC-RF-US", "A", "VAO", [
      "Ajouter une CTA en toiture.",
      "Le débit du hall est faux.",
      "Préciser la marque des bouches.",
    ]);
    remarks = (
      await must(t.owner.db.from("comment").select("id").eq("document_id", doc).order("ordinal"))
    ).map((c) => c.id);
  });

  const refuse = (db: Db, commentId: string, cause: string, note?: string) =>
    db.rpc("refuse_remark", {
      p_comment_id: commentId,
      // biome-ignore lint/suspicious/noExplicitAny: causes of either list, on purpose.
      p_cause: cause as any,
      p_note: note,
    });

  it("is an explicit act on a remark sorted reply_only, with a cause of its list", async () => {
    const [r1, r2] = remarks as [string, string];
    // Unsorted, then to rework: never inferred, never on an accepted remark.
    expect((await refuse(t.owner.db, r1, "outside_contract")).error?.code).toBe(WRONG_STEP);
    await must(t.owner.db.rpc("sort_remarks", { p_comment_ids: [r1, r2], p_action: "rework" }));
    expect((await refuse(t.owner.db, r1, "outside_contract")).error?.code).toBe(WRONG_STEP);
    // A sort alone records nothing.
    await must(t.owner.db.rpc("sort_remarks", { p_comment_ids: [r1, r2], p_action: "reply_only" }));
    expect((await refusals(t.owner.db)).filter((r) => r.kind === "remark_not_accepted")).toEqual(
      [],
    );
    expect((await refuse(t.owner.db, r1, "presentation")).error?.code).toBe(INVALID);
    expect((await refuse(t.owner.db, r1, "other")).error?.code).toBe(INVALID);
    expect((await refuse(t.outsider.db, r1, "outside_contract")).error?.code).toBe(
      PERMISSION_DENIED,
    );
    expect((await refuse(t.limitedB.db, r1, "outside_contract")).error?.code).toBe(
      PERMISSION_DENIED,
    );
    const id = await must(refuse(t.owner.db, r1, "outside_contract", "Hors CCTP, article 2.1"));
    const row = (await refusals(t.owner.db)).find((r) => r.id === id);
    expect(row).toMatchObject({
      kind: "remark_not_accepted",
      cause: "outside_contract",
      note: "Hors CCTP, article 2.1",
      comment_id: r1,
      entry_id: t.ours,
      event_id: null,
      document_code: "NDC-RF-US",
      index_label: "A",
      work_package_id: t.A,
      party_id: t.internal,
      author_id: t.owner.userId,
    });
    // Once while in force, and not sorted to rework meanwhile.
    expect((await refuse(t.checker.db, r1, "already_answered")).error?.code).toBe(WRONG_STEP);
    expect(
      (await t.owner.db.rpc("sort_remarks", { p_comment_ids: [r1], p_action: "rework" })).error
        ?.code,
    ).toBe(WRONG_STEP);
  });

  it("is withdrawn by a new row, never edited or deleted", async () => {
    const [r1] = remarks as [string];
    const row = (await refusals(t.owner.db)).find((r) => r.comment_id === r1);
    const id = row?.id ?? "";
    // No write but through the functions, for any account.
    expect(
      (await t.owner.db.from("refusal").update({ cause: "request_unclear" }).eq("id", id)).error
        ?.code,
    ).toBe(PERMISSION_DENIED);
    expect((await t.owner.db.from("refusal").delete().eq("id", id)).error?.code).toBe(
      PERMISSION_DENIED,
    );
    const { project_id, kind, cause, note, comment_id, author_id } = row ?? {};
    expect(
      (
        await t.owner.db
          .from("refusal")
          .insert({ project_id, kind, cause, note, comment_id, author_id } as never)
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
    // Not even the database owner.
    expect(() => ownerSql(`update public.refusal set note = 'x' where id = '${id}'`)).toThrow();
    expect(() => ownerSql(`delete from public.refusal where id = '${id}'`)).toThrow();

    const withdraw = (db: Db, reason = "Saisie sur la mauvaise remarque") =>
      db.rpc("withdraw_refusal", { p_refusal_id: id, p_reason: reason });
    expect((await withdraw(t.do1.db)).error?.code).toBe(PERMISSION_DENIED);
    expect((await withdraw(t.owner.db, " ")).error?.code).toBe(INVALID);
    const withdrawal = await must(withdraw(t.owner.db));
    expect((await withdraw(t.checker.db)).error?.code).toBe(WRONG_STEP);
    const after = await refusals(t.owner.db);
    expect(after.find((r) => r.id === id)).toEqual(row);
    expect(
      await must(t.owner.db.from("refusal_withdrawal").select("id, refusal_id, author_id")),
    ).toEqual([{ id: withdrawal, refusal_id: id, author_id: t.owner.userId }]);
    expect(() =>
      ownerSql(`delete from public.refusal_withdrawal where id = '${withdrawal}'`),
    ).toThrow();
    // Withdrawn, the remark may be recorded again, or sorted to rework.
    await must(refuse(t.checker.db, r1, "already_answered"));
  });

  it("is read by the accounts of its package, the return by its design office only", async () => {
    // The office's entry taken to the client, and one of the client's remarks on it not accepted.
    await must(officeDeposit(t.do1.db, t.entry, "A"));
    for (const [db, kind, extra] of [
      [t.checker.db, "verified", {}],
      [t.approver.db, "approved", {}],
      [t.owner.db, "deposited", { on: TODAY }],
    ] as const)
      await must(event(db, t.entry, kind, extra));
    const doc = await importReturn(t.owner.db, t.projectId, "NDC-RF-A", "A", "VAO", [
      "Reprendre la note pour le niveau R+3.",
    ]);
    const [c] = await must(t.owner.db.from("comment").select("id").eq("document_id", doc));
    await must(
      t.owner.db.rpc("sort_remarks", { p_comment_ids: [c?.id ?? ""], p_action: "reply_only" }),
    );
    await must(refuse(t.owner.db, c?.id ?? "", "contradicted_by_contract_piece"));

    const all = await refusals(t.owner.db);
    const returns = all.filter((r) => r.kind === "index_returned" && r.entry_id === t.entry);
    expect(returns).toHaveLength(1);
    // The office reads the client's remark itself (R11), never that we do not accept it.
    expect(
      (
        await must(
          t.do1.db
            .from("comment")
            .select("id")
            .eq("id", c?.id ?? ""),
        )
      ).map((x) => x.id),
    ).toEqual([c?.id]);
    expect((await refusals(t.do1.db)).map((r) => r.id)).toEqual(returns.map((r) => r.id));
    expect((await refusals(t.do1.db))[0]?.cause).toBe("calculation_to_redo");
    expect(await refusals(t.do2.db)).toEqual([]);
    expect(await refusals(t.limitedB.db)).toEqual([]);
    expect(await refusals(t.outsider.db)).toEqual([]);
    expect(await must(t.do1.db.from("refusal_withdrawal").select("id"))).toEqual([]);
    // The office cannot record or withdraw one.
    expect((await refuse(t.do1.db, c?.id ?? "", "request_unclear")).error?.code).toBe(
      PERMISSION_DENIED,
    );
    expect(
      (
        await t.do1.db.rpc("withdraw_refusal", {
          p_refusal_id: returns[0]?.id ?? "",
          p_reason: "x",
        })
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
  });

  it("writes every refusal and withdrawal into the audit chain", () => {
    const tables = ownerSql(`select distinct table_name from public.audit_event
      where project_id = '${t.projectId}' and table_name like 'refusal%' order by 1`).split("\n");
    expect(tables).toEqual(["refusal", "refusal_withdrawal"]);
  });
});
