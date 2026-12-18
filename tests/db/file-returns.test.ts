import { createHash, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { readChains } from "@/lib/chains/import.server";
import { remarkRoutes } from "@/lib/chains/routes.server";
import { readChainView } from "@/lib/chains/view.server";
import { readEntry } from "@/lib/register/register.server";
import { addExternal } from "./access-setup";
import { type Db, newUser, noteStored, ownerSql, serviceClient, storedAt } from "./helpers";
import { event, must, newEntry, registerTeam, stateOf, TODAY } from "./register-setup";

// Audit lot 4b (J11): one returned file may answer several documents. Each (file, index of a
// document) is a return, and one return of the file holds each remark: the return of the document
// the remark names, else the file's first return. A remark naming a document the file does not
// return is held there without being about it: it is never sent to a design office.

const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
const OTHER_INDEX = "AR116";
const WRONG_STEP = "AR005";
const FORBIDDEN = "42501";

type Team = Awaited<ReturnType<typeof registerTeam>>;
type Account = Awaited<ReturnType<typeof newUser>>;
let t: Team & {
  do1: Account;
  do2: Account;
  A: string;
  B: string;
  X: string;
  Y: string;
  /** Entries P-1 (package A, office X) and P-2 (package B, office Y), each deposited at index A. */
  p1: string;
  p2: string;
  /** The sheet returned for both, and its remarks in order. */
  sheet: string;
  general: string;
  onP1: string;
  onP2: string;
  onUnknown: string;
};

async function stored(projectId: string, text: string) {
  const bytes = new TextEncoder().encode(text);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const upload = await serviceClient()
    .storage.from("documents")
    .upload(`${projectId}/${sha}`, bytes, { contentType: "application/pdf" });
  if (upload.error && !/exists/i.test(upload.error.message)) throw upload.error;
  return { sha, size: bytes.length };
}

/** The office deposits index `index` of its entry, and we verify, approve and send it. */
async function depositByOffice(office: Db, entryId: string, index: string) {
  const file = await stored(t.projectId, randomUUID());
  await noteStored(office, t.projectId, file.sha);
  await must(
    office.rpc("deposit_index_file", {
      p_entry_id: entryId,
      p_index: index,
      p_file_name: `index-${index}.pdf`,
      p_sha256: file.sha,
      p_byte_size: file.size,
    }),
  );
  for (const [db, kind, extra] of [
    [t.checker.db, "verified", {}],
    [t.approver.db, "approved", {}],
    [t.owner.db, "deposited", { on: TODAY }],
  ] as const) {
    const { error } = await event(db, entryId, kind, extra);
    if (error) throw new Error(`${kind}: ${error.message}`);
  }
}

/** A review sheet returned for one index, each remark naming a document or none. */
async function importSheet(
  code: string,
  index: string,
  remarks: [text: string, reviewed: string | null][],
) {
  const documentId = await must(
    t.owner.db.rpc("import_review_return", {
      p_project_id: t.projectId,
      p_file_name: `visa-${randomUUID()}.xlsx`,
      ...storedAt(t.projectId),
      p_source_entry_count: remarks.length,
      p_skipped_entries: [],
      p_comments: remarks.map(([text, reviewed], i) => ({
        ordinal: i + 1,
        anchor: { kind: "cell", sheet: "Visa", cell: `C${i + 3}` },
        original_text: text,
        reviewed_document: reviewed,
      })),
      p_document_code: code,
      p_revision: index,
      p_review_code: "VAO",
      p_returned_on: TODAY,
      p_type: "review_sheet",
    }),
  );
  const comments = await must(
    t.owner.db.from("comment").select("id").eq("document_id", documentId).order("ordinal"),
  );
  return { documentId, comments: comments.map((c) => c.id) };
}

const attach = (db: Db, documentId: string, code: string, index: string) =>
  db.rpc("attach_review_return", {
    p_document_id: documentId,
    p_document_code: code,
    p_revision: index,
    p_review_code: "VAO",
    p_returned_on: TODAY,
  });

/** The remarks of a file, each with the return that holds it, as the caller reads them. */
async function routes(db: Db, documentId: string) {
  const rows = await must(db.rpc("document_remark_routes", { p_document_id: documentId }));
  return new Map(rows.map((r) => [r.comment_id, `${r.return_id}${r.about ? "" : " (held)"}`]));
}

async function returnOf(code: string, documentId: string) {
  const rows = await must(
    t.owner.db
      .from("review_return")
      .select("id, first_of_file, submission!inner(document_code)")
      .eq("document_id", documentId)
      .eq("submission.document_code", code),
  );
  if (rows.length !== 1) throw new Error(`${rows.length} returns of ${code} by this file`);
  return rows[0] as { id: string; first_of_file: boolean };
}

/** The register entry a remark is about, as the server's own readers resolve it. */
const entryOf = (commentId: string) =>
  ownerSql(`select public.remarked_entry('${commentId}')`) || null;

const readable = async (db: Db, ids: string[]) =>
  (await must(db.from("comment").select("id").in("id", ids))).map((c) => c.id).sort();

beforeAll(async () => {
  const team = await registerTeam();
  const [do1, do2] = await Promise.all([newUser(), newUser()]);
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
  const p1 = await newEntry(team.owner.db, team.projectId, "P-1", {
    work_package_id: A,
    kind: "method_statement",
  });
  const p2 = await newEntry(team.owner.db, team.projectId, "P-2", {
    work_package_id: B,
    kind: "method_statement",
  });
  await must(team.owner.db.rpc("assign_register_entry", { p_entry_id: p1, p_party_id: X }));
  await must(team.owner.db.rpc("assign_register_entry", { p_entry_id: p2, p_party_id: Y }));
  await addExternal(team.owner.db, X, do1.email, [A]);
  await addExternal(team.owner.db, Y, do2.email, [B]);
  t = {
    ...team,
    do1,
    do2,
    A,
    B,
    X,
    Y,
    p1,
    p2,
    sheet: "",
    general: "",
    onP1: "",
    onP2: "",
    onUnknown: "",
  };
  await depositByOffice(do1.db, p1, "A");
  await depositByOffice(do2.db, p2, "A");
  const sheet = await importSheet("P-1", "A", [
    ["Compléter le cartouche de tous les documents.", null],
    ["Reprendre le phasage du niveau 1.", "P-1"],
    ["Préciser le mode de levage.", " p-2 "],
    ["Document non reçu.", "P-9"],
  ]);
  const [general, onP1, onP2, onUnknown] = sheet.comments as [string, string, string, string];
  t = { ...t, sheet: sheet.documentId, general, onP1, onP2, onUnknown };
}, 300_000);

describe("a returned file answering several documents", () => {
  it("keeps every remark with the file's only return, as before", async () => {
    const first = await returnOf("P-1", t.sheet);
    expect(first.first_of_file).toBe(true);
    expect(await routes(t.owner.db, t.sheet)).toEqual(
      new Map([
        [t.general, first.id],
        [t.onP1, first.id],
        [t.onP2, `${first.id} (held)`],
        [t.onUnknown, `${first.id} (held)`],
      ]),
    );
    expect(await stateOf(t.owner.db, t.p1)).toMatchObject({
      step: "sort",
      to_sort: 4,
      return_id: first.id,
      return_document_id: t.sheet,
    });
    expect(await stateOf(t.owner.db, t.p2)).toMatchObject({ step: "visa", return_id: null });
    // Held by the return of P-1, the remark naming P-2 is not about P-1: not its office's.
    expect(entryOf(t.onP2)).toBeNull();
    expect(await readable(t.do1.db, [t.general, t.onP1, t.onP2, t.onUnknown])).toEqual(
      [t.general, t.onP1].sort(),
    );
  });

  it("attaches the file to an index of each document it names, never to two of one", async () => {
    // No remark of the sheet names P-8: attached there, the file would be an empty return for
    // ever, and would close the visa of P-8.
    expect((await attach(t.owner.db, t.sheet, "P-8", "A")).error?.code).toBe(UNIQUE_VIOLATION);
    await must(attach(t.owner.db, t.sheet, "P-2", "A"));
    expect((await attach(t.owner.db, t.sheet, "P-2", "A")).error?.code).toBe(UNIQUE_VIOLATION);
    // A file states one index of a document: it is not the return of another one.
    expect((await attach(t.owner.db, t.sheet, "P-1", "B")).error?.code).toBe(OTHER_INDEX);
    expect((await attach(t.owner.db, t.sheet, "P-2", "B")).error?.code).toBe(OTHER_INDEX);
    const first = await returnOf("P-1", t.sheet);
    const second = await returnOf("P-2", t.sheet);
    expect([first.first_of_file, second.first_of_file]).toEqual([true, false]);
    // Whatever a caller writes, the first return of a file stays the first.
    const other = await importSheet("Q-1", "A", [["Voir aussi ce document.", "Q-2"]]);
    // The rows are written with the server's key: no account, the owner included, inserts a
    // submission or a return by hand any more.
    const submission = await must(
      serviceClient()
        .from("submission")
        .insert({ project_id: t.projectId, document_code: "Q-2", revision: "A" })
        .select("id")
        .single(),
    );
    const forged = await serviceClient().from("review_return").insert({
      project_id: t.projectId,
      submission_id: submission.id,
      document_id: other.documentId,
      first_of_file: true,
    });
    expect(forged.error).toBeNull();
    expect((await returnOf("Q-2", other.documentId)).first_of_file).toBe(false);
    // An account that may not insert a return by hand is told so, and nothing about the file:
    // not whether one of its remarks names the document. The owner is refused like any other.
    const q3 = await must(
      serviceClient()
        .from("submission")
        .insert({ project_id: t.projectId, document_code: "Q-3", revision: "A" })
        .select("id")
        .single(),
    );
    for (const submissionId of [submission.id, q3.id]) {
      for (const who of [t.owner, t.checker]) {
        const byHand = await who.db.from("review_return").insert({
          project_id: t.projectId,
          submission_id: submissionId,
          document_id: other.documentId,
        });
        expect(byHand.error?.code, who.email).toBe(FORBIDDEN);
      }
    }
  });

  it("gives each remark to the return of the document it names, the others to the first", async () => {
    const first = await returnOf("P-1", t.sheet);
    const second = await returnOf("P-2", t.sheet);
    expect(await routes(t.owner.db, t.sheet)).toEqual(
      new Map([
        [t.general, first.id],
        [t.onP1, first.id],
        [t.onP2, second.id],
        [t.onUnknown, `${first.id} (held)`],
      ]),
    );
    const view = await must(
      t.owner.db
        .from("return_remark")
        .select("comment_id, return_id, document_code, revision, about")
        .eq("document_id", t.sheet),
    );
    const row = (id: string) => view.find((r) => r.comment_id === id);
    expect(view).toHaveLength(4);
    expect(row(t.onP2)).toEqual({
      comment_id: t.onP2,
      return_id: second.id,
      document_code: "P-2",
      revision: "A",
      about: true,
    });
    expect(row(t.onUnknown)).toMatchObject({ return_id: first.id, about: false });
    expect(entryOf(t.onP2)).toBe(t.p2);
    expect(entryOf(t.general)).toBe(t.p1);
    expect(entryOf(t.onUnknown)).toBeNull();
    // Each entry lists the remarks its return holds and counts the others of the file, none
    // dropped; a remark only held is named as such.
    const [e1, e2] = await Promise.all([readEntry(t.owner.db, t.p1), readEntry(t.owner.db, t.p2)]);
    expect(e1?.remarks.map((r) => [r.id, r.names])).toEqual([
      [t.general, null],
      [t.onP1, null],
      [t.onUnknown, "P-9"],
    ]);
    expect(e1?.otherRemarks).toEqual({ elsewhere: 1, withFirst: 0 });
    expect(e2?.remarks.map((r) => [r.id, r.names])).toEqual([[t.onP2, null]]);
    expect(e2?.otherRemarks).toEqual({ elsewhere: 1, withFirst: 2 });
    const chains = await readChains(t.owner.db, t.projectId);
    expect(
      Object.fromEntries(chains.map((c) => [c.documentCode, c.returns.map((r) => r.comments)])),
    ).toEqual({ "P-1": [3], "P-2": [1], "Q-1": [0], "Q-2": [1] });
    // An account outside the project learns no route.
    expect(await routes(t.outsider.db, t.sheet)).toEqual(new Map());
    expect(
      await must(t.outsider.db.rpc("remark_returns", { p_comment_ids: [t.onP2, t.general] })),
    ).toEqual([]);
  });

  it("holds each entry on the remarks of its own return", async () => {
    expect(await stateOf(t.owner.db, t.p1)).toMatchObject({ step: "sort", to_sort: 3 });
    expect(await stateOf(t.owner.db, t.p2)).toMatchObject({
      step: "sort",
      to_sort: 1,
      return_document_id: t.sheet,
    });
    await must(t.owner.db.rpc("sort_remarks", { p_comment_ids: [t.onP2], p_action: "rework" }));
    // P-2 is sorted; the remarks the return of P-1 holds do not hold it.
    expect(await stateOf(t.owner.db, t.p2)).toMatchObject({
      step: "drafting",
      to_sort: 0,
      next_index: true,
      open_rework: 1,
    });
    expect(await stateOf(t.owner.db, t.p1)).toMatchObject({ step: "sort", to_sort: 3 });
  });

  it("shows each design office the remarks about its own entry, and the file to neither", async () => {
    const all = [t.general, t.onP1, t.onP2, t.onUnknown];
    expect(await readable(t.do1.db, all)).toEqual([t.general, t.onP1].sort());
    expect(await readable(t.do2.db, all)).toEqual([t.onP2]);
    const first = await returnOf("P-1", t.sheet);
    const second = await returnOf("P-2", t.sheet);
    const returnsOf = async (db: Db) =>
      (await must(db.from("review_return").select("id").eq("document_id", t.sheet)))
        .map((r) => r.id)
        .sort();
    expect(await returnsOf(t.do1.db)).toEqual([first.id]);
    expect(await returnsOf(t.do2.db)).toEqual([second.id]);
    for (const office of [t.do1.db, t.do2.db])
      expect(
        (await must(office.rpc("can_read_document", { p_document_id: t.sheet }))) as boolean,
      ).toBe(false);
    // What the administrator is told each office reads.
    const list = async (partyId: string) =>
      (await must(t.owner.db.rpc("party_read_list", { p_party_id: partyId })))
        .filter((r) => r.item === "comment" || (r.item === "document" && r.id === t.sheet))
        .map((r) => `${r.item}:${r.id}`)
        .sort();
    expect(await list(t.X)).toEqual([`comment:${t.general}`, `comment:${t.onP1}`].sort());
    expect(await list(t.Y)).toEqual([`comment:${t.onP2}`]);
  });

  it("says what a file returns to a member of its project only", async () => {
    const returns = async (db: Db, documentId: string, code: string) =>
      (await must(
        db.rpc("file_returns_code", { p_document_id: documentId, p_code: code }),
      )) as boolean;
    expect(await returns(t.owner.db, t.sheet, "p-2")).toBe(true);
    expect(await returns(t.owner.db, t.sheet, "P-9")).toBe(false);
    expect(await returns(t.checker.db, t.sheet, "P-2")).toBe(true);
    expect(await returns(t.outsider.db, t.sheet, "P-1")).toBe(false);
    expect(await returns(t.outsider.db, t.sheet, "P-2")).toBe(false);
    // An office is answered about a file returned for one of its entries: the routing of the
    // remarks it reads there is the routing everyone reads. About another file, nothing.
    expect(await returns(t.do1.db, t.sheet, "P-2")).toBe(true);
    const foreign = await importSheet("Q-5", "A", [["Sans rapport avec ce bureau.", null]]);
    expect(await returns(t.owner.db, foreign.documentId, "Q-5")).toBe(true);
    expect(await returns(t.do1.db, foreign.documentId, "Q-5")).toBe(false);
    // The return that holds a remark is told to an internal member, never to an office or to
    // an account outside the project, whatever identifiers they name.
    const held = async (db: Db) =>
      (await must(db.rpc("remark_returns", { p_comment_ids: [t.onP1, t.onP2] }))).length;
    expect(await held(t.owner.db)).toBe(2);
    expect(await held(t.do1.db)).toBe(0);
    expect(await held(t.outsider.db)).toBe(0);
  });

  it("sends an office the remarks to rework about its entry only", async () => {
    const packageId = await must(t.owner.db.rpc("send_rework_package", { p_entry_id: t.p2 }));
    const sent = await must(
      t.owner.db.from("rework_package_remark").select("comment_id").eq("package_id", packageId),
    );
    expect(sent.map((r) => r.comment_id)).toEqual([t.onP2]);
    // The package of P-2 is not the package of P-1, though one file returned both. The remark
    // naming a document the file does not return is sorted on P-1, and stays with us.
    await must(
      t.owner.db.rpc("sort_remarks", { p_comment_ids: [t.general, t.onP1], p_action: "rework" }),
    );
    expect(await stateOf(t.owner.db, t.p1)).toMatchObject({ step: "sort", to_sort: 1 });
    expect((await t.owner.db.rpc("send_rework_package", { p_entry_id: t.p1 })).error?.code).toBe(
      WRONG_STEP,
    );
    await must(
      t.owner.db.rpc("sort_remarks", { p_comment_ids: [t.onUnknown], p_action: "rework" }),
    );
    expect(await stateOf(t.owner.db, t.p1)).toMatchObject({ step: "drafting", next_index: true });
    expect(await must(t.do1.db.rpc("design_office_work", { p_project_id: t.projectId }))).toEqual([
      { entry_id: t.p1, index_label: "A", holder: "us", due: false },
    ]);
    const first = await must(t.owner.db.rpc("send_rework_package", { p_entry_id: t.p1 }));
    const firstSent = await must(
      t.owner.db.from("rework_package_remark").select("comment_id").eq("package_id", first),
    );
    expect(firstSent.map((r) => r.comment_id).sort()).toEqual([t.general, t.onP1].sort());
  });

  it("opens no rework for a remark that names a document the file is not attached to", async () => {
    const p7 = await newEntry(t.owner.db, t.projectId, "P-7", {
      work_package_id: t.A,
      kind: "method_statement",
    });
    await must(t.owner.db.rpc("assign_register_entry", { p_entry_id: p7, p_party_id: t.X }));
    await depositByOffice(t.do1.db, p7, "A");
    const alone = await importSheet("P-7", "A", [["À voir sur l'autre document.", "P-0"]]);
    expect(await stateOf(t.owner.db, p7)).toMatchObject({ step: "sort", to_sort: 1 });
    await must(
      t.owner.db.rpc("sort_remarks", { p_comment_ids: alone.comments, p_action: "rework" }),
    );
    // The remark is never sent to the office: sorted as rework, it asks no new index of P-7,
    // and no empty package leaves.
    const after = await stateOf(t.owner.db, p7);
    expect(after).toMatchObject({ to_sort: 0, next_index: false, open_rework: 0 });
    expect(after.step).not.toBe("drafting");
    expect((await t.owner.db.rpc("send_rework_package", { p_entry_id: p7 })).error?.code).toBe(
      WRONG_STEP,
    );
    expect(await must(t.owner.db.from("rework_package").select("id").eq("entry_id", p7))).toEqual(
      [],
    );
  });

  it("records a remark not accepted on the entry and index it is about", async () => {
    const other = await importSheet("P-5", "C", [
      ["Hors sujet pour ce document.", " p-6 "],
      ["Sans document visé.", null],
      ["Autre document, non retourné.", "P-0"],
    ]);
    const p6 = await newEntry(t.owner.db, t.projectId, "P-6", { kind: "method_statement" });
    await must(attach(t.owner.db, other.documentId, "P-6", "D"));
    const [named, unnamed, elsewhere] = other.comments as [string, string, string];
    await must(
      t.owner.db.rpc("sort_remarks", { p_comment_ids: other.comments, p_action: "reply_only" }),
    );
    for (const id of other.comments)
      await must(
        t.owner.db.rpc("refuse_remark", { p_comment_id: id, p_cause: "other", p_note: "Test." }),
      );
    const refusals = await must(
      t.owner.db
        .from("refusal")
        .select("comment_id, entry_id, document_code, index_label")
        .in("comment_id", other.comments),
    );
    expect(refusals).toEqual(
      expect.arrayContaining([
        { comment_id: named, entry_id: p6, document_code: "P-6", index_label: "D" },
        { comment_id: unnamed, entry_id: null, document_code: "P-5", index_label: "C" },
        // The document it names, and no index: the file is not a return of that document.
        { comment_id: elsewhere, entry_id: null, document_code: "P-0", index_label: null },
      ]),
    );
  });

  it("links two remarks of one chain by the returns that hold them", async () => {
    await depositByOffice(t.do2.db, t.p2, "B");
    const next = await importSheet("P-2", "B", [["Le mode de levage manque toujours.", null]]);
    const [again] = next.comments as [string];
    const link = (from: string, to: string) =>
      t.owner.db.from("thread_link").insert({
        project_id: t.projectId,
        from_comment_id: from,
        to_comment_id: to,
        decision: "confirmed",
      });
    // The remarks the return of P-1 holds in the shared file are not of the chain of P-2.
    expect((await link(t.onP1, again)).error?.code).toBe(CHECK_VIOLATION);
    expect((await link(t.onUnknown, again)).error?.code).toBe(CHECK_VIOLATION);
    expect((await link(t.onP2, again)).error).toBeNull();
  });

  it("starts no thread on a remark only held, and lets an earlier one be rejected", async () => {
    const first = await importSheet("Z-1", "A", [
      ["Compléter la note du second document.", "Z-2"],
      ["Reprendre la légende.", null],
    ]);
    const next = await importSheet("Z-1", "B", [["La note du second document manque.", null]]);
    const [held, plain] = first.comments as [string, string];
    const [later] = next.comments as [string];
    const link = (from: string, to: string, decision: "confirmed" | "rejected") =>
      t.owner.db.from("thread_link").insert({
        project_id: t.projectId,
        from_comment_id: from,
        to_comment_id: to,
        decision,
      });
    // The remark names Z-2: the return of Z-1 only holds it, until the file is attached to Z-2.
    expect((await link(held, later, "confirmed")).error?.code).toBe(CHECK_VIOLATION);
    expect((await link(held, later, "rejected")).error?.code).toBe(CHECK_VIOLATION);
    expect((await link(plain, later, "confirmed")).error).toBeNull();
    // A link confirmed before this rule, on a remark that has since moved to the return of the
    // document it names: no chain holds both remarks any more, and the link can still be rejected.
    ownerSql(`set session_replication_role = replica;
      insert into public.thread_link (project_id, from_comment_id, to_comment_id, decision, author_id)
      values ('${t.projectId}', '${held}', '${later}', 'confirmed', '${t.owner.userId}')`);
    await must(attach(t.owner.db, first.documentId, "Z-2", "A"));
    expect((await link(held, later, "confirmed")).error?.code).toBe(CHECK_VIOLATION);
    expect((await link(held, later, "rejected")).error).toBeNull();
  });

  it("attaches the replies of one sheet to the remarks of the file, each listed in its chain", async () => {
    const first = await returnOf("P-1", t.sheet);
    const second = await returnOf("P-2", t.sheet);
    const reply = (ordinal: number, remark: string | null, text: string) => ({
      ordinal,
      anchor: { kind: "cell", sheet: "Visa", cell: `D${ordinal + 2}` },
      reference: null,
      remark_text: remark,
      reply_text: text,
    });
    // One reply sheet answers the returned file: it is imported once, against its first return.
    const replySheet = await must(
      t.owner.db.rpc("import_reply_sheet", {
        p_review_return_id: first.id,
        p_file_name: "reponses.xlsx",
        ...storedAt(t.projectId),
        p_source_entry_count: 3,
        p_skipped_entries: [],
        p_replies: [
          reply(1, "Reprendre le phasage du niveau 1.", "Phasage repris à l'indice B."),
          reply(2, "Préciser le mode de levage.", "Mode de levage précisé à l'indice B."),
          reply(3, null, "Pris en compte."),
        ],
      }),
    );
    const replies = await must(
      t.owner.db.from("reply").select("id").eq("document_id", replySheet).order("ordinal"),
    );
    const [toP1, toP2, toNone] = replies.map((r) => r.id) as [string, string, string];
    const listed = async (db: Db, code: string) => {
      const view = await readChainView(db, t.projectId, code);
      return (view?.replies ?? []).map((r) => ({
        id: r.id,
        returnId: r.returnId,
        remark: r.link?.commentId ?? null,
        state: r.link?.state ?? null,
      }));
    };
    // Each chain lists the replies to its own remarks; one that answers none stays with the
    // return the sheet was imported against.
    expect(await listed(t.owner.db, "P-1")).toEqual([
      { id: toP1, returnId: first.id, remark: t.onP1, state: "proposed" },
      { id: toNone, returnId: first.id, remark: null, state: null },
    ]);
    expect(await listed(t.owner.db, "P-2")).toEqual([
      { id: toP2, returnId: second.id, remark: t.onP2, state: "proposed" },
    ]);
    const link = (replyId: string, commentId: string) =>
      t.owner.db.from("reply_link").insert({
        project_id: t.projectId,
        reply_id: replyId,
        comment_id: commentId,
        method: "similarity",
        decision: "confirmed",
        author_id: t.owner.userId,
      });
    expect((await link(toP2, t.onP2)).error).toBeNull();
    expect((await listed(t.owner.db, "P-2"))[0]).toMatchObject({ id: toP2, state: "confirmed" });
    const view = await readChainView(t.owner.db, t.projectId, "P-2");
    expect(view?.returns.find((r) => r.id === second.id)?.replySheets).toBe(1);
    // Never to a remark of another file.
    const elsewhere = await importSheet("Q-7", "A", [["Remarque d'un autre fichier.", null]]);
    expect((await link(toP2, elsewhere.comments[0] as string)).error?.code).toBe(CHECK_VIOLATION);
  });

  it("tells a document of the file that the reply sheet answers none of its remarks", async () => {
    const file = await importSheet("S-1", "A", [
      ["Reprendre la coupe du local technique.", "S-1"],
      ["Compléter la nomenclature des clapets.", "S-2"],
    ]);
    await must(attach(t.owner.db, file.documentId, "S-2", "A"));
    const first = await returnOf("S-1", file.documentId);
    const second = await returnOf("S-2", file.documentId);
    // The reply sheet of the file answers the remark on S-1 only.
    await must(
      t.owner.db.rpc("import_reply_sheet", {
        p_review_return_id: first.id,
        p_file_name: "reponses-s.xlsx",
        ...storedAt(t.projectId),
        p_source_entry_count: 1,
        p_skipped_entries: [],
        p_replies: [
          {
            ordinal: 1,
            anchor: { kind: "cell", sheet: "Visa", cell: "D3" },
            reference: null,
            remark_text: "Reprendre la coupe du local technique.",
            reply_text: "Coupe reprise à l'indice B.",
          },
        ],
      }),
    );
    // The sheet answers the whole file: S-2 has it too, and its remark is told unanswered
    // rather than left without a signal as if no reply had come.
    const view = await readChainView(t.owner.db, t.projectId, "S-2");
    const ret = view?.returns.find((r) => r.id === second.id);
    expect(ret?.replySheets).toBe(1);
    expect(ret?.remarks.map((r) => r.replySignal)).toEqual(["no_reply_found"]);
    expect(view?.replies).toEqual([]);
  });

  it("tells no remark only held that it was not raised again", async () => {
    const a = await importSheet("H-1", "A", [
      ["Reprendre le calorifuge du réseau.", null],
      ["Le plan Z-9 manque.", "Z-9"],
    ]);
    await importSheet("H-1", "B", [["Ajouter les repères des registres.", null]]);
    const view = await readChainView(t.owner.db, t.projectId, "H-1");
    const first = view?.returns[0];
    expect(first?.remarks.map((r) => [r.id, r.threadSignal])).toEqual([
      [a.comments[0], "not_raised_again"],
      // Held only: it follows no thread of this chain, so the next index says nothing of it.
      [a.comments[1], null],
    ]);
  });

  it("gives an account limited to one work package its return of a shared file, and the replies to it", async () => {
    const limited = await newUser();
    const internal = await must(
      t.owner.db
        .from("party")
        .select("id")
        .eq("project_id", t.projectId)
        .eq("kind", "internal")
        .single(),
    );
    await must(
      t.owner.db.rpc("add_party_member", {
        p_party_id: internal.id,
        p_email: limited.email,
        p_work_package_ids: [t.B],
      }),
    );
    await must(
      t.owner.db.rpc("grant_role", {
        p_project_id: t.projectId,
        p_email: limited.email,
        p_role: "checker",
      }),
    );
    const second = await returnOf("P-2", t.sheet);
    // The return of its own document, not the one of the other work package's.
    const returns = await must(
      limited.db.from("review_return").select("id").eq("document_id", t.sheet),
    );
    expect(returns.map((r) => r.id)).toEqual([second.id]);
    // The return that holds a remark does not depend on who reads it.
    expect(await routes(limited.db, t.sheet)).toEqual(await routes(t.owner.db, t.sheet));
    // The reply sheet was imported against the other return: the account reads the reply
    // attached to its remark, listed in its chain, and no other.
    const replies = await must(limited.db.from("reply").select("reply_text"));
    expect(replies.map((r) => r.reply_text)).toEqual(["Mode de levage précisé à l'indice B."]);
    expect(await readChainView(limited.db, t.projectId, "P-1")).toBeNull();
    const view = await readChainView(limited.db, t.projectId, "P-2");
    expect(view?.replies.map((r) => [r.returnId, r.link?.commentId, r.link?.state])).toEqual([
      [second.id, t.onP2, "confirmed"],
    ]);
    // The assistant cites the file through the return the account reads.
    const sources = await must(
      limited.db.rpc("assistant_sources_at", {
        p_project_id: t.projectId,
        p_as_of: TODAY,
        p_recorded_at: new Date().toISOString(),
      }),
    );
    expect(
      sources
        .filter((s) => s.document_id === t.sheet)
        .map((s) => [s.label_number, s.label_revision]),
    ).toEqual([["P-2", "A"]]);
  });

  it("lets an office read whole a file whose remarks are all about its entries", async () => {
    const p3 = await newEntry(t.owner.db, t.projectId, "P-3", {
      work_package_id: t.A,
      kind: "method_statement",
    });
    const p4 = await newEntry(t.owner.db, t.projectId, "P-4", {
      work_package_id: t.A,
      kind: "method_statement",
    });
    for (const id of [p3, p4])
      await must(t.owner.db.rpc("assign_register_entry", { p_entry_id: id, p_party_id: t.X }));
    const both = await importSheet("P-3", "A", [
      ["Revoir l'ordre des tâches.", "P-3"],
      ["Ajouter le plan de circulation.", "P-4"],
    ]);
    // While the file is not the return of P-4, the office reads its own remark, not the file.
    expect(await readable(t.do1.db, both.comments)).toEqual([both.comments[0]]);
    expect(
      (await must(
        t.do1.db.rpc("can_read_document", { p_document_id: both.documentId }),
      )) as boolean,
    ).toBe(false);
    await must(attach(t.owner.db, both.documentId, "P-4", "A"));
    expect(await readable(t.do1.db, both.comments)).toEqual([...both.comments].sort());
    expect(
      (await must(
        t.do1.db.rpc("can_read_document", { p_document_id: both.documentId }),
      )) as boolean,
    ).toBe(true);
    expect(await readable(t.do2.db, both.comments)).toEqual([]);
  });

  it("lists a document's remarks at the end of a long shared sheet", async () => {
    const [p5, p6] = [
      await newEntry(t.owner.db, t.projectId, "P-50", {
        work_package_id: t.A,
        kind: "method_statement",
      }),
      await newEntry(t.owner.db, t.projectId, "P-51", {
        work_package_id: t.A,
        kind: "method_statement",
      }),
    ];
    for (const id of [p5, p6]) {
      await must(t.owner.db.rpc("assign_register_entry", { p_entry_id: id, p_party_id: t.X }));
      await depositByOffice(t.do1.db, id, "A");
    }
    // More remarks than one answer of the API carries, the last one about the other document.
    const long = await importSheet("P-50", "A", [
      ...Array.from({ length: 1004 }, (_, i) => [`Remarque ${i + 1}.`, null] as [string, null]),
      ["Le phasage de P-51 manque.", "P-51"],
    ]);
    await must(attach(t.owner.db, long.documentId, "P-51", "A"));
    const { id: last } = await must(
      t.owner.db
        .from("comment")
        .select("id")
        .eq("document_id", long.documentId)
        .eq("ordinal", 1005)
        .single(),
    );
    const entry = await readEntry(t.owner.db, p6);
    expect(entry?.remarks.map((r) => r.id)).toEqual([last]);
    expect((await readEntry(t.owner.db, p5))?.remarks).toHaveLength(1004);
    const view = await readChainView(t.owner.db, t.projectId, "P-51");
    expect(view?.returns.flatMap((r) => r.remarks.map((c) => c.id))).toEqual([last]);
  });

  it("gives a long sheet's routes whole, page by page", async () => {
    const long = await importSheet(
      "P-L",
      "A",
      Array.from({ length: 1005 }, (_, i) => [`Remarque ${i + 1}.`, null] as [string, null]),
    );
    const only = await returnOf("P-L", long.documentId);
    const all = await remarkRoutes(t.owner.db, long.documentId);
    expect(all.size).toBe(1005);
    expect([...all.values()].every((r) => r.returnId === only.id && r.about)).toBe(true);
  });
});
