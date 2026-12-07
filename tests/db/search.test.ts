// Step 28: the vector index beside full-text search. Needs Qdrant running at QDRANT_URL
// (`pnpm search:qdrant`); the model is replaced by a hashed bag of words (search-helpers.ts).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { assessProject, searchCandidates } from "@/lib/assessment/assess.server";
import type { AssessmentModel } from "@/lib/llm";
import { vectorCandidates } from "@/lib/search/hybrid.server";
import { collectionFor, indexDocument, rebuildIndex } from "@/lib/search/index.server";
import { type Hit, Qdrant } from "@/lib/search/qdrant.server";
import { type Db, digest, newUser, serviceClient } from "./helpers";
import { hashEmbedder } from "./search-helpers";

const E = String.fromCodePoint(0xe9);
const embedder = hashEmbedder(64, randomUUID().slice(0, 8));
const qdrant = new Qdrant();
const deps = { qdrant, embedder: async () => embedder };

beforeAll(async () => {
  // A clear failure rather than a skip: these tests are part of the suite.
  await expect(
    qdrant.version(),
    "Qdrant must run for these tests: pnpm search:qdrant",
  ).resolves.toBeTruthy();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
afterAll(async () => {
  const collection = collectionFor(embedder);
  if (await qdrant.exists(collection)) await qdrant.drop(collection);
});

async function newProject(db: Db): Promise<string> {
  const project = await db.from("project").insert({ name: "Search test" }).select().single();
  if (project.error) throw project.error;
  return project.data.id;
}

async function addSpecification(db: Db, projectId: string, texts: string[]) {
  const document = await db.rpc("import_specification", {
    p_project_id: projectId,
    p_file_name: "cctp.pdf",
    p_sha256: digest(),
    p_storage_path: `${projectId}/cctp-${randomUUID()}`,
    p_fragments: texts.map((text, ordinal) => ({
      ordinal,
      section_path: [`Section ${ordinal + 1}`],
      article: `${ordinal + 1}`,
      page: ordinal + 1,
      text,
    })),
  });
  if (document.error) throw document.error;
  const rows = await db
    .from("fragment")
    .select("id")
    .eq("document_id", document.data)
    .order("ordinal");
  if (rows.error) throw rows.error;
  return { documentId: document.data, ids: rows.data.map((r) => r.id) };
}

const TEXTS = [
  `Les gaines de soufflage sont en t${E}le d'acier galvanis${E}.`,
  `Le r${E}seau d'eau glac${E}e est calorifug${E} par une mousse ${E}lastom${E}re.`,
  `La centrale de traitement d'air comporte un caisson de filtration F7.`,
];

describe("hybrid search", () => {
  it("never returns another user's fragment through the vector search", async () => {
    const alice = await newUser();
    const bob = await newUser();
    const aliceProject = await newProject(alice.db);
    const bobProject = await newProject(bob.db);
    const mine = await addSpecification(alice.db, aliceProject, TEXTS);
    const theirs = await addSpecification(bob.db, bobProject, TEXTS);
    await indexDocument(alice.db, mine.documentId, deps);
    await indexDocument(bob.db, theirs.documentId, deps);

    const query = `Calorifuge du r${E}seau d'eau glac${E}e ?`;
    const own = await searchCandidates(alice.db, aliceProject, query, null, {
      mode: "hybrid",
      deps,
    });
    expect(own.search).toEqual({ mode: "hybrid", fallback: null });
    expect(own.candidates.length).toBeGreaterThan(0);
    for (const c of own.candidates) expect(mine.ids).toContain(c.id);

    // Bob's project, searched by Alice: nothing, whatever Qdrant holds for it.
    const foreign = await searchCandidates(alice.db, bobProject, query, null, {
      mode: "hybrid",
      deps,
    });
    expect(foreign.candidates).toEqual([]);

    // A Qdrant that answers with Bob's points for Alice's project (a corrupted or hostile
    // index): every hit is read back under Alice's row-level security and dropped.
    const leaky = (ids: string[]) =>
      new (class extends Qdrant {
        override async search(): Promise<Hit[]> {
          return ids.map((id) => ({ id, score: 1 }));
        }
      })();
    const leaked = await vectorCandidates(alice.db, aliceProject, query, {
      qdrant: leaky(theirs.ids),
      embedder: deps.embedder,
    });
    expect(leaked).toEqual([]);
    // Mixed with her own: only hers are kept.
    const mixed = await vectorCandidates(alice.db, aliceProject, query, {
      qdrant: leaky([theirs.ids[0] ?? "", mine.ids[1] ?? "", theirs.ids[2] ?? ""]),
      embedder: deps.embedder,
    });
    expect(mixed.map((r) => r.id)).toEqual([mine.ids[1]]);

    // Another project of the same user, which row-level security alone would let through.
    const secondProject = await newProject(alice.db);
    const second = await addSpecification(alice.db, secondProject, TEXTS);
    await indexDocument(alice.db, second.documentId, deps);
    const crossed = await vectorCandidates(alice.db, aliceProject, query, {
      qdrant: leaky([...second.ids, mine.ids[0] ?? ""]),
      embedder: deps.embedder,
    });
    expect(crossed.map((r) => r.id)).toEqual([mine.ids[0]]);
    const hybrid = await searchCandidates(alice.db, aliceProject, query, null, {
      mode: "hybrid",
      deps,
    });
    for (const c of hybrid.candidates) expect(second.ids).not.toContain(c.id);
  });

  it("indexes two pieces imported at once into a collection neither found", async () => {
    // Its own model, so that the collection does not exist yet; dropped at the end.
    const fresh = hashEmbedder(64, randomUUID().slice(0, 8));
    const freshDeps = { qdrant, embedder: async () => fresh };
    const { db } = await newUser();
    const projectId = await newProject(db);
    const [a, b] = await Promise.all([
      addSpecification(db, projectId, TEXTS.slice(0, 2)),
      addSpecification(db, projectId, TEXTS.slice(2)),
    ]);
    try {
      await expect(
        Promise.all([
          indexDocument(db, a.documentId, freshDeps),
          indexDocument(db, b.documentId, freshDeps),
        ]),
      ).resolves.toEqual([2, 1]);
      await expect(qdrant.count(collectionFor(fresh), projectId)).resolves.toBe(3);
    } finally {
      await qdrant.drop(collectionFor(fresh));
    }
  });

  it("brings a change order's fragments only while the order is in force", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const spec = await addSpecification(db, projectId, TEXTS);
    await indexDocument(db, spec.documentId, deps);
    const order = await db.rpc("import_change_order", {
      p_project_id: projectId,
      p_file_name: "fm-01.pdf",
      p_sha256: digest(),
      p_storage_path: `${projectId}/fm-${randomUUID()}`,
      p_fragments: [
        { ordinal: 0, article: "1", page: 1, text: `Les gaines de soufflage sont en inox.` },
      ],
      p_number: "FM-01",
    });
    if (order.error) throw order.error;
    await indexDocument(db, order.data, deps);
    const fragment = await db.from("fragment").select("id").eq("document_id", order.data).single();
    if (fragment.error) throw fragment.error;
    const ids = async () =>
      (await vectorCandidates(db, projectId, "gaines de soufflage", deps)).map((r) => r.id);

    // Imported, not accepted: indexed, never proposed (a citation of it would be refused).
    expect(await ids()).not.toContain(fragment.data.id);
    const submitted = await db.rpc("record_change_order_status", {
      p_document_id: order.data,
      p_status: "submitted",
      p_reason: "Recorded submitted",
    });
    expect(submitted.error).toBeNull();
    expect(await ids()).not.toContain(fragment.data.id);
    const accepted = await db.rpc("record_change_order_status", {
      p_document_id: order.data,
      p_status: "accepted",
      p_reason: "Recorded accepted",
      p_effective_on: new Date().toISOString().slice(0, 10),
    });
    expect(accepted.error).toBeNull();
    expect(await ids()).toContain(fragment.data.id);
  });

  it("falls back, without stopping, on an answer of Qdrant it does not expect", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const spec = await addSpecification(db, projectId, TEXTS);
    await indexDocument(db, spec.documentId, deps);
    const real = globalThis.fetch;
    for (const answer of [{ points: [{ id: 42, score: 1 }] }, {}, { points: [{ id: "x" }] }]) {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
        String(input).endsWith("/points/query")
          ? new Response(JSON.stringify({ result: answer, status: "ok" }), { status: 200 })
          : real(input, init),
      );
      const result = await searchCandidates(db, projectId, "gaines", null, {
        mode: "hybrid",
        deps,
      });
      expect(result.search.fallback).toBe("qdrant_unavailable");
      vi.restoreAllMocks();
    }
  });

  it("rebuilds the index from Postgres to the same hits", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    // Duplicated clauses score exactly alike: their order must not depend on insertion order.
    const spec = await addSpecification(db, projectId, [
      ...TEXTS,
      `Le local technique est ventil${E} par un d${E}bit d'air neuf de 200 m3/h.`,
      `Les registres coupe-feu sont t${E}l${E}command${E}s.`,
      ...TEXTS,
      `Les registres coupe-feu sont t${E}l${E}command${E}s.`,
    ]);
    await indexDocument(db, spec.documentId, deps);
    const queries = [`gaines galvanis${E}es`, "air neuf du local", "filtration de la centrale"];
    const before = await Promise.all(
      queries.map((q) => vectorCandidates(db, projectId, q, deps).then((r) => r.map((x) => x.id))),
    );
    const rebuilt = await rebuildIndex(serviceClient(), deps);
    expect(rebuilt.collection).toBe(collectionFor(embedder));
    const after = await Promise.all(
      queries.map((q) => vectorCandidates(db, projectId, q, deps).then((r) => r.map((x) => x.id))),
    );
    expect(after).toEqual(before);
    expect(before.flat().length).toBeGreaterThan(0);
    // And again, after a rebuild of this project's points inserted in the reverse order.
    const collection = collectionFor(embedder);
    await qdrant.drop(collection);
    await qdrant.create(collection, embedder.dimension);
    const rows = await db
      .from("fragment")
      .select("id, project_id, text")
      .eq("project_id", projectId)
      .order("id", { ascending: false });
    if (rows.error) throw rows.error;
    const vectors = await embedder.embed(
      rows.data.map((r) => r.text),
      "passage",
    );
    for (const [i, row] of rows.data.entries())
      await qdrant.upsert(collection, [
        { id: row.id, vector: vectors[i] ?? [], payload: { project_id: row.project_id } },
      ]);
    const reversed = await Promise.all(
      queries.map((q) => vectorCandidates(db, projectId, q, deps).then((r) => r.map((x) => x.id))),
    );
    expect(reversed).toEqual(before);
  });

  it("falls back to full text when Qdrant is down, and says so", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    await addSpecification(db, projectId, TEXTS);
    const query = `Calorifuge du r${E}seau d'eau glac${E}e ?`;
    const fullText = await searchCandidates(db, projectId, query, null, { mode: "full_text" });
    const down = await searchCandidates(db, projectId, query, null, {
      mode: "hybrid",
      deps: { qdrant: new Qdrant("http://127.0.0.1:9"), embedder: deps.embedder },
    });
    expect(down.search).toEqual({ mode: "hybrid", fallback: "qdrant_unavailable" });
    expect(down.candidates).toEqual(fullText.candidates);
  });

  it("indexes every fragment of a specification longer than one page of the API", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const texts = Array.from({ length: 1005 }, (_, i) => `Clause ${i} des gaines de soufflage.`);
    const spec = await addSpecification(db, projectId, texts);
    await expect(indexDocument(db, spec.documentId, deps)).resolves.toBe(1005);
    await expect(qdrant.count(collectionFor(embedder), projectId)).resolves.toBe(1005);
    const result = await searchCandidates(db, projectId, "gaines", null, { mode: "hybrid", deps });
    expect(result.search.fallback).toBeNull();
  });

  it("keeps the same hits whatever the insertion order, even across a tie larger than the fetch", async () => {
    const collection = `${collectionFor(embedder)}_tie`;
    const project = randomUUID();
    const ids = Array.from({ length: 100 }, () => randomUUID());
    const hits: string[][] = [];
    for (const order of [ids, [...ids].reverse()]) {
      if (await qdrant.exists(collection)) await qdrant.drop(collection);
      await qdrant.create(collection, 3);
      await qdrant.upsert(
        collection,
        order.map((id) => ({ id, vector: [1, 0, 0], payload: { project_id: project } })),
      );
      hits.push((await qdrant.search(collection, project, [1, 0.1, 0], 8)).map((h) => h.id));
    }
    await qdrant.drop(collection);
    expect(hits[1]).toEqual(hits[0]);
    expect(hits[0]).toEqual([...ids].sort().slice(0, 8));
  });

  it("falls back when the project's fragments are not all indexed", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    await addSpecification(db, projectId, TEXTS); // never indexed
    const result = await searchCandidates(db, projectId, "gaines", null, { mode: "hybrid", deps });
    expect(result.search.fallback).toBe("index_stale");
  });

  it("reports the fallback of an assessment run to the screen", async () => {
    vi.stubEnv("SEARCH_MODE", "hybrid");
    vi.stubEnv("QDRANT_URL", "http://127.0.0.1:9");
    const { db } = await newUser();
    const projectId = await newProject(db);
    const spec = await addSpecification(db, projectId, TEXTS);
    const comment = await db
      .from("comment")
      .insert({
        project_id: projectId,
        document_id: spec.documentId,
        ordinal: 0,
        anchor: { kind: "cell", sheet: "Visa", cell: "B2" },
        original_text: `Calorifuge du r${E}seau d'eau glac${E}e ?`,
      })
      .select("id")
      .single();
    if (comment.error) throw comment.error;
    const silent: AssessmentModel = {
      model: "scripted-test",
      assess: async () => ({
        technical_merit: "undetermined",
        contract_status: "undetermined",
        citations: [],
        proposed_reply: "",
        missing_information: "",
      }),
    };
    const result = await assessProject(db, silent, projectId);
    expect(result.searchFallback).toBe(1);
  });
});
