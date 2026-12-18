import { createHash, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { SortModel } from "@/lib/llm";
import { reissueAs } from "@/lib/parties/invite.server";
import { readEntry } from "@/lib/register/register.server";
import { pendingSorts, proposeSorts } from "@/lib/register/sort.server";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { totp } from "../totp";
import { addExternal, ok } from "./access-setup";
import { depositFile, fixtureBytes, readAndSettle } from "./deposit-setup";
import {
  anonClient,
  type Db,
  newUser,
  noteStored,
  ownerSql,
  serviceClient,
  storedAt,
} from "./helpers";
import { event, must, newEntry, registerTeam, stateOf, TODAY } from "./register-setup";

// R12: the design office deposits the indices of its own entries and nothing else; we return an
// index with our remarks, the office replies, a new index closes the loop; the project manager's
// remarks accepted at the sort reach the office as one package, never our sort itself.

const PERMISSION_DENIED = "42501";
const WRONG_STEP = "AR005";
const PARTY_RULE = "AR030";

type Team = Awaited<ReturnType<typeof registerTeam>>;
let t: Team & {
  do1: Awaited<ReturnType<typeof newUser>>;
  do2: Awaited<ReturnType<typeof newUser>>;
  limitedB: Awaited<ReturnType<typeof newUser>>;
  A: string;
  B: string;
  X: string;
  Y: string;
  entry: string;
  entryB: string;
  ours: string;
};

/** Stores bytes as the server does for a deposit, and returns what the function is given. */
async function stored(projectId: string, text: string) {
  const bytes = new TextEncoder().encode(text);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const upload = await serviceClient()
    .storage.from("documents")
    .upload(`${projectId}/${sha}`, bytes, { contentType: "application/pdf" });
  if (upload.error && !/exists/i.test(upload.error.message)) throw upload.error;
  return { sha, size: bytes.length };
}

async function deposit(db: Db, entryId: string, index: string, text: string = randomUUID()) {
  const file = await stored(t.projectId, text);
  await noteStored(db, t.projectId, file.sha);
  return db.rpc("deposit_index_file", {
    p_entry_id: entryId,
    p_index: index,
    p_file_name: `note-${index}.pdf`,
    p_sha256: file.sha,
    p_byte_size: file.size,
  });
}

const ids = async (db: Db, table: string, column = "id"): Promise<string[]> => {
  // biome-ignore lint/suspicious/noExplicitAny: the new tables, by name.
  const { data, error } = await (db as any).from(table).select(column);
  if (error) throw new Error(`${table}: ${error.message}`);
  return (data as Record<string, string>[]).map((r) => String(r[column])).sort();
};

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
  const X = await party("BE Exemple A");
  const Y = await party("BE Exemple B");
  const entry = await newEntry(team.owner.db, team.projectId, "NDC-OF-A", {
    work_package_id: A,
    kind: "calculation_note",
  });
  const entryB = await newEntry(team.owner.db, team.projectId, "NDC-OF-B", {
    work_package_id: B,
    kind: "calculation_note",
  });
  const ours = await newEntry(team.owner.db, team.projectId, "NDC-US-A", {
    work_package_id: A,
    kind: "calculation_note",
  });
  await must(team.owner.db.rpc("assign_register_entry", { p_entry_id: entry, p_party_id: X }));
  await must(team.owner.db.rpc("assign_register_entry", { p_entry_id: entryB, p_party_id: Y }));
  await addExternal(team.owner.db, X, do1.email, [A]);
  await addExternal(team.owner.db, Y, do2.email, [B]);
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
  t = { ...team, do1, do2, limitedB, A, B, X, Y, entry, entryB, ours };
}, 300_000);

describe("the design office's deposits", () => {
  it("deposits only on the entries its party produces, in its work packages", async () => {
    // Another office's entry, the contractor's own entry, and our accounts on the office's entry.
    expect((await deposit(t.do1.db, t.entryB, "A")).error?.code).toBe(PERMISSION_DENIED);
    expect((await deposit(t.do1.db, t.ours, "A")).error?.code).toBe(PERMISSION_DENIED);
    expect((await deposit(t.do2.db, t.entry, "A")).error?.code).toBe(PERMISSION_DENIED);
    expect((await deposit(t.owner.db, t.entry, "A")).error?.code).toBe(PERMISSION_DENIED);
    expect((await deposit(t.outsider.db, t.entry, "A")).error?.code).toBe(PERMISSION_DENIED);
    // Nor anything else of the lifecycle, nor a direct write.
    expect((await event(t.do1.db, t.entry, "drafted", { index: "A" })).error?.code).toBe(
      PERMISSION_DENIED,
    );
    const direct = await t.do1.db.from("register_index_event").insert({
      project_id: t.projectId,
      entry_id: t.entry,
      index_label: "A",
      kind: "drafted",
      author_id: t.do1.userId,
    });
    expect(direct.error?.code).toBe(PERMISSION_DENIED);
    expect(await ids(t.owner.db, "index_file")).toEqual([]);

    const fileId = await must(deposit(t.do1.db, t.entry, "A", "index A, first draft"));
    const events = await must(
      t.owner.db
        .from("register_index_event")
        .select("kind, index_label, author_id")
        .eq("entry_id", t.entry),
    );
    expect(events).toEqual([{ kind: "drafted", index_label: "A", author_id: t.do1.userId }]);
    expect((await stateOf(t.owner.db, t.entry)).step).toBe("verification");
    expect(await ids(t.do1.db, "index_file")).toEqual([fileId]);
    expect(await ids(t.do2.db, "index_file")).toEqual([]);
    expect(await ids(t.limitedB.db, "index_file")).toEqual([]);
    // Not twice at once.
    expect((await deposit(t.do1.db, t.entry, "B")).error?.code).toBe(WRONG_STEP);

    // The stored file follows its row.
    const path = (
      await must(t.owner.db.from("index_file").select("storage_path").eq("id", fileId).single())
    ).storage_path;
    const signed = async (db: Db) =>
      (await db.storage.from("documents").createSignedUrl(path, 60)).error === null;
    expect(await signed(t.do1.db)).toBe(true);
    expect(await signed(t.owner.db)).toBe(true);
    expect(await signed(t.do2.db)).toBe(false);
    expect(await signed(t.limitedB.db)).toBe(false);
  });

  it("refuses a deposit of bytes the server did not store for that account", async () => {
    // An office of its own, so that the other tests' queues and counts stay what they are.
    const office = await newUser();
    const wp = await must(
      t.owner.db.rpc("create_work_package", {
        p_project_id: t.projectId,
        p_code: "RCT",
        p_name: "Lot RCT",
        p_trade: "hvac",
      }),
    );
    const party = await must(
      t.owner.db.rpc("create_party", { p_project_id: t.projectId, p_name: "BE Exemple C" }),
    );
    const entry = await newEntry(t.owner.db, t.projectId, "NDC-OF-C", {
      work_package_id: wp,
      kind: "calculation_note",
    });
    await must(t.owner.db.rpc("assign_register_entry", { p_entry_id: entry, p_party_id: party }));
    await addExternal(t.owner.db, party, office.email, [wp]);

    // The object is in storage, and the server recorded it for the project owner, not the office.
    const file = await stored(t.projectId, randomUUID());
    await noteStored(t.owner.db, t.projectId, file.sha);
    const deposit = () =>
      office.db.rpc("deposit_index_file", {
        p_entry_id: entry,
        p_index: "A",
        p_file_name: "note-A.pdf",
        p_sha256: file.sha,
        p_byte_size: file.size,
      });
    expect((await deposit()).error?.code).toBe(PERMISSION_DENIED);
    expect(ownerSql(`select count(*) from public.index_file where entry_id = '${entry}'`)).toBe(
      "0",
    );

    // Recorded for the office itself, the same deposit goes through.
    await noteStored(office.db, t.projectId, file.sha);
    await must(deposit());
    expect(ownerSql(`select count(*) from public.index_file where entry_id = '${entry}'`)).toBe(
      "1",
    );
  });
});

describe("our remarks back to the office", () => {
  let remarks: string[] = [];

  it("are sent with a return", async () => {
    // Only the checker returns at verification; the office reads nothing before.
    const early = await t.approver.db.rpc("return_index", {
      p_entry_id: t.entry,
      p_kind: "verification_returned",
      p_reason: "x",
      p_remarks: ["y"],
    });
    expect(early.error?.code).toBe(PERMISSION_DENIED);
    await must(
      t.checker.db.rpc("return_index", {
        p_entry_id: t.entry,
        p_kind: "verification_returned",
        p_reason: "Bilan des débits à reprendre",
        p_remarks: ["Le débit du local 104 manque.", "Citer les hypothèses d'occupation."],
      }),
    );
    remarks = await ids(t.do1.db, "index_remark");
    expect(remarks).toHaveLength(2);
    expect(await ids(t.do2.db, "index_remark")).toEqual([]);
    expect(await ids(t.limitedB.db, "index_remark")).toEqual([]);
    const reason = await must(
      t.do1.db
        .from("register_index_event")
        .select("reason")
        .eq("entry_id", t.entry)
        .eq("kind", "verification_returned")
        .single(),
    );
    expect(reason.reason).toBe("Bilan des débits à reprendre");
  });

  it("get the office's replies, and only the office's", async () => {
    const [first] = remarks;
    const reply = (db: Db) =>
      db.rpc("reply_index_remark", { p_remark_id: first ?? "", p_body: "Débit ajouté en 3.2." });
    expect((await reply(t.do2.db)).error?.code).toBe(PERMISSION_DENIED);
    expect((await reply(t.owner.db)).error?.code).toBe(PERMISSION_DENIED);
    await must(reply(t.do1.db));
    expect(await ids(t.owner.db, "index_remark_reply", "remark_id")).toEqual([first]);
    expect(await ids(t.do2.db, "index_remark_reply")).toEqual([]);
  });

  it("are raised again on a later return through a link a person decides, ours only", async () => {
    await must(deposit(t.do1.db, t.entry, "A", "index A, second draft"));
    await must(
      t.checker.db.rpc("return_index", {
        p_entry_id: t.entry,
        p_kind: "verification_returned",
        p_reason: "Toujours incomplet",
        p_remarks: ["Le débit du local 104 manque toujours."],
      }),
    );
    const later = (await ids(t.owner.db, "index_remark")).filter((id) => !remarks.includes(id));
    const [from] = remarks;
    const [to] = later;
    const link = (fromId: string, toId: string) =>
      t.checker.db.rpc("decide_index_remark_link", {
        p_from_remark_id: fromId,
        p_to_remark_id: toId,
        p_decision: "confirmed",
      });
    // Backwards in time: refused.
    expect((await link(to ?? "", from ?? "")).error?.code).toBe("23514");
    await must(link(from ?? "", to ?? ""));
    expect(
      (
        await t.do1.db.rpc("decide_index_remark_link", {
          p_from_remark_id: from ?? "",
          p_to_remark_id: to ?? "",
          p_decision: "rejected",
        })
      ).error?.code,
    ).toBe(PERMISSION_DENIED);
    expect(await ids(t.owner.db, "index_remark_link")).toHaveLength(1);
    expect(await ids(t.do1.db, "index_remark_link")).toEqual([]);
  });
});

describe("the project manager's remarks to rework", () => {
  let comments: { id: string; original_text: string }[];

  it("travel as one package that opens the next index", async () => {
    const office = t.do1.db;
    // A calculation note: our side reads the deposit and settles its inventory before verifying.
    const third = await must(
      depositFile(office, t.projectId, t.entry, "A", NOTE_PDF.file, fixtureBytes(NOTE_PDF.file)),
    );
    expect((await event(t.checker.db, t.entry, "verified")).error?.code).toBe("AR070");
    await readAndSettle(t.owner.db, t.checker.db, third);
    for (const [db, kind, extra] of [
      [t.checker.db, "verified", {}],
      [t.approver.db, "approved", {}],
      [t.owner.db, "deposited", { on: TODAY }],
    ] as const)
      await must(event(db, t.entry, kind, extra));
    const returnId = await must(
      t.owner.db.rpc("import_review_return", {
        p_project_id: t.projectId,
        p_file_name: "NDC-OF-A-A.xlsx",
        ...storedAt(t.projectId),
        p_source_entry_count: 4,
        p_skipped_entries: [],
        p_comments: [
          ["Reprendre le débit d'air neuf.", null],
          ["Le plan B est faux.", "NDC-OTHER"],
          ["Déjà traité en réunion.", null],
          ["Revoir la section du réseau.", null],
        ].map(([text, reviewed], i) => ({
          ordinal: i + 1,
          anchor: { kind: "cell", sheet: "Visa", cell: `C${i + 3}` },
          original_text: text,
          reviewed_document: reviewed,
        })),
        p_document_code: "NDC-OF-A",
        p_revision: "A",
        p_review_code: "VAO",
        p_returned_on: TODAY,
        p_type: "review_sheet",
      }),
    );
    comments = await must(
      t.owner.db
        .from("comment")
        .select("id, original_text")
        .eq("document_id", returnId)
        .order("ordinal"),
    );
    // The model sorting the return is ours to know: the office is told nothing, even while it runs.
    let open = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const gated: SortModel = {
      model: "gated",
      proposeRemarkSorts: async () => {
        await gate;
        return { sorts: [] };
      },
    };
    const run = proposeSorts(serviceClient(), gated, t.projectId, returnId, {
      code: "NDC-OF-A",
      title: "",
    });
    await expect.poll(() => pendingSorts(returnId)).toBe(4);
    expect((await readEntry(t.owner.db, t.entry))?.sortPending).toBe(4);
    expect((await readEntry(office, t.entry))?.sortPending).toBe(0);
    open();
    await run;
    const [c1, c2, c3, c4] = comments.map((c) => c.id) as [string, string, string, string];
    // Moved to package B by a change manager: no longer this office's.
    await ok(
      t.owner.db.rpc("set_work_package", {
        p_table: "comment",
        p_row_id: c4,
        p_work_package_id: t.B,
      }),
    );
    await must(t.owner.db.rpc("sort_remarks", { p_comment_ids: [c1, c2, c4], p_action: "rework" }));
    await must(t.owner.db.rpc("sort_remarks", { p_comment_ids: [c3], p_action: "reply_only" }));

    // Sorted, not sent: we hold it, and the office cannot deposit yet.
    expect(await must(office.rpc("design_office_work", { p_project_id: t.projectId }))).toEqual([
      { entry_id: t.entry, index_label: "A", holder: "us", due: false },
    ]);
    expect((await deposit(office, t.entry, "B")).error?.code).toBe(WRONG_STEP);
    // Not for the contractor's own entry, not by an account without a role, not twice.
    expect((await t.owner.db.rpc("send_rework_package", { p_entry_id: t.ours })).error?.code).toBe(
      PARTY_RULE,
    );
    expect((await office.rpc("send_rework_package", { p_entry_id: t.entry })).error?.code).toBe(
      PERMISSION_DENIED,
    );
    const packageId = await must(t.owner.db.rpc("send_rework_package", { p_entry_id: t.entry }));
    expect((await t.owner.db.rpc("send_rework_package", { p_entry_id: t.entry })).error?.code).toBe(
      WRONG_STEP,
    );

    // The package holds the accepted remark about this entry in its package; the office reads it,
    // never our sort, nor the remarks we answer ourselves through the package.
    expect(await ids(office, "rework_package")).toEqual([packageId]);
    expect(await ids(office, "rework_package_remark", "comment_id")).toEqual([c1]);
    expect(await ids(t.do2.db, "rework_package")).toEqual([]);
    expect(await ids(office, "remark_sort")).toEqual([]);
    expect(await must(office.rpc("design_office_work", { p_project_id: t.projectId }))).toEqual([
      { entry_id: t.entry, index_label: "A", holder: "design_office", due: true },
    ]);
    // Our side does not get the office's view.
    expect(await must(t.owner.db.rpc("design_office_work", { p_project_id: t.projectId }))).toEqual(
      [],
    );

    await must(deposit(office, t.entry, "B", "index B"));
    const state = await stateOf(t.owner.db, t.entry);
    expect([state.index_label, state.step]).toEqual(["B", "verification"]);
    expect(await must(office.rpc("design_office_work", { p_project_id: t.projectId }))).toEqual([
      { entry_id: t.entry, index_label: "B", holder: "us", due: false },
    ]);
  });

  it("cannot be written around the functions, nor changed", async () => {
    for (const table of ["index_file", "index_remark", "rework_package"] as const) {
      const write = await t.do1.db.from(table).insert({} as never);
      expect(write.error?.code).toBe(PERMISSION_DENIED);
    }
    expect(() =>
      ownerSql(`update public.index_remark set body = 'x' where entry_id = '${t.entry}'`),
    ).toThrow();
  });
});

describe("a new link for an office's account (R11 review note)", () => {
  it("is refused once the account has written anything", async () => {
    const service = serviceClient();
    const address = `office-${randomUUID()}@example.test`;
    // As R11's copied link made it before R31: the account at once, then added to the office.
    const invited = await service.auth.admin.generateLink({ type: "invite", email: address });
    if (invited.error) throw invited.error;
    await must(
      t.owner.db.rpc("add_party_member", {
        p_party_id: t.X,
        p_email: address,
        p_work_package_ids: [t.A],
        p_confirmed_ids: (
          await must(
            t.owner.db.rpc("party_read_list", { p_party_id: t.X, p_work_package_ids: [t.A] }),
          )
        ).map((r) => r.id),
      }),
    );
    const userId = invited.data.user.id;
    const allowed = async () =>
      must(t.owner.db.rpc("can_reissue_link", { p_project_id: t.projectId, p_user_id: userId }));
    expect(await allowed()).toBe(true);

    // The office opens its account, sets its factor and replies to a remark.
    const db = anonClient();
    await must(
      db.auth.verifyOtp({ token_hash: invited.data.properties.hashed_token, type: "invite" }),
    );
    expect((await db.auth.updateUser({ password: `pw-${randomUUID()}` })).error).toBeNull();
    const factor = await must(db.auth.mfa.enroll({ factorType: "totp" }));
    await must(
      db.auth.mfa.challengeAndVerify({ factorId: factor.id, code: totp(factor.totp.secret) }),
    );
    const remark = (await ids(db, "index_remark"))[0] ?? "";
    await must(db.rpc("reply_index_remark", { p_remark_id: remark, p_body: "Vu." }));
    expect(await allowed()).toBe(false);
    // Its factor reset (lost phone), the administrator still gets no link to open it.
    await must(service.auth.admin.mfa.deleteFactor({ id: factor.id, userId }));
    expect(await reissueAs(t.owner.db, service, { projectId: t.projectId, userId })).toEqual({
      ok: false,
      error: "operatorOnly",
    });
  });
});
