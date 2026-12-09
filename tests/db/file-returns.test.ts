import { createHash, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { readChains } from "@/lib/chains/import.server";
import { readEntry } from "@/lib/register/register.server";
import { addExternal } from "./access-setup";
import { type Db, newUser, ownerSql, serviceClient, storedAt } from "./helpers";
import { event, must, newEntry, registerTeam, stateOf, TODAY } from "./register-setup";

// Audit lot 4b (J11): one returned file may answer several documents. Each (file, index of a
// document) is a return; a remark goes to the return of the document it names, a remark that names
// none stays with the file's first return, and a remark naming a document the file does not return
// is routed nowhere and counted apart.

const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
const OTHER_INDEX = "AR116";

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

/** The remarks of a file each with the return it is routed to, as the caller reads them. */
async function routes(db: Db, documentId: string) {
  const rows = await must(db.rpc("document_remark_routes", { p_document_id: documentId }));
  return new Map(rows.map((r) => [r.comment_id, r.return_id]));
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
    ["Préciser le mode de levage.", " P-2 "],
    ["Document non reçu.", "P-9"],
  ]);
  const [general, onP1, onP2, onUnknown] = sheet.comments as [string, string, string, string];
  t = { ...t, sheet: sheet.documentId, general, onP1, onP2, onUnknown };
}, 300_000);

describe("a returned file answering several documents", () => {
  it("leaves a remark naming a document the file does not return routed nowhere", async () => {
    const first = await returnOf("P-1", t.sheet);
    expect(first.first_of_file).toBe(true);
    expect(await routes(t.owner.db, t.sheet)).toEqual(
      new Map([
        [t.general, first.id],
        [t.onP1, first.id],
        [t.onP2, null],
        [t.onUnknown, null],
      ]),
    );
    // The entry counts the remarks routed to it, not every row of the file.
    expect(await stateOf(t.owner.db, t.p1)).toMatchObject({
      step: "sort",
      to_sort: 2,
      return_id: first.id,
      return_document_id: t.sheet,
    });
    expect(await stateOf(t.owner.db, t.p2)).toMatchObject({ step: "visa", return_id: null });
    expect(entryOf(t.onP2)).toBeNull();
  });

  it("attaches the file to an index of each document it reviews, never to two of one", async () => {
    await must(attach(t.owner.db, t.sheet, "P-2", "A"));
    expect((await attach(t.owner.db, t.sheet, "P-2", "A")).error?.code).toBe(UNIQUE_VIOLATION);
    // A file states one index of a document: it is not the return of another one.
    expect((await attach(t.owner.db, t.sheet, "P-1", "B")).error?.code).toBe(OTHER_INDEX);
    expect((await attach(t.owner.db, t.sheet, "P-2", "B")).error?.code).toBe(OTHER_INDEX);
    const first = await returnOf("P-1", t.sheet);
    const second = await returnOf("P-2", t.sheet);
    expect([first.first_of_file, second.first_of_file]).toEqual([true, false]);
    // Whatever a caller writes, the first return of a file stays the first.
    const forged = await t.owner.db.from("review_return").insert({
      project_id: t.projectId,
      submission_id: (
        await must(
          t.owner.db
            .from("submission")
            .insert({ project_id: t.projectId, document_code: "P-7", revision: "A" })
            .select("id")
            .single(),
        )
      ).id,
      document_id: t.sheet,
      first_of_file: true,
    });
    expect(forged.error).toBeNull();
    expect((await returnOf("P-7", t.sheet)).first_of_file).toBe(false);
  });

  it("routes each remark to the return of the document it names, the others to the first", async () => {
    const first = await returnOf("P-1", t.sheet);
    const second = await returnOf("P-2", t.sheet);
    expect(await routes(t.owner.db, t.sheet)).toEqual(
      new Map([
        [t.general, first.id],
        [t.onP1, first.id],
        [t.onP2, second.id],
        [t.onUnknown, null],
      ]),
    );
    const view = await must(
      t.owner.db
        .from("return_remark")
        .select("comment_id, return_id, document_code, revision")
        .eq("document_id", t.sheet)
        .order("document_code"),
    );
    expect(view).toEqual([
      expect.objectContaining({ document_code: "P-1", revision: "A", return_id: first.id }),
      expect.objectContaining({ document_code: "P-1", revision: "A", return_id: first.id }),
      { comment_id: t.onP2, return_id: second.id, document_code: "P-2", revision: "A" },
    ]);
    expect(entryOf(t.onP2)).toBe(t.p2);
    expect(entryOf(t.general)).toBe(t.p1);
    expect(entryOf(t.onUnknown)).toBeNull();
    // Each entry lists its own remarks and counts the others of the file apart, none dropped.
    const [e1, e2] = await Promise.all([readEntry(t.owner.db, t.p1), readEntry(t.owner.db, t.p2)]);
    expect(e1?.remarks.map((r) => r.id)).toEqual([t.general, t.onP1]);
    expect(e1?.otherRemarks).toEqual({
      elsewhere: 1,
      unrouted: [{ document: "P-9", remarks: 1 }],
    });
    expect(e2?.remarks.map((r) => r.id)).toEqual([t.onP2]);
    expect(e2?.otherRemarks).toEqual({
      elsewhere: 2,
      unrouted: [{ document: "P-9", remarks: 1 }],
    });
    const chains = await readChains(t.owner.db, t.projectId);
    expect(
      Object.fromEntries(chains.map((c) => [c.documentCode, c.returns.map((r) => r.comments)])),
    ).toEqual({ "P-1": [2], "P-2": [1], "P-7": [0] });
    // An account outside the project learns no route.
    expect(await routes(t.outsider.db, t.sheet)).toEqual(new Map());
    expect(
      await must(t.outsider.db.rpc("remark_returns", { p_comment_ids: [t.onP2, t.general] })),
    ).toEqual([]);
  });

  it("holds each entry on its own remarks", async () => {
    expect(await stateOf(t.owner.db, t.p1)).toMatchObject({ step: "sort", to_sort: 2 });
    expect(await stateOf(t.owner.db, t.p2)).toMatchObject({
      step: "sort",
      to_sort: 1,
      return_document_id: t.sheet,
    });
    await must(t.owner.db.rpc("sort_remarks", { p_comment_ids: [t.onP2], p_action: "rework" }));
    // P-2 is sorted; the remarks of P-1 and the one routed nowhere do not hold it.
    expect(await stateOf(t.owner.db, t.p2)).toMatchObject({
      step: "drafting",
      to_sort: 0,
      next_index: true,
      open_rework: 1,
    });
    expect(await stateOf(t.owner.db, t.p1)).toMatchObject({ step: "sort", to_sort: 2 });
  });

  it("shows each design office the remarks of its own entry, and the file to neither", async () => {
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

  it("sends an office the remarks to rework of its entry only", async () => {
    const packageId = await must(t.owner.db.rpc("send_rework_package", { p_entry_id: t.p2 }));
    const sent = await must(
      t.owner.db.from("rework_package_remark").select("comment_id").eq("package_id", packageId),
    );
    expect(sent.map((r) => r.comment_id)).toEqual([t.onP2]);
    // The package of P-2 is not the package of P-1, though one file returned both.
    await must(
      t.owner.db.rpc("sort_remarks", { p_comment_ids: [t.general, t.onP1], p_action: "rework" }),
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

  it("records a remark not accepted on the entry and index it is routed to", async () => {
    const other = await importSheet("P-5", "C", [
      ["Hors sujet pour ce document.", "P-6"],
      ["Sans document visé.", null],
    ]);
    const p6 = await newEntry(t.owner.db, t.projectId, "P-6", { kind: "method_statement" });
    await must(attach(t.owner.db, other.documentId, "P-6", "D"));
    const [named, unnamed] = other.comments as [string, string];
    await must(
      t.owner.db.rpc("sort_remarks", { p_comment_ids: [named, unnamed], p_action: "reply_only" }),
    );
    for (const id of [named, unnamed])
      await must(
        t.owner.db.rpc("refuse_remark", { p_comment_id: id, p_cause: "other", p_note: "Test." }),
      );
    const refusals = await must(
      t.owner.db
        .from("refusal")
        .select("comment_id, entry_id, document_code, index_label")
        .in("comment_id", [named, unnamed]),
    );
    expect(refusals).toEqual(
      expect.arrayContaining([
        { comment_id: named, entry_id: p6, document_code: "P-6", index_label: "D" },
        { comment_id: unnamed, entry_id: null, document_code: "P-5", index_label: "C" },
      ]),
    );
  });

  it("links two remarks of one chain by the returns they are routed to", async () => {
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
    // The remark of P-1 in the shared file is not of the chain of P-2.
    expect((await link(t.onP1, again)).error?.code).toBe(CHECK_VIOLATION);
    expect((await link(t.onUnknown, again)).error?.code).toBe(CHECK_VIOLATION);
    expect((await link(t.onP2, again)).error).toBeNull();
  });

  it("lets an office read whole a file whose remarks all go to its entries", async () => {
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
    // While the remark of P-4 is routed nowhere, the office reads its own remark, not the file.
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
});
