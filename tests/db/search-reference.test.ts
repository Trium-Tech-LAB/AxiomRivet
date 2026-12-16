// The reference texts of R17 in the vector index (maintainer, 2026-12-16): the search screen reads
// them in hybrid mode, the remark candidates of an assessment never do (AR040: an assessment
// cites only a contract source). Needs Qdrant (`pnpm search:qdrant`); the model is replaced by a
// hashed bag of words (search-helpers.ts). A regulation is held as text in every mode, so these
// tests leave the deployment's R17 settings alone (reference-texts.test.ts switches them).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { searchCandidates } from "@/lib/assessment/assess.server";
import { importReferenceFile } from "@/lib/reference/import.server";
import { vectorCandidates } from "@/lib/search/hybrid.server";
import { collectionFor, completeIndex, indexDocument } from "@/lib/search/index.server";
import { Qdrant } from "@/lib/search/qdrant.server";
import { searchProjectWith } from "@/lib/search/screen.server";
import { md } from "../fixtures/reference";
import { type Db, newUser, serviceClient, storedAt } from "./helpers";
import { hashEmbedder } from "./search-helpers";

const shared = vi.hoisted(() => ({ deps: undefined as unknown }));

// The import indexes with the deployment's model; here, with the hashed stand-in.
vi.mock("@/lib/search/index.server", async (original) => {
  const actual = await original<typeof import("@/lib/search/index.server")>();
  return {
    ...actual,
    indexDocument: (db: Db, documentId: string) =>
      actual.indexDocument(db, documentId, shared.deps as never),
  };
});

const embedder = hashEmbedder(64, randomUUID().slice(0, 8));
const qdrant = new Qdrant();
const deps = { qdrant, embedder: async () => embedder };
shared.deps = deps;
const hybrid = { mode: "hybrid" as const, deps, arms: [] };

const REGULATION = `# FAB-REG-0031 Invented decree on teal shafts

## 1 Purpose

This invented decree exists only to test the vector index of reference texts.

## 2 Obligation

A teal shaft is swept every 7 fabricated weeks by an invented sweeper.
`;

beforeAll(async () => {
  await expect(
    qdrant.version(),
    "Qdrant must run for these tests: pnpm search:qdrant",
  ).resolves.toBeTruthy();
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(async () => {
  const collection = collectionFor(embedder);
  if (await qdrant.exists(collection)) await qdrant.drop(collection);
});

async function projectWithContract(db: Db) {
  const project = await db.from("project").insert({ name: "Reference index" }).select().single();
  if (project.error) throw project.error;
  const document = await db.rpc("import_specification", {
    p_project_id: project.data.id,
    p_file_name: "cctp.pdf",
    ...storedAt(project.data.id),
    p_fragments: [
      {
        ordinal: 0,
        section_path: ["Section 1"],
        article: "1",
        page: 1,
        text: "Les gaines de soufflage sont en acier galvanisé.",
      },
    ],
  });
  if (document.error) throw document.error;
  await indexDocument(db, document.data, deps);
  return project.data.id;
}

async function importRegulation(db: Db, projectId: string) {
  const result = await importReferenceFile(
    db,
    projectId,
    {
      name: "FAB-REG-0031.md",
      type: "text/markdown",
      // The run marker keeps each import a new file; in a section of its own, its random words
      // never enter the vector of the obligation the tests look for.
      bytes: md(`${REGULATION}\n## 9 Run\n\nFabricated run ${randomUUID()}.\n`),
    },
    { kind: "regulation", reference: "FAB-REG-0031" },
  );
  if (!result.ok) throw new Error(result.error);
  const rows = await db
    .from("fragment")
    .select("id, text")
    .eq("document_id", result.documentId)
    .order("ordinal");
  if (rows.error) throw rows.error;
  const swept = rows.data.find((r) => r.text.includes("teal shaft is swept"));
  if (!swept) throw new Error("the regulation's obligation is not a fragment");
  if (swept.text.includes("Fabricated run"))
    throw new Error("the run marker joined the obligation");
  return { documentId: result.documentId, sweptId: swept.id };
}

describe("reference texts in the vector index", () => {
  it("are indexed at import and found by the search screen through their vectors", async () => {
    vi.stubEnv("SEARCH_MODE", "hybrid");
    const { db } = await newUser();
    const projectId = await projectWithContract(db);
    const { sweptId } = await importRegulation(db, projectId);
    // "chimney" is in no fragment: full text finds nothing, only the vectors bring the clause.
    const q = "teal shaft swept weeks chimney";
    const full = await searchProjectWith(db, projectId, { q }, { arms: [], mode: "full_text" });
    expect(full.hits).toEqual([]);
    const found = await searchProjectWith(db, projectId, { q }, hybrid);
    expect(found.search.fallback).toBeNull();
    expect(found.hits[0]).toMatchObject({ id: sweptId, phase: "reference" });
    const reference = await searchProjectWith(db, projectId, { q, phase: "reference" }, hybrid);
    expect(reference.hits[0]?.id).toBe(sweptId);
    const contract = await searchProjectWith(db, projectId, { q, phase: "contract" }, hybrid);
    expect(contract.search.fallback).toBeNull();
    expect(contract.hits.map((h) => h.phase)).not.toContain("reference");
  });

  it("fill the vector depth on a search filtered on reference texts", async () => {
    vi.stubEnv("SEARCH_MODE", "hybrid");
    const { db } = await newUser();
    const projectId = await projectWithContract(db);
    // More contract passages nearer the query than the vector depth (8) holds.
    const near = await db.rpc("import_specification", {
      p_project_id: projectId,
      p_file_name: "cctp-2.pdf",
      ...storedAt(projectId),
      p_fragments: Array.from({ length: 10 }, (_, ordinal) => ({
        ordinal,
        section_path: [`Section ${ordinal + 1}`],
        article: `${ordinal + 1}`,
        page: 1,
        text: `Teal shaft swept weeks chimney, contract line ${ordinal}.`,
      })),
    });
    if (near.error) throw near.error;
    await indexDocument(db, near.data, deps);
    const { sweptId } = await importRegulation(db, projectId);
    // "flue" is in no fragment: full text finds nothing, only the vectors bring the clause.
    const q = "teal shaft swept weeks chimney flue";
    const reference = await searchProjectWith(db, projectId, { q, phase: "reference" }, hybrid);
    expect(reference.search.fallback).toBeNull();
    expect(reference.hits[0]?.id).toBe(sweptId);
  });

  it("never reach the candidates of a remark, which cite only the contract", async () => {
    vi.stubEnv("SEARCH_MODE", "hybrid");
    const { db } = await newUser();
    const projectId = await projectWithContract(db);
    const { sweptId } = await importRegulation(db, projectId);
    const remark = "Is the teal shaft swept every 7 weeks?";
    const result = await searchCandidates(db, projectId, remark, null, hybrid);
    expect(result.search.fallback).toBeNull();
    expect(result.candidates.map((c) => c.id)).not.toContain(sweptId);
    // Asked for, the reference scope reads them back alone.
    const rows = await vectorCandidates(db, projectId, remark, deps, { scope: "reference" });
    expect(rows[0]?.id).toBe(sweptId);
    const contract = await vectorCandidates(db, projectId, remark, deps);
    expect(contract.map((r) => r.id)).not.toContain(sweptId);
  });

  it("are reported stale on the screen only, until the index is completed", async () => {
    const { db } = await newUser();
    const projectId = await projectWithContract(db);
    // Imported in full-text mode: nothing indexed.
    const { sweptId } = await importRegulation(db, projectId);
    const q = "teal shaft swept weeks chimney";
    const stale = await searchProjectWith(db, projectId, { q }, hybrid);
    expect(stale.search.fallback).toBe("index_stale");
    // A search filtered on the contract, and a remark's candidates, do not wait for them.
    const contract = await searchProjectWith(db, projectId, { q, phase: "contract" }, hybrid);
    expect(contract.search.fallback).toBeNull();
    const remark = await searchCandidates(db, projectId, "gaines de soufflage", null, hybrid);
    expect(remark.search.fallback).toBeNull();
    const done = await completeIndex(serviceClient(), deps);
    expect(done.added).toBeGreaterThanOrEqual(1);
    const again = await completeIndex(serviceClient(), deps);
    // Only fragments imported by other test files meanwhile can still be missing.
    expect(again.added).toBeLessThan(done.added);
    const found = await searchProjectWith(db, projectId, { q }, hybrid);
    expect(found.search.fallback).toBeNull();
    expect(found.hits[0]?.id).toBe(sweptId);
  });

  it("count a point written before the phase payload as a contract point", async () => {
    const collection = `${collectionFor(embedder)}_scope`;
    const project = randomUUID();
    const [old, contract, reference] = [randomUUID(), randomUUID(), randomUUID()];
    if (await qdrant.exists(collection)) await qdrant.drop(collection);
    await qdrant.create(collection, 3);
    await qdrant.upsert(collection, [
      { id: old, vector: [1, 0, 0], payload: { project_id: project } },
      { id: contract, vector: [0.9, 0.1, 0], payload: { project_id: project, phase: "contract" } },
      { id: reference, vector: [1, 0, 0], payload: { project_id: project, phase: "reference" } },
    ]);
    try {
      expect(await qdrant.count(collection, project, "contract")).toBe(2);
      expect(await qdrant.count(collection, project, "reference")).toBe(1);
      expect(await qdrant.count(collection, project, "with_reference")).toBe(3);
      const ids = async (scope: "contract" | "reference" | "with_reference") =>
        (await qdrant.search(collection, project, [1, 0, 0], 5, scope)).map((h) => h.id).sort();
      expect(await ids("contract")).toEqual([old, contract].sort());
      expect(await ids("reference")).toEqual([reference]);
      expect(await ids("with_reference")).toEqual([old, contract, reference].sort());
      expect((await qdrant.held(collection, [old, randomUUID()])).sort()).toEqual([old]);
    } finally {
      await qdrant.drop(collection);
    }
  });
});
