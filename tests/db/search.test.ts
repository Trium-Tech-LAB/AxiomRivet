// Step 28: the vector index beside full-text search. Needs Qdrant running at QDRANT_URL
// (`pnpm search:qdrant`); the model is replaced by a hashed bag of words (search-helpers.ts).
import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { assessProject, searchCandidates } from "@/lib/assessment/assess.server";
import type { AssessmentModel } from "@/lib/llm";
import { vectorCandidates } from "@/lib/search/hybrid.server";
import { collectionFor, indexDocument, rebuildIndex } from "@/lib/search/index.server";
import { type Hit, Qdrant } from "@/lib/search/qdrant.server";
import { type Db, digest, newUser, serviceClient } from "./helpers";
import { hashEmbedder } from "./search-helpers";

const E = String.fromCodePoint(0xe9);
const embedder = hashEmbedder();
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
    class Leaky extends Qdrant {
      override async search(): Promise<Hit[]> {
        return theirs.ids.map((id) => ({ id, score: 1 }));
      }
    }
    const leaked = await vectorCandidates(alice.db, aliceProject, query, {
      qdrant: new Leaky(),
      embedder: deps.embedder,
    });
    expect(leaked).toEqual([]);
  });

  it("rebuilds the index from Postgres to the same hits", async () => {
    const { db } = await newUser();
    const projectId = await newProject(db);
    const spec = await addSpecification(db, projectId, [
      ...TEXTS,
      `Le local technique est ventil${E} par un d${E}bit d'air neuf de 200 m3/h.`,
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
