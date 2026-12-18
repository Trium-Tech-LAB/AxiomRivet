import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { readAsBuilt } from "@/lib/as-built/as-built.server";
import { readChainView } from "@/lib/chains/view.server";
import { readExchanges } from "@/lib/office/office.server";
import { readEntry } from "@/lib/register/register.server";
import { addExternal } from "./access-setup";
import { newUser, noteStored, ownerSql, serviceClient, storedAt } from "./helpers";
import { deposit, event, must, newEntry, registerTeam, stateOf, TODAY } from "./register-setup";

// Audit lot 4b, part 2 (J11): one index of a document may be returned by several files, one per
// reviewer. The file received last decides for the index, even when an earlier file refused it
// (maintainer's choice, 2026-12-09): the latest date of return, then the file attached last. The
// remarks of every file are the entry's, and each file's remarks to rework leave in a package of
// their own.

const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
const WRONG_STEP = "AR005";

type Team = Awaited<ReturnType<typeof registerTeam>>;
type Account = Awaited<ReturnType<typeof newUser>>;
let t: Team & { office: Account; A: string; X: string };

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
async function depositByOffice(entryId: string, index: string) {
  const file = await stored(t.projectId, randomUUID());
  await noteStored(t.office.db, t.projectId, file.sha);
  await must(
    t.office.db.rpc("deposit_index_file", {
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

/** One file returned for an index, with its code and its remarks. */
async function returned(
  code: string,
  index: string,
  reviewCode: string | null,
  remarks: string[],
  on: string | null = TODAY,
) {
  const fileName = `visa-${randomUUID()}.xlsx`;
  const documentId = await must(
    t.owner.db.rpc("import_review_return", {
      p_project_id: t.projectId,
      p_file_name: fileName,
      ...storedAt(t.projectId),
      p_source_entry_count: remarks.length,
      p_skipped_entries: [],
      p_comments: remarks.map((text, i) => ({
        ordinal: i + 1,
        anchor: { kind: "cell", sheet: "Visa", cell: `C${i + 3}` },
        original_text: text,
      })),
      p_document_code: code,
      p_revision: index,
      p_review_code: reviewCode ?? undefined,
      p_returned_on: on ?? undefined,
      p_type: "review_sheet",
    }),
  );
  const [ret, comments] = await Promise.all([
    must(t.owner.db.from("review_return").select("id").eq("document_id", documentId).single()),
    must(t.owner.db.from("comment").select("id").eq("document_id", documentId).order("ordinal")),
  ]);
  return { documentId, fileName, returnId: ret.id, comments: comments.map((c) => c.id) };
}

/** An entry of ours (a drawing), deposited at index A. */
async function ours(code: string) {
  const id = await newEntry(t.owner.db, t.projectId, code, { kind: "drawing" });
  await deposit(t, id, "A");
  return id;
}

const sort = (ids: string[], action: "reply_only" | "rework") =>
  must(t.owner.db.rpc("sort_remarks", { p_comment_ids: ids, p_action: action }));

beforeAll(async () => {
  const team = await registerTeam();
  const office = await newUser();
  const A = await must(
    team.owner.db.rpc("create_work_package", {
      p_project_id: team.projectId,
      p_code: "A",
      p_name: "Lot A",
      p_trade: "hvac",
    }),
  );
  const X = await must(
    team.owner.db.rpc("create_party", { p_project_id: team.projectId, p_name: "BE Exemple" }),
  );
  await addExternal(team.owner.db, X, office.email, [A]);
  for (const [code, meaning] of [
    ["VSO", "accepted"],
    ["VAO", "resubmit"],
    ["REF", "refused"],
  ] as const)
    await must(
      team.owner.db
        .from("review_code_meaning")
        .insert({ project_id: team.projectId, code, meaning })
        .select("id"),
    );
  t = { ...team, office, A, X };
}, 300_000);

describe("an index returned by several files", () => {
  it("takes each reviewer's file for the index, never the same file twice", async () => {
    const entry = await ours("R-1");
    const first = await returned("R-1", "A", "VSO", ["Reprendre le cartouche."]);
    const second = await returned("R-1", "A", "REF", [
      "Revoir le dimensionnement.",
      "Compléter la légende.",
    ]);
    const again = await t.owner.db.rpc("attach_review_return", {
      p_document_id: first.documentId,
      p_document_code: "R-1",
      p_revision: "A",
      p_review_code: "VSO",
      p_returned_on: TODAY,
    });
    expect(again.error?.code).toBe(UNIQUE_VIOLATION);
    // The remarks of both files are the entry's to sort; the file received last decides.
    expect(await stateOf(t.owner.db, entry)).toMatchObject({
      step: "sort",
      to_sort: 3,
      return_count: 2,
      return_id: second.returnId,
      return_document_id: second.documentId,
      latest_code: "REF",
      derived_status: "in_progress",
    });
    const read = await readEntry(t.owner.db, entry);
    expect(read?.returns.map((r) => [r.id, r.fileName, r.code, r.deciding])).toEqual([
      [first.returnId, first.fileName, "VSO", false],
      [second.returnId, second.fileName, "REF", true],
    ]);
    // In the order the files came, each remark with its file.
    expect(read?.remarks.map((r) => [r.id, r.returnId])).toEqual([
      [first.comments[0], first.returnId],
      [second.comments[0], second.returnId],
      [second.comments[1], second.returnId],
    ]);
    expect(read?.otherRemarks).toEqual({ elsewhere: 0, withFirst: 0 });
  });

  it("reads the index as the file received last reads", async () => {
    // Accepted by one reviewer, then to resubmit for another: the index is to resubmit.
    const mixed = await ours("R-2");
    await returned("R-2", "A", "VSO", []);
    const resubmit = await returned("R-2", "A", "VAO", []);
    expect(await stateOf(t.owner.db, mixed)).toMatchObject({
      step: "drafting",
      next_index: true,
      return_id: resubmit.returnId,
      latest_code: "VAO",
      derived_status: "in_progress",
    });
    // Refused by one reviewer, then accepted by another: the last file closes the index. The
    // refusal stays listed with its code.
    const reversed = await ours("R-3");
    const refused = await returned("R-3", "A", "REF", []);
    const acceptedLast = await returned("R-3", "A", "VSO", []);
    expect(await stateOf(t.owner.db, reversed)).toMatchObject({
      step: "done",
      return_id: acceptedLast.returnId,
      latest_code: "VSO",
      derived_status: "validated",
      return_count: 2,
    });
    const read = await readEntry(t.owner.db, reversed);
    expect(read?.returns.map((r) => [r.id, r.code, r.deciding])).toEqual([
      [refused.returnId, "REF", false],
      [acceptedLast.returnId, "VSO", true],
    ]);
    // Received last is the date of the return, not the day the file was attached: an older
    // sheet attached late does not undo the visa that followed it.
    const day = (after: number) =>
      new Date(Date.parse(TODAY) + after * 86_400_000).toISOString().slice(0, 10);
    const dated = await ours("R-4");
    const recent = await returned("R-4", "A", "REF", [], day(-2));
    await returned("R-4", "A", "VSO", [], day(-9));
    expect(await stateOf(t.owner.db, dated)).toMatchObject({
      step: "drafting",
      return_id: recent.returnId,
      latest_code: "REF",
      return_count: 2,
    });
  });

  it("waits for the code of the file received last when nobody read it, and takes it on that file", async () => {
    const entry = await ours("R-5");
    await returned("R-5", "A", "VSO", []);
    const silent = await returned("R-5", "A", null, []);
    // The file received last says nothing readable: the index waits for its code.
    expect(await stateOf(t.owner.db, entry)).toMatchObject({
      step: "code",
      return_id: silent.returnId,
      derived_status: "in_progress",
      derived_reason: "no_code",
    });
    await must(t.owner.db.rpc("record_return_code", { p_entry_id: entry, p_code: "VSO" }));
    const entered = await must(
      t.owner.db
        .from("review_return_code")
        .select("return_id, code")
        .eq("return_id", silent.returnId),
    );
    expect(entered).toEqual([{ return_id: silent.returnId, code: "VSO" }]);
    expect(await stateOf(t.owner.db, entry)).toMatchObject({
      step: "done",
      derived_status: "validated",
    });
    // A refusal that comes later reopens it.
    const late = await returned("R-5", "A", "REF", []);
    expect(await stateOf(t.owner.db, entry)).toMatchObject({
      step: "drafting",
      return_id: late.returnId,
      derived_status: "in_progress",
    });
    // A code nobody read on an earlier file is not asked once a later file is read.
    const other = await ours("R-5b");
    await returned("R-5b", "A", null, []);
    const readable = await returned("R-5b", "A", "VSO", []);
    expect(await stateOf(t.owner.db, other)).toMatchObject({
      step: "done",
      return_id: readable.returnId,
      derived_status: "validated",
    });
  });

  it("sends the design office one package per file, the late file after the others", async () => {
    const entry = await newEntry(t.owner.db, t.projectId, "R-6", {
      work_package_id: t.A,
      kind: "method_statement",
    });
    await must(t.owner.db.rpc("assign_register_entry", { p_entry_id: entry, p_party_id: t.X }));
    await depositByOffice(entry, "A");
    const first = await returned("R-6", "A", "VAO", [
      "Reprendre le phasage.",
      "Dater le document.",
    ]);
    await sort(first.comments, "rework");
    expect(await stateOf(t.owner.db, entry)).toMatchObject({
      step: "drafting",
      next_index: true,
      returns_to_send: 1,
    });
    const sent = await must(t.owner.db.rpc("send_rework_package", { p_entry_id: entry }));
    expect(await stateOf(t.owner.db, entry)).toMatchObject({ returns_to_send: 0 });
    expect((await t.owner.db.rpc("send_rework_package", { p_entry_id: entry })).error?.code).toBe(
      WRONG_STEP,
    );
    // Another reviewer's file arrives after the first package left: sorted, then sent on its own.
    const late = await returned("R-6", "A", "REF", ["Préciser les moyens de levage."]);
    expect(await stateOf(t.owner.db, entry)).toMatchObject({
      step: "sort",
      to_sort: 1,
      return_count: 2,
      returns_to_send: 1,
    });
    await sort(late.comments, "rework");
    // Until it is sent, the office is not asked the next index.
    expect(
      await must(t.office.db.rpc("design_office_work", { p_project_id: t.projectId })),
    ).toEqual([{ entry_id: entry, index_label: "A", holder: "us", due: false }]);
    const file = await stored(t.projectId, randomUUID());
    await noteStored(t.office.db, t.projectId, file.sha);
    const early = await t.office.db.rpc("deposit_index_file", {
      p_entry_id: entry,
      p_index: "B",
      p_file_name: "index-B.pdf",
      p_sha256: file.sha,
      p_byte_size: file.size,
    });
    expect(early.error?.code).toBe(WRONG_STEP);
    const second = await must(t.owner.db.rpc("send_rework_package", { p_entry_id: entry }));
    expect(second).not.toBe(sent);
    const packages = await must(
      t.owner.db
        .from("rework_package")
        .select("id, return_document_id, index_label, rework_package_remark(comment_id)")
        .eq("entry_id", entry)
        .order("created_at"),
    );
    expect(
      packages.map((p) => [
        p.id,
        p.return_document_id,
        p.index_label,
        p.rework_package_remark.map((r) => r.comment_id).sort(),
      ]),
    ).toEqual([
      [sent, first.documentId, "A", [...first.comments].sort()],
      [second, late.documentId, "A", late.comments],
    ]);
    // The office reads the packages of the index together.
    const exchange = (await readExchanges(t.office.db, [entry], false)).get(entry);
    expect(exchange?.rework?.remarks.map((r) => r.id)).toEqual([
      ...first.comments,
      ...late.comments,
    ]);
    // A package sent before packages named their index has none: the office would read the late
    // package alone. The migration gives such a package the index its file returned.
    const together = async () =>
      (await readExchanges(t.office.db, [entry], false))
        .get(entry)
        ?.rework?.remarks.map((r) => r.id);
    ownerSql(`alter table public.rework_package disable trigger rework_package_refuse_update;
      update public.rework_package set index_label = null where id = '${sent}';
      alter table public.rework_package enable trigger rework_package_refuse_update;`);
    expect(await together()).toEqual(late.comments);
    const backfill = readFileSync(
      "supabase/migrations/20270127100000_index_returns.sql",
      "utf8",
    ).match(
      /alter table public\.rework_package disable trigger[\s\S]*?enable trigger rework_package_refuse_update;/,
    )?.[0];
    expect(backfill).toBeDefined();
    ownerSql(backfill as string);
    expect(await together()).toEqual([...first.comments, ...late.comments]);
    expect(
      await must(t.office.db.rpc("design_office_work", { p_project_id: t.projectId })),
    ).toEqual([{ entry_id: entry, index_label: "A", holder: "design_office", due: true }]);
    // Once the office has deposited the next index, index A takes no more file: its remarks
    // would be listed on no screen of the register and sent in no package.
    await depositByOffice(entry, "B");
    const tooLate = await t.owner.db.rpc("import_review_return", {
      p_project_id: t.projectId,
      p_file_name: "visa-tardif.xlsx",
      ...storedAt(t.projectId),
      p_source_entry_count: 1,
      p_skipped_entries: [],
      p_comments: [
        {
          ordinal: 1,
          anchor: { kind: "cell", sheet: "Visa", cell: "C3" },
          original_text: "Remarque arrivée après l'indice suivant.",
        },
      ],
      p_document_code: "R-6",
      p_revision: "A",
      p_review_code: "REF",
      p_returned_on: TODAY,
      p_type: "review_sheet",
    });
    expect(tooLate.error?.code).toBe(WRONG_STEP);
    expect(
      await must(t.owner.db.from("review_return").select("id").eq("document_id", late.documentId)),
    ).toHaveLength(1);
    expect(await stateOf(t.owner.db, entry)).toMatchObject({ index_label: "B", step: "visa" });
  });

  it("sends in one act the packages of the files not sent yet", async () => {
    const entry = await newEntry(t.owner.db, t.projectId, "R-7", {
      work_package_id: t.A,
      kind: "method_statement",
    });
    await must(t.owner.db.rpc("assign_register_entry", { p_entry_id: entry, p_party_id: t.X }));
    await depositByOffice(entry, "A");
    const one = await returned("R-7", "A", "VAO", ["Corriger le repérage."]);
    const two = await returned("R-7", "A", "VAO", ["Ajouter la coupe manquante."]);
    await sort([...one.comments, ...two.comments], "rework");
    expect(await stateOf(t.owner.db, entry)).toMatchObject({ returns_to_send: 2 });
    await must(t.owner.db.rpc("send_rework_package", { p_entry_id: entry }));
    const packages = await must(
      t.owner.db
        .from("rework_package")
        .select("return_document_id, rework_package_remark(comment_id)")
        .eq("entry_id", entry),
    );
    // One act: the packages share their time, so they are compared whatever their order.
    const byFile = (a: [string, string[]], b: [string, string[]]) => a[0].localeCompare(b[0]);
    expect(
      packages
        .map((p): [string, string[]] => [
          p.return_document_id,
          p.rework_package_remark.map((r) => r.comment_id).sort(),
        ])
        .sort(byFile),
    ).toEqual(
      (
        [
          [one.documentId, [...one.comments].sort()],
          [two.documentId, [...two.comments].sort()],
        ] as [string, string[]][]
      ).sort(byFile),
    );
    expect(await stateOf(t.owner.db, entry)).toMatchObject({ returns_to_send: 0 });
  });

  it("lists every remark of the files of an index, past one answer of the API", async () => {
    const entry = await ours("R-80");
    const many = (n: number, who: string) =>
      Array.from({ length: n }, (_, i) => `Remarque ${i + 1} de ${who}.`);
    await returned("R-80", "A", "VAO", many(600, "MOE"));
    await returned("R-80", "A", "VAO", many(600, "BC"));
    const read = await readEntry(t.owner.db, entry);
    expect(read?.remarks).toHaveLength(1200);
    expect(await stateOf(t.owner.db, entry)).toMatchObject({ to_sort: 1200 });
  });

  it("measures one review per index, ended by its last file", async () => {
    const day = (after: number) =>
      new Date(Date.parse(TODAY) + after * 86_400_000).toISOString().slice(0, 10);
    await ours("R-8");
    await returned("R-8", "A", "VSO", [], day(10));
    await returned("R-8", "A", "VAO", [], day(20));
    // The file received last decides, with its own date: when it is not dated, the review is
    // not given the date of another reviewer's file.
    await ours("R-8U");
    await returned("R-8U", "A", "VSO", [], day(-3));
    await returned("R-8U", "A", "VAO", [], null);
    const observed = await must(
      t.owner.db.rpc("duration_observations", {
        p_project_id: t.projectId,
        p_duration: "client_review",
        p_kind: "drawing",
        p_all_packages: true,
        p_today: day(30),
      }),
    );
    expect(observed.filter((o) => o.code === "R-8").map((o) => o.value)).toEqual([20]);
    expect(observed.filter((o) => o.code === "R-8U")).toEqual([]);
  });

  it("dates an accepted index in the as-built file by the file that decides, not another one", async () => {
    // A refusal dated three days ago, then an acceptance received undated: the acceptance
    // decides, and the index shows no return date rather than the refusal's.
    await ours("R-8V");
    await returned("R-8V", "A", "VAO", [], "2025-11-17");
    await returned("R-8V", "A", "VSO", [], null);
    const line = (await readAsBuilt(t.owner.db, t.projectId)).lines.find((l) => l.code === "R-8V");
    expect(line).toMatchObject({ revision: "A", reviewCode: "VSO", returnedOn: null });
  });

  it("follows a remark from the files of an index to those of the next, never between two of one", async () => {
    const entry = await ours("R-9");
    const a1 = await returned("R-9", "A", "VAO", ["Reprendre la coupe sur la gaine technique."]);
    const a2 = await returned("R-9", "A", "VAO", ["Compléter la nomenclature des supports."]);
    for (const kind of ["drafted", "verified", "approved", "deposited"] as const) {
      const db =
        kind === "verified" ? t.checker.db : kind === "approved" ? t.approver.db : t.owner.db;
      const extra = kind === "drafted" ? { index: "B" } : kind === "deposited" ? { on: TODAY } : {};
      // The index is to resubmit: its remarks are sorted before the next index is drafted.
      if (kind === "drafted") await sort([...a1.comments, ...a2.comments], "reply_only");
      const { error } = await event(db, entry, kind, extra);
      if (error) throw new Error(`${kind}: ${error.message}`);
    }
    const b = await returned("R-9", "B", "VAO", [
      "Reprendre la coupe sur la gaine technique.",
      "Compléter la nomenclature des supports.",
    ]);
    const view = await readChainView(t.owner.db, t.projectId, "R-9");
    expect(view?.returns.map((r) => r.label)).toEqual(["A (1/2)", "A (2/2)", "B"]);
    const pairs = (view?.links ?? []).map((l) => `${l.fromId}>${l.toId}`).sort();
    expect(pairs).toEqual(
      [`${a1.comments[0]}>${b.comments[0]}`, `${a2.comments[0]}>${b.comments[1]}`].sort(),
    );
    const link = (from: string, to: string) =>
      t.owner.db.from("thread_link").insert({
        project_id: t.projectId,
        from_comment_id: from,
        to_comment_id: to,
        decision: "confirmed",
      });
    // Two files of one index are one moment of the review: no thread between them.
    expect((await link(a1.comments[0] as string, a2.comments[0] as string)).error?.code).toBe(
      CHECK_VIOLATION,
    );
    expect((await link(a2.comments[0] as string, b.comments[1] as string)).error).toBeNull();
    // A remark raised again twice keeps both successors in the tracking table.
    expect((await link(a1.comments[0] as string, b.comments[0] as string)).error).toBeNull();
    expect((await link(a1.comments[0] as string, b.comments[1] as string)).error).toBeNull();
    const tracked = await readChainView(t.owner.db, t.projectId, "R-9");
    expect(tracked?.threads).toEqual([
      [a1.comments[0], null, b.comments[0]],
      [a1.comments[0], null, b.comments[1]],
      [null, a2.comments[0], b.comments[1]],
    ]);
  });
});
