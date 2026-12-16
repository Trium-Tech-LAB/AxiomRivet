// R140: passages of the contract and of the standards proposed for a passage of a design office
// deliverable. A search is recorded with the caller's rights, a person of the internal party with
// a working role confirms or rejects each pairing, a design office reads and writes none of it.
// The vector side needs Qdrant (`pnpm search:qdrant`); the model is replaced by a hashed bag of
// words (search-helpers.ts). A regulation is held as text in every mode, so the deployment's R17
// settings are left alone.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { searchSourcesFor } from "@/lib/pairing/search.server";
import { importReferenceFile } from "@/lib/reference/import.server";
import { collectionFor, indexDocument } from "@/lib/search/index.server";
import { Qdrant } from "@/lib/search/qdrant.server";
import { md } from "../fixtures/reference";
import { type AccessProject, type Account, accessProject, TERM } from "./access-setup";
import { type Db, digest, newUser, ownerSql } from "./helpers";
import { must } from "./register-setup";
import { hashEmbedder } from "./search-helpers";

const embedder = hashEmbedder(64, randomUUID().slice(0, 8));
const qdrant = new Qdrant();
const deps = { qdrant, embedder: async () => embedder };

const REGULATION = `# FAB-REG-0140 Invented decree on teal shafts

## 1 Purpose

This invented decree exists only to test the pairing of deliverable passages.

## 2 Obligation

A teal shaft is swept every 7 fabricated weeks by an invented sweeper.
`;

let p: AccessProject;
let noRole: Account;
let outsider: Account;
/** The deliverable's index (package A) and its passage. */
let noteId = "";
let passageId = "";
/** Contract passages of packages A and B, and the regulation's obligation. */
let cctpA = "";
let cctpB = "";
let swept = "";

const code = (r: { error: { code?: string } | null }) => r.error?.code;

const record = (db: Db, contract: string[], reference: string[], fragment = passageId) =>
  db.rpc("record_pairing_proposal", {
    p_fragment_id: fragment,
    p_mode: "full_text",
    p_contract: contract,
    p_reference: reference,
  });

const fragmentOf = async (db: Db, documentId: string) =>
  (await must(db.from("fragment").select("id").eq("document_id", documentId).order("ordinal")))[0]
    ?.id as string;

beforeAll(async () => {
  await expect(
    qdrant.version(),
    "Qdrant must run for these tests: pnpm search:qdrant",
  ).resolves.toBeTruthy();
  p = await accessProject();
  [noRole, outsider] = await Promise.all([newUser(), newUser()]);
  // An internal member with no working role (all packages, no role granted).
  await must(
    p.owner.db.rpc("add_party_member", { p_party_id: p.parties.internal, p_email: noRole.email }),
  );
  const sha = digest();
  noteId = await must(
    p.owner.db.rpc("import_execution_document", {
      p_project_id: p.projectId,
      p_file_name: "note-a.pdf",
      p_sha256: sha,
      p_storage_path: `${p.projectId}/${sha}`,
      p_fragments: [
        {
          ordinal: 0,
          section_path: ["1 Hypotheses"],
          article: null,
          page: 1,
          text: `Selon le ${TERM}, la teal shaft est ramonee chaque semaine.`,
        },
      ],
      p_entry_id: p.entries.entryA,
      p_index: "A",
    }),
  );
  passageId = await fragmentOf(p.owner.db, noteId);
  cctpA = await fragmentOf(p.owner.db, p.docs.cctpA);
  cctpB = await fragmentOf(p.owner.db, p.docs.cctpB);
  const regulation = await importReferenceFile(
    p.owner.db,
    p.projectId,
    {
      name: "FAB-REG-0140.md",
      type: "text/markdown",
      bytes: md(`${REGULATION}\nFabricated run ${randomUUID()}.\n`),
    },
    { kind: "regulation", reference: "FAB-REG-0140" },
  );
  if (!regulation.ok) throw new Error(regulation.error);
  const rows = await must(
    p.owner.db.from("fragment").select("id, text").eq("document_id", regulation.documentId),
  );
  swept = rows.find((r) => r.text.includes("teal shaft is swept"))?.id ?? "";
  if (!swept) throw new Error("the regulation's obligation is not a fragment");
  await indexDocument(p.owner.db, regulation.documentId, deps);
}, 120_000);

afterAll(async () => {
  const collection = collectionFor(embedder);
  if (await qdrant.exists(collection)) await qdrant.drop(collection);
});

describe("passages proposed for a deliverable (R140)", () => {
  it("proposes the contract passages the caller reads and the regulation's, in full text", async () => {
    const text = `Selon le ${TERM}, the teal shaft is swept.`;
    const full = await searchSourcesFor(p.checker.db, p.projectId, text, {
      mode: "full_text",
      arms: [],
    });
    expect(full.mode).toBe("full_text");
    expect(full.contract).toEqual(expect.arrayContaining([cctpA, cctpB]));
    expect(full.contract).not.toContain(passageId);
    expect(full.contract).not.toContain(swept);
    expect(full.reference).toContain(swept);
    // A limited account of package A is never proposed a piece of package B.
    const limited = await searchSourcesFor(p.limited.db, p.projectId, text, {
      mode: "full_text",
      arms: [],
    });
    expect(limited.contract).toContain(cctpA);
    expect(limited.contract).not.toContain(cctpB);
  });

  it("brings a regulation passage through its vector alone in hybrid mode", async () => {
    // English stop words only: no full-text term, only the hashed vector meets the obligation.
    const hybrid = await searchSourcesFor(p.checker.db, p.projectId, "every by an is", {
      mode: "hybrid",
      deps,
      arms: [],
    });
    expect(hybrid.referenceFallback).toBeNull();
    expect(hybrid.reference[0]).toBe(swept);
    // The contract pieces were never indexed here: that side says so and keeps full text.
    expect(hybrid.contractFallback).toBe("index_stale");
  });

  it("records a search for a person of our party with a working role only", async () => {
    const recorded = await must(record(p.checker.db, [cctpA, cctpB], [swept]));
    expect(recorded.map((c) => [c.side, c.rank])).toEqual([
      ["contract", 1],
      ["contract", 2],
      ["reference", 1],
    ]);
    for (const who of [p.do1, noRole, outsider])
      expect(code(await record(who.db, [cctpA], []))).toBe("42501");
  });

  it("refuses a passage that is not a source the caller reads, or not a deliverable's", async () => {
    // Package B, for an account limited to package A.
    expect(code(await record(p.limited.db, [cctpB], []))).toBe("AR271");
    expect(code(await record(p.limited.db, [cctpA], []))).toBeUndefined();
    // A deliverable's passage, a standard on the contract side, a passage named twice.
    expect(code(await record(p.checker.db, [passageId], []))).toBe("AR271");
    expect(code(await record(p.checker.db, [swept], []))).toBe("AR271");
    expect(code(await record(p.checker.db, [], [cctpA]))).toBe("AR271");
    expect(code(await record(p.checker.db, [cctpA, cctpA], []))).toBe("AR271");
    // A contract passage is not a deliverable's.
    expect(code(await record(p.checker.db, [], [], cctpA))).toBe("AR270");
  });

  it("keeps every decision, the latest per pair holding, and none from a design office", async () => {
    const [candidate] = await must(record(p.checker.db, [cctpA], []));
    if (!candidate) throw new Error("no candidate");
    const decide = (db: Db, decision: string) =>
      db.rpc("decide_pairing", { p_candidate_id: candidate.candidate_id, p_decision: decision });
    await must(decide(p.checker.db, "confirmed"));
    await must(decide(p.checker.db, "rejected"));
    const rows = await must(
      p.checker.db
        .from("pairing_decision")
        .select("id, decision")
        .eq("fragment_id", passageId)
        .eq("source_fragment_id", cctpA)
        .order("seq", { ascending: false }),
    );
    expect(rows.map((r) => r.decision).slice(0, 2)).toEqual(["rejected", "confirmed"]);
    expect(code(await decide(p.checker.db, "validated"))).toBe("23514");
    for (const who of [p.do1, noRole, outsider])
      expect(code(await decide(who.db, "confirmed"))).toBe("AR272");
    // Insert-only, and never written past the functions.
    const update = await p.owner.db
      .from("pairing_decision")
      .update({ decision: "confirmed" })
      .eq("id", rows[0]?.id ?? "");
    expect(update.error).not.toBeNull();
    const insert = await p.owner.db.from("pairing_decision").insert({
      project_id: p.projectId,
      candidate_id: candidate.candidate_id,
      fragment_id: passageId,
      source_fragment_id: cctpA,
      decision: "confirmed",
    });
    expect(insert.error).not.toBeNull();
  });

  it("is read by our party only, each passage under the reader's rights", async () => {
    await must(record(p.checker.db, [cctpA, cctpB], [swept]));
    for (const who of [p.do1, outsider]) {
      expect(await must(who.db.from("pairing_proposal").select("id"))).toEqual([]);
      expect(await must(who.db.from("pairing_candidate").select("id"))).toEqual([]);
      expect(await must(who.db.from("pairing_decision").select("id"))).toEqual([]);
    }
    const seen = await must(
      p.limited.db
        .from("pairing_candidate")
        .select("source_fragment_id")
        .eq("fragment_id", passageId),
    );
    const sources = seen.map((c) => c.source_fragment_id);
    expect(sources).toContain(cctpA);
    expect(sources).not.toContain(cctpB);
  });

  it("takes feedback on a proposed passage and lets the sampled audit draw it", async () => {
    const [candidate] = await must(record(p.checker.db, [cctpA], []));
    if (!candidate) throw new Error("no candidate");
    await must(
      p.checker.db.rpc("send_feedback", {
        p_subject_kind: "deliverable_pairing",
        p_subject_id: candidate.candidate_id,
        p_category: "wrong",
      }),
    );
    const refused = await p.do1.db.rpc("send_feedback", {
      p_subject_kind: "deliverable_pairing",
      p_subject_id: candidate.candidate_id,
      p_category: "wrong",
    });
    expect(refused.error).not.toBeNull();
    // Feedback is read by the project's reviewers, not by its author: read as the database owner.
    expect(
      ownerSql(
        `select subject_key || '/' || subject_version from public.feedback
          where subject_id = '${candidate.candidate_id}'`,
      ),
    ).toBe("deliverable_pairing/1");
    const drawn = ownerSql(
      `select count(*) from public.audit_population('${p.projectId}', now() - interval '1 hour',
        now() + interval '1 hour') a where a.result_kind = 'deliverable_pairing'
        and a.result_id = '${candidate.candidate_id}'`,
    );
    expect(drawn).toBe("1");
  });
});
