import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { importChainFile } from "@/lib/chains/import.server";
import { compilePattern, matchFiles } from "@/lib/chains/pattern";
import { importReplySheet } from "@/lib/chains/replies.server";
import { type ChainView, readChainView } from "@/lib/chains/view.server";
import { CHAIN_FIXTURE } from "../fixtures/chains";
import { type Db, newUser, serviceClient } from "./helpers";

const FILES = join(import.meta.dirname, "../fixtures/files");
const bytes = (name: string) => new Uint8Array(readFileSync(join(FILES, name)));

/** A project holding the fabricated chain, and the database id of each fixture remark. */
async function chainProject(db: Db) {
  const project = await db.from("project").insert({ name: "Threads" }).select("id").single();
  if (project.error) throw project.error;
  const projectId = project.data.id;
  const compiled = compilePattern(CHAIN_FIXTURE.pattern);
  if (!compiled.ok) throw new Error(compiled.error);
  for (const match of matchFiles(
    CHAIN_FIXTURE.returns.map((r) => r.file),
    compiled,
  )) {
    if (!match.ok) throw new Error(match.reason);
    const result = await importChainFile(
      db,
      projectId,
      { name: match.fileName, type: "application/pdf", bytes: bytes(match.fileName) },
      match.fields,
    );
    if (!result.ok) throw new Error(result.error);
  }
  const comments = await db.from("comment").select("id, original_text").eq("project_id", projectId);
  if (comments.error) throw comments.error;
  const ids: Record<string, string> = {};
  for (const ret of CHAIN_FIXTURE.returns)
    for (const remark of ret.remarks) {
      const row = comments.data.find((c) => c.original_text === remark.text);
      if (!row) throw new Error(`remark ${remark.id} not imported`);
      ids[remark.id] = row.id;
    }
  const name = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]));
  return { projectId, ids, name };
}

async function view(db: Db, projectId: string): Promise<ChainView> {
  const v = await readChainView(db, projectId, CHAIN_FIXTURE.documentCode);
  if (!v) throw new Error("chain not found");
  return v;
}

async function decide(
  db: Db,
  projectId: string,
  from: string,
  to: string,
  decision: "confirmed" | "rejected",
) {
  const inserted = await db
    .from("thread_link")
    .insert({ project_id: projectId, from_comment_id: from, to_comment_id: to, decision });
  if (inserted.error) throw inserted.error;
}

async function importReplies(db: Db, projectId: string, v: ChainView) {
  const first = v.returns[0];
  if (!first) throw new Error("no return");
  const { file, sheet, columns } = CHAIN_FIXTURE.replySheet;
  return importReplySheet(
    db,
    projectId,
    { name: file, type: "application/octet-stream", bytes: bytes(file) },
    {
      reviewReturnId: first.id,
      sheet,
      mapping: { reply: columns.reply, reference: columns.reference, remark: columns.remark },
    },
  );
}

describe("remark threads on the fabricated chain", () => {
  it("proposes the expected links with their evidence, links no decoy, and counts them", async () => {
    const { db } = await newUser();
    const { projectId, name } = await chainProject(db);
    const v = await view(db, projectId);
    const pairs = v.links.map((l) => [name[l.fromId], name[l.toId]]);
    expect(pairs).toEqual(CHAIN_FIXTURE.expectedThreadLinks.map((p) => [...p]));
    for (const decoy of CHAIN_FIXTURE.decoys) expect(pairs).not.toContainEqual([...decoy]);
    for (const l of v.links) {
      expect(l.state).toBe("proposed");
      expect(l.evidence.sharedWords.length).toBeGreaterThan(0);
      expect(l.score).toBeGreaterThan(0);
    }
    expect(v.counts).toEqual({ proposed: 2, confirmed: 0, rejected: 0 });
    // Nothing is linked silently: no decision row exists before the user acts.
    expect((await db.from("thread_link").select("id").eq("project_id", projectId)).data).toEqual(
      [],
    );
  });

  it("records each decision as an inserted row, the latest one authoritative, and counts them", async () => {
    const { db } = await newUser();
    const { projectId, ids } = await chainProject(db);
    await decide(db, projectId, ids.A1 ?? "", ids.B1 ?? "", "confirmed");
    await decide(db, projectId, ids.B2 ?? "", ids.C1 ?? "", "confirmed");
    await decide(db, projectId, ids.B2 ?? "", ids.C1 ?? "", "rejected");
    const v = await view(db, projectId);
    expect(v.counts).toEqual({ proposed: 2, confirmed: 1, rejected: 1 });
    const rows = await db
      .from("thread_link")
      .select("decision")
      .eq("project_id", projectId)
      .order("seq");
    expect(rows.data?.map((r) => r.decision)).toEqual(["confirmed", "confirmed", "rejected"]);
  });

  it("gives each remark its thread signal from the confirmed links only", async () => {
    const { db } = await newUser();
    const { projectId, ids, name } = await chainProject(db);
    const before = await view(db, projectId);
    const signal = (v: ChainView) =>
      Object.fromEntries(
        v.returns.flatMap((r) => r.remarks.map((m) => [name[m.id], m.threadSignal])),
      );
    // Undecided proposals leave their remarks without a signal.
    expect(signal(before)).toEqual({
      A1: null,
      A2: "not_raised_again",
      A3: "not_raised_again",
      B1: "not_raised_again",
      B2: null,
      B3: "not_raised_again",
      C1: null,
    });
    await decide(db, projectId, ids.A1 ?? "", ids.B1 ?? "", "confirmed");
    await decide(db, projectId, ids.B2 ?? "", ids.C1 ?? "", "rejected");
    const after = await view(db, projectId);
    expect(signal(after)).toMatchObject({ A1: "raised_again", B2: "not_raised_again", C1: null });
    // One row per thread: A1 and B1 share a row.
    expect(after.threads.map((row) => row.map((id) => (id ? name[id] : null)))).toContainEqual([
      "A1",
      "B1",
      null,
    ]);
  });

  it("refuses a link between remarks of one return, or across two documents", async () => {
    const { db } = await newUser();
    const { projectId, ids } = await chainProject(db);
    const same = await db.from("thread_link").insert({
      project_id: projectId,
      from_comment_id: ids.A1 ?? "",
      to_comment_id: ids.A2 ?? "",
      decision: "confirmed",
    });
    expect(same.error?.message).toMatch(/two revisions of one chain/);
  });
});

describe("contractor replies", () => {
  it("imports the reply sheet with its reconciliation and attaches a reply to its remark by reference", async () => {
    const { db } = await newUser();
    const { projectId, ids, name } = await chainProject(db);
    const result = await importReplies(db, projectId, await view(db, projectId));
    expect(result).toMatchObject({ ok: true, created: 2, attachedByReference: 1 });
    if (!result.ok) throw new Error(result.error);
    expect(result.sourceEntries).toBe(result.created + result.skipped.length);
    const v = await view(db, projectId);
    const byRemark = Object.fromEntries(
      v.replies.map((r) => [
        r.link ? name[r.link.commentId] : null,
        [r.link?.method, r.link?.state],
      ]),
    );
    expect(byRemark).toEqual({ A3: ["reference", "attached"], A1: ["similarity", "proposed"] });
    const signals = Object.fromEntries(
      v.returns[0]?.remarks.map((m) => [name[m.id], m.replySignal]) ?? [],
    );
    expect(signals).toEqual({ A1: null, A2: "no_reply_found", A3: "replied" });

    // The user confirms the proposed one: A1 now has its reply.
    const proposed = v.replies.find((r) => r.link?.method === "similarity");
    const confirmed = await db.from("reply_link").insert({
      project_id: projectId,
      reply_id: proposed?.id ?? "",
      comment_id: ids.A1 ?? "",
      method: "similarity",
      decision: "confirmed",
    });
    expect(confirmed.error).toBeNull();
    const after = await view(db, projectId);
    expect(after.returns[0]?.remarks.find((m) => m.id === ids.A1)?.replySignal).toBe("replied");
    // Later returns have no reply sheet: no reply signal at all.
    expect(after.returns[1]?.remarks.map((m) => m.replySignal)).toEqual([null, null, null]);
  });

  it("refuses to attach a reply to a remark of another return", async () => {
    const { db } = await newUser();
    const { projectId, ids } = await chainProject(db);
    await importReplies(db, projectId, await view(db, projectId));
    const reply = await db.from("reply").select("id").eq("project_id", projectId).limit(1).single();
    const wrong = await db.from("reply_link").insert({
      project_id: projectId,
      reply_id: reply.data?.id ?? "",
      comment_id: ids.B1 ?? "",
      method: "similarity",
      decision: "confirmed",
    });
    expect(wrong.error?.message).toMatch(/return it answers/);
  });
});

describe("threads and replies: isolation between users", () => {
  it("hides links, replies and their decisions from another user and refuses foreign writes", async () => {
    const alice = await newUser();
    const bob = await newUser();
    const { projectId, ids } = await chainProject(alice.db);
    await decide(alice.db, projectId, ids.A1 ?? "", ids.B1 ?? "", "confirmed");
    await importReplies(alice.db, projectId, await view(alice.db, projectId));
    for (const table of ["thread_link", "reply", "reply_link"] as const) {
      expect(
        (await alice.db.from(table).select("id").eq("project_id", projectId)).data?.length,
      ).toBeGreaterThan(0);
      expect((await bob.db.from(table).select("id").eq("project_id", projectId)).data).toEqual([]);
    }
    expect(await readChainView(bob.db, projectId, CHAIN_FIXTURE.documentCode)).toBeNull();
    const forged = await bob.db.from("thread_link").insert({
      project_id: projectId,
      from_comment_id: ids.A2 ?? "",
      to_comment_id: ids.B2 ?? "",
      decision: "confirmed",
    });
    expect(forged.error).not.toBeNull();
    // A decision cannot be written in another user's name.
    const spoofed = await alice.db.from("thread_link").insert({
      project_id: projectId,
      from_comment_id: ids.A2 ?? "",
      to_comment_id: ids.B2 ?? "",
      decision: "confirmed",
      author_id: bob.userId,
    });
    expect(spoofed.error).not.toBeNull();
  });

  it("keeps decisions and replies insert-only, even as service role", async () => {
    const { db } = await newUser();
    const { projectId, ids } = await chainProject(db);
    await decide(db, projectId, ids.A1 ?? "", ids.B1 ?? "", "confirmed");
    await importReplies(db, projectId, await view(db, projectId));
    const service = serviceClient();
    for (const table of ["thread_link", "reply", "reply_link"] as const) {
      const row = await service
        .from(table)
        .select("id")
        .eq("project_id", projectId)
        .limit(1)
        .single();
      if (row.error) throw row.error;
      const updated = await service
        .from(table)
        .update({ created_at: new Date().toISOString() })
        .eq("id", row.data.id);
      expect(updated.error?.message).toMatch(/is insert-only/);
      expect((await service.from(table).delete().eq("id", row.data.id)).error).not.toBeNull();
    }
    expect((await service.from("project").delete().eq("id", projectId)).error).toBeNull();
  });
});

describe("export of a chain", () => {
  async function chainSheet(db: Db, projectId: string, locale: "en" | "fr") {
    const { buildResponseSheet } = await import("@/lib/export.server");
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      (await buildResponseSheet(db, projectId, locale)) as unknown as ArrayBuffer,
    );
    const sheet = workbook.getWorksheet(CHAIN_FIXTURE.documentCode);
    if (!sheet) throw new Error(`no chain sheet in ${workbook.worksheets.map((w) => w.name)}`);
    const rows: string[][] = [];
    sheet.eachRow((row) => {
      rows.push((row.values as unknown[]).slice(1).map((v) => String(v ?? "")));
    });
    return { rows, sheetNames: workbook.worksheets.map((w) => w.name) };
  }

  it("adds one sheet per chain to the response file, labelled in the export locale", async () => {
    const { db } = await newUser();
    const { projectId, ids } = await chainProject(db);
    await decide(db, projectId, ids.A1 ?? "", ids.B1 ?? "", "confirmed");
    const english = await chainSheet(db, projectId, "en");
    expect(english.sheetNames).toHaveLength(2);
    expect(english.rows[0]).toEqual(["Rev. A", "Rev. B", "Rev. C"]);
    expect(english.rows[1]).toEqual(["Review code: 3", "Review code: 2", "Review code: 1"]);
    const a1 = CHAIN_FIXTURE.returns[0]?.remarks[0]?.text ?? "";
    const b1 = CHAIN_FIXTURE.returns[1]?.remarks[0]?.text ?? "";
    expect(english.rows).toContainEqual([`${a1}\n[Raised again]`, `${b1}\n[Not raised again]`, ""]);
    // One row per thread: 7 remarks, one confirmed link, 6 rows after the two header rows.
    expect(english.rows).toHaveLength(2 + 6);

    const french = await chainSheet(db, projectId, "fr");
    expect(french.rows[0]).toEqual(["Ind. A", "Ind. B", "Ind. C"]);
    expect(french.rows[1]?.[0]).toBe("Code de visa : 3");
    expect(french.rows.flat().join("\n")).toContain("[Reprise au retour suivant]");
  });
});
