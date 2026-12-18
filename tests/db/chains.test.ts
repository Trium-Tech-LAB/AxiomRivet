import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { importChainFile, readChains } from "@/lib/chains/import.server";
import { compilePattern, matchFiles } from "@/lib/chains/pattern";
import { importCommentFile } from "@/lib/comments/import.server";
import { importSpecificationFile } from "@/lib/specification/import.server";
import { CHAIN_FIXTURE } from "../fixtures/chains";
import { ANNOTATED_PDF, CCTP_NUMBERED } from "../fixtures/expected";
import { type Db, newUser, serviceClient } from "./helpers";

const FILES = join(import.meta.dirname, "../fixtures/files");
const file = (name: string) => ({
  name,
  type: "application/pdf",
  bytes: new Uint8Array(readFileSync(join(FILES, name))),
});

async function newProject(db: Db, name = "Chains") {
  const project = await db.from("project").insert({ name }).select("id").single();
  if (project.error) throw project.error;
  return project.data.id;
}

const selection = () => [
  ...CHAIN_FIXTURE.returns.map((r) => r.file),
  ...CHAIN_FIXTURE.unmatched.map((u) => u.file),
];

function preview() {
  const compiled = compilePattern(CHAIN_FIXTURE.pattern);
  if (!compiled.ok) throw new Error(compiled.error);
  return matchFiles(selection(), compiled);
}

/** Imports the matching files of the selection, as the chains panel does. */
async function importChain(db: Db, projectId: string) {
  const results = [];
  for (const match of preview())
    if (match.ok)
      results.push(await importChainFile(db, projectId, file(match.fileName), match.fields));
  return results;
}

describe("revision chain import", () => {
  it("imports a chain of three revisions with exact counts", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const results = await importChain(db, projectId);
    expect(
      results.map((r) => (r.ok ? [r.sourceEntries, r.created, r.skipped.length] : r.error)),
    ).toEqual(CHAIN_FIXTURE.returns.map((r) => [r.remarks.length, r.remarks.length, 0]));
    const chains = await readChains(db, projectId);
    expect(chains).toHaveLength(1);
    expect(chains[0]?.documentCode).toBe(CHAIN_FIXTURE.documentCode);
    expect(chains[0]?.returns.map((r) => [r.revision, r.reviewCode, r.comments])).toEqual(
      CHAIN_FIXTURE.returns.map((r) => [r.revision, r.reviewCode, r.remarks.length]),
    );
    const documents = await db.from("document").select("id").eq("project_id", projectId);
    expect(documents.data).toHaveLength(CHAIN_FIXTURE.returns.length);
  });

  it("lists the file that does not match with its reason, and imports nothing for it", () => {
    const unmatched = preview().filter((m) => !m.ok);
    expect(unmatched).toEqual(
      CHAIN_FIXTURE.unmatched.map((u) => ({ fileName: u.file, ok: false, reason: u.reason })),
    );
  });

  it("refuses the same file twice for a revision, and takes another reviewer's file for it", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    await importChain(db, projectId);
    const [first] = CHAIN_FIXTURE.returns;
    if (!first) throw new Error("fixture has no return");
    // The same file again: already attached.
    const again = await importChainFile(db, projectId, file(first.file), {
      documentCode: CHAIN_FIXTURE.documentCode,
      revision: first.revision,
      reviewCode: first.reviewCode,
      returnedOn: null,
    });
    expect(again).toEqual({ ok: false, error: "alreadyInChain" });
    // The refused file left nothing behind: no document, no comment to assess.
    const documents = await db.from("document").select("id").eq("project_id", projectId);
    expect(documents.data).toHaveLength(CHAIN_FIXTURE.returns.length);
    const comments = await db.from("comment").select("id").eq("project_id", projectId);
    expect(comments.data).toHaveLength(
      CHAIN_FIXTURE.returns.reduce((n, r) => n + r.remarks.length, 0),
    );
    // Another file for a revision that already has its return: a second reviewer's, kept beside
    // the first (audit lot 4b, part 2).
    const other = await importChainFile(db, projectId, file(ANNOTATED_PDF.file), {
      documentCode: CHAIN_FIXTURE.documentCode,
      revision: first.revision,
      reviewCode: null,
      returnedOn: null,
    });
    expect(other.ok).toBe(true);
    const chains = await readChains(db, projectId);
    expect(chains[0]?.returns).toHaveLength(CHAIN_FIXTURE.returns.length + 1);
    expect(chains[0]?.returns.filter((r) => r.revision === first.revision)).toHaveLength(2);
  });

  it("attaches a PDF imported earlier outside a chain, without duplicating its comments", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const [first] = CHAIN_FIXTURE.returns;
    if (!first) throw new Error("fixture has no return");
    const plain = await importCommentFile(db, projectId, file(first.file), {
      type: "annotated_pdf",
    });
    expect(plain.ok).toBe(true);
    const attached = await importChainFile(db, projectId, file(first.file), {
      documentCode: CHAIN_FIXTURE.documentCode,
      revision: first.revision,
      reviewCode: first.reviewCode,
      returnedOn: "2026-01-15",
    });
    expect(attached).toMatchObject({ ok: true, duplicate: true, created: first.remarks.length });
    const comments = await db.from("comment").select("id").eq("project_id", projectId);
    expect(comments.data).toHaveLength(first.remarks.length);
    const [chain] = await readChains(db, projectId);
    expect(chain?.returns[0]?.returnedOn).toBe("2026-01-15");
  });

  it("leaves documents and comments without a chain working as before", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const plain = await importCommentFile(db, projectId, file(ANNOTATED_PDF.file), {
      type: "annotated_pdf",
    });
    expect(plain).toMatchObject({ ok: true, created: ANNOTATED_PDF.comments.length });
    expect(await readChains(db, projectId)).toEqual([]);
  });

  it("refuses a specification as a review return", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const spec = await importSpecificationFile(db, projectId, file(CCTP_NUMBERED.file));
    if (!spec.ok) throw new Error(spec.error);
    const attached = await db.rpc("attach_review_return", {
      p_document_id: spec.documentId,
      p_document_code: "X-1",
      p_revision: "A",
    });
    expect(attached.error?.message).toMatch(/annotated PDF/);
  });
});

describe("revision chains: isolation between users", () => {
  it("hides one user's chains from another and refuses writes into a foreign project", async () => {
    const alice = await newUser();
    const bob = await newUser();
    const projectId = await newProject(alice.db, "Alice");
    await importChain(alice.db, projectId);
    const documentId = (await readChains(alice.db, projectId))[0]?.returns[0]?.documentId;
    if (!documentId) throw new Error("no chain imported");

    // Positive control: Alice sees her rows.
    expect(
      (await alice.db.from("submission").select("id").eq("project_id", projectId)).data,
    ).toHaveLength(3);
    expect(
      (await alice.db.from("review_return").select("id").eq("project_id", projectId)).data,
    ).toHaveLength(3);
    // Bob sees nothing of them.
    expect((await bob.db.from("submission").select("id").eq("project_id", projectId)).data).toEqual(
      [],
    );
    expect(
      (await bob.db.from("review_return").select("id").eq("project_id", projectId)).data,
    ).toEqual([]);
    expect(await readChains(bob.db, projectId)).toEqual([]);

    // Bob cannot attach Alice's document, nor insert rows in her project.
    const attach = await bob.db.rpc("attach_review_return", {
      p_document_id: documentId,
      p_document_code: "STOLEN",
      p_revision: "Z",
    });
    expect(attach.error).not.toBeNull();
    const submission = await bob.db
      .from("submission")
      .insert({ project_id: projectId, document_code: "STOLEN", revision: "Z" });
    expect(submission.error).not.toBeNull();
    expect(
      (await alice.db.from("submission").select("id").eq("document_code", "STOLEN")).data,
    ).toEqual([]);
  });

  it("refuses a direct insert into a foreign project with one answer, whatever the document", async () => {
    const alice = await newUser();
    const bob = await newUser();
    const projectId = await newProject(alice.db, "Alice");
    await importChain(alice.db, projectId);
    const [chain] = await readChains(alice.db, projectId);
    const attempt = (documentId: string) =>
      bob.db.from("review_return").insert({
        project_id: projectId,
        submission_id: chain?.returns[0]?.submissionId ?? "",
        document_id: documentId,
      });
    const existing = await attempt(chain?.returns[0]?.documentId ?? "");
    const unknown = await attempt("00000000-0000-4000-8000-000000000000");
    expect(existing.error?.code).toBe("42501");
    // Same refusal for an existing foreign document and an unknown id: no existence oracle.
    expect(existing.error?.code).toBe(unknown.error?.code);
    expect(existing.error?.message).toBe(unknown.error?.message);
  });

  it("refuses look-alike fields written around the application", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    for (const document_code of ["DOC ", "D\u0045\u0301S", "DOC\u0007", "X".repeat(201)]) {
      // The table's own check, reached with the server's key: an account inserts no submission by
      // hand, the owner included.
      const inserted = await serviceClient()
        .from("submission")
        .insert({ project_id: projectId, document_code, revision: "A" });
      expect(inserted.error?.code).toBe("23514");
      const byOwner = await db
        .from("submission")
        .insert({ project_id: projectId, document_code, revision: "A" });
      expect(byOwner.error?.code).toBe("42501");
    }
  });

  it("refuses anonymous access to the new tables", async () => {
    const { anonClient } = await import("./helpers");
    const anon = anonClient();
    expect((await anon.from("submission").select("id")).error).not.toBeNull();
    expect((await anon.from("review_return").select("id")).error).not.toBeNull();
    expect(
      (
        await anon.rpc("attach_review_return", {
          p_document_id: "00000000-0000-0000-0000-000000000000",
          p_document_code: "X",
          p_revision: "A",
        })
      ).error,
    ).not.toBeNull();
  });
});

describe("revision chains: insert-only, enforced by triggers", () => {
  it("refuses update and delete even as service role, and lets a project deletion cascade", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    await importChain(db, projectId);
    const service = serviceClient();
    for (const table of ["submission", "review_return"] as const) {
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
      const deleted = await service.from(table).delete().eq("id", row.data.id);
      expect(deleted.error).not.toBeNull();
    }
    const gone = await service.from("project").delete().eq("id", projectId);
    expect(gone.error).toBeNull();
    expect(
      (await service.from("submission").select("id").eq("project_id", projectId)).data,
    ).toEqual([]);
    expect(
      (await service.from("review_return").select("id").eq("project_id", projectId)).data,
    ).toEqual([]);
  });
});
