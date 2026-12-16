// R142: passages of the contract and of the standards proposed for a passage of a design office
// deliverable. A search is recorded with the caller's rights, a person of the internal party with
// a working role confirms or rejects each pairing, a design office reads and writes none of it.
// The vector side needs Qdrant (`pnpm search:qdrant`); the model is replaced by a hashed bag of
// words (search-helpers.ts). A regulation is held as text in every mode, so the deployment's R17
// settings are left alone.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { readSources } from "@/lib/pairing/read.server";
import { FULL_TEXT_WORDS, fullTextQuery, searchSourcesFor } from "@/lib/pairing/search.server";
import { importReferenceFile } from "@/lib/reference/import.server";
import { collectionFor, indexDocument } from "@/lib/search/index.server";
import { Qdrant } from "@/lib/search/qdrant.server";
import { supabasePublishableKey, supabaseUrl } from "@/lib/supabase-config";
import { md } from "../fixtures/reference";
import { type AccessProject, type Account, accessProject, TERM } from "./access-setup";
import { apiOn, createToken, signer } from "./api-setup";
import { type Db, digest, newUser, ownerSql, storedAt } from "./helpers";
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
      // The run marker keeps each import a new file; in a section of its own, its random words
      // never enter the vector of the obligation the tests look for.
      bytes: md(`${REGULATION}\n## 9 Run\n\nFabricated run ${randomUUID()}.\n`),
    },
    { kind: "regulation", reference: "FAB-REG-0140" },
  );
  if (!regulation.ok) throw new Error(regulation.error);
  const rows = await must(
    p.owner.db.from("fragment").select("id, text").eq("document_id", regulation.documentId),
  );
  swept = rows.find((r) => r.text.includes("teal shaft is swept"))?.id ?? "";
  if (!swept) throw new Error("the regulation's obligation is not a fragment");
  if (rows.find((r) => r.id === swept)?.text.includes("Fabricated run"))
    throw new Error("the run marker joined the obligation");
  await indexDocument(p.owner.db, regulation.documentId, deps);
}, 120_000);

afterAll(async () => {
  const collection = collectionFor(embedder);
  if (await qdrant.exists(collection)) await qdrant.drop(collection);
});

describe("passages proposed for a deliverable (R142)", () => {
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
      document_id: noteId,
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

  it("records nothing for a design office, which holds no role, nor for an API session", async () => {
    const granted = await p.owner.db.rpc("grant_role", {
      p_project_id: p.projectId,
      p_email: p.do1.email,
      p_role: "producer",
    });
    expect(granted.error?.message).toContain("an account of an external party holds no role");
    expect(code(await record(p.do1.db, [cctpA], []))).toBe("42501");
    const [candidate] = await must(record(p.checker.db, [cctpA], []));
    if (!candidate) throw new Error("no candidate");
    const decide = (db: Db) =>
      db.rpc("decide_pairing", { p_candidate_id: candidate.candidate_id, p_decision: "confirmed" });
    expect(code(await decide(p.do1.db))).toBe("AR272");
    // A live API token of the checker: an outside model records and decides nothing.
    const off = await apiOn();
    try {
      const token = await createToken(p.checker.db, {
        scopes: ["read", "analyse"],
        projects: [p.projectId],
      });
      const session = await signer(token);
      if (!session) throw new Error("no session");
      const api = createClient<Database>(supabaseUrl, supabasePublishableKey, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { headers: { Authorization: `Bearer ${session.jwt}` } },
      });
      // The session is live: it reads the project, so a refusal below is the pairing's own.
      expect((await must(api.from("project").select("id").eq("id", p.projectId))).length).toBe(1);
      expect(code(await record(api, [cctpA], []))).toBe("42501");
      // Refused by the API sessions' own guard on writes, before the pairing's checks.
      expect(code(await decide(api))).toBe("42501");
    } finally {
      await off();
    }
  });

  it("hides and refuses a change order's passage once the order is withdrawn", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const orderId = await must(
      p.owner.db.rpc("import_change_order", {
        p_project_id: p.projectId,
        p_file_name: "fm-r142.pdf",
        ...storedAt(p.projectId),
        p_fragments: [{ ordinal: 0, article: "2.1", page: 1, text: `${TERM} amended.` }],
        p_number: `FM-${randomUUID().slice(0, 8)}`,
      }),
    );
    const orderPassage = await fragmentOf(p.owner.db, orderId);
    const status = (value: "submitted" | "accepted" | "withdrawn") =>
      must(
        p.owner.db.rpc("record_change_order_status", {
          p_document_id: orderId,
          p_status: value,
          p_reason: `Recorded ${value}`,
          ...(value === "accepted" && { p_effective_on: today }),
        }),
      );
    await status("submitted");
    await status("accepted");
    const [candidate] = await must(record(p.checker.db, [orderPassage], []));
    if (!candidate) throw new Error("no candidate");
    expect((await readSources(p.checker.db, [orderPassage])).size).toBe(1);
    await status("withdrawn");
    expect((await readSources(p.checker.db, [orderPassage])).size).toBe(0);
    // The sampled audit still reads it as it was proposed.
    expect((await readSources(p.checker.db, [orderPassage], { changeOrders: "all" })).size).toBe(1);
    expect(code(await record(p.checker.db, [orderPassage], []))).toBe("AR271");
    expect(
      code(
        await p.checker.db.rpc("decide_pairing", {
          p_candidate_id: candidate.candidate_id,
          p_decision: "rejected",
        }),
      ),
    ).toBe("AR272");
  });

  it("searches a long passage in full text by its first distinct words, under the timeout", async () => {
    expect(fullTextQuery("Débit débit 4.2.1 l'air, gaines ; débit").split(" ")).toEqual([
      "Débit",
      "4.2.1",
      "l'air",
      "gaines",
    ]);
    // A one-digit article number is kept; a one-letter word is not.
    expect(fullTextQuery("Voir l article 4 du CCTP").split(" ")).toEqual([
      "Voir",
      "article",
      "4",
      "du",
      "CCTP",
    ]);
    const words = Array.from({ length: 900 }, (_, i) => `mot${i}`);
    expect(fullTextQuery(words.join(" ")).split(" ")).toHaveLength(FULL_TEXT_WORDS);
    // 7,000 contract passages and a passage of 5,000 characters sharing their words.
    const { db } = await newUser();
    const project = await must(db.from("project").insert({ name: "Long" }).select("id").single());
    const vocabulary = Array.from({ length: 400 }, (_, i) => `terme${i}`);
    const line = (n: number) =>
      Array.from({ length: 60 }, (_, k) => vocabulary[(n * 7 + k * 13) % vocabulary.length]).join(
        " ",
      );
    for (let piece = 0; piece < 7; piece++) {
      await must(
        db.rpc("import_specification", {
          p_project_id: project.id,
          p_file_name: `cctp-long-${piece}.pdf`,
          ...storedAt(project.id),
          p_fragments: Array.from({ length: 1000 }, (_, ordinal) => ({
            ordinal,
            section_path: ["1"],
            article: null,
            page: 1,
            text: line(piece * 1000 + ordinal),
          })),
        }),
      );
    }
    const passage = vocabulary.join(" ").slice(0, 5000);
    const started = performance.now();
    const found = await searchSourcesFor(db, project.id, passage, { mode: "full_text", arms: [] });
    expect(found.contract.length).toBeGreaterThan(0);
    expect(performance.now() - started).toBeLessThan(8000);
  }, 120_000);
});
