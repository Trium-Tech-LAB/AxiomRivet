import type { SupabaseClient } from "@supabase/supabase-js";
import { CONTRACT_PHASES } from "../contract/kinds";
import type { Database } from "../database.types";
import { type Embedder, localEmbedder } from "./embedder.server";
import { type Point, Qdrant } from "./qdrant.server";

type Client = SupabaseClient<Database>;

/** What the index needs, injectable so that tests run without the model. */
export interface IndexDeps {
  qdrant?: Qdrant;
  embedder?: () => Promise<Embedder>;
}

export const resolveDeps = (deps: IndexDeps = {}) => ({
  qdrant: deps.qdrant ?? new Qdrant(),
  embedder: deps.embedder ?? localEmbedder,
});

/**
 * What a point is made of: raise it when the passage text, its prefix or the pooling change, so
 * that an index built the old way is never queried the new way.
 */
const INDEX_SCHEMA = "v1";

/** One collection per index schema, model and pinned files. */
export function collectionFor(embedder: Pick<Embedder, "id">): string {
  return `fragment_${INDEX_SCHEMA}_${embedder.id.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
}

/**
 * The phases the index holds: the contract, its change orders, and the regulations and standards
 * a deployment holds the text of (R17's `licensed_text`; maintainer, 2026-12-16). Embeddings are
 * computed on the machine and a point holds no text. Every other phase, and the tender file,
 * stays out of the index: Qdrant knows no read right, and a hit is only ever read back under the
 * caller's row-level security.
 */
export const INDEXED_PHASES = [...CONTRACT_PHASES, "reference"] as const;

const BATCH = 32;
/** Rows per request, the API's max_rows. */
const PAGE = 1000;

type FragmentRow = { id: string; project_id: string; text: string; phase: string };

async function upsertFragments(
  qdrant: Qdrant,
  embedder: Embedder,
  collection: string,
  fragments: FragmentRow[],
): Promise<void> {
  for (let i = 0; i < fragments.length; i += BATCH) {
    const batch = fragments.slice(i, i + BATCH);
    const vectors = await embedder.embed(
      batch.map((f) => f.text),
      "passage",
    );
    const points: Point[] = batch.map((f, j) => ({
      id: f.id,
      vector: vectors[j] ?? [],
      payload: { project_id: f.project_id, phase: f.phase },
    }));
    await qdrant.upsert(collection, points);
  }
}

async function ensureCollection(qdrant: Qdrant, embedder: Embedder): Promise<string> {
  const collection = collectionFor(embedder);
  if (!(await qdrant.exists(collection)))
    try {
      await qdrant.create(collection, embedder.dimension);
    } catch (error) {
      // Two imports at once both see no collection: the second creation is refused (409), and
      // the collection the first one created serves both.
      if (!(await qdrant.exists(collection))) throw error;
    }
  return collection;
}

/**
 * Adds the fragments of one imported specification to the index, read as the importing user. An
 * upsert by fragment id: indexing twice changes nothing.
 */
export async function indexDocument(
  supabase: Client,
  documentId: string,
  deps: IndexDeps = {},
): Promise<number> {
  const { qdrant, embedder: load } = resolveDeps(deps);
  const embedder = await load();
  const collection = await ensureCollection(qdrant, embedder);
  let total = 0;
  // Paged: the API returns at most max_rows (1000) rows per request.
  for (let from = 0; ; from += PAGE) {
    const page = await supabase
      .from("live_fragment")
      .select("id, project_id, text, phase")
      .eq("document_id", documentId)
      .in("phase", INDEXED_PHASES)
      .order("ordinal")
      .order("part")
      .range(from, from + PAGE - 1);
    if (page.error) throw new Error(page.error.message);
    await upsertFragments(qdrant, embedder, collection, page.data);
    total += page.data.length;
    if (page.data.length < PAGE) break;
  }
  return total;
}

/**
 * Adds to the index of the current model the fragments of Postgres it does not hold yet, without
 * dropping it: a new indexed phase, or pieces imported while Qdrant was down, are indexed without
 * embedding again every fragment already there. Fragments removed since are not taken out; a full
 * rebuild does that. Run with the server's own client (`pnpm search:reindex --missing`).
 */
export async function completeIndex(
  db: Client,
  deps: IndexDeps = {},
): Promise<{ collection: string; fragments: number; added: number }> {
  const { qdrant, embedder: load } = resolveDeps(deps);
  const embedder = await load();
  const collection = await ensureCollection(qdrant, embedder);
  let total = 0;
  let added = 0;
  for (let from = 0; ; from += PAGE) {
    const page = await db
      .from("live_fragment")
      .select("id, project_id, text, phase")
      .in("phase", INDEXED_PHASES)
      .order("id")
      .range(from, from + PAGE - 1);
    if (page.error) throw new Error(page.error.message);
    const held = new Set(
      await qdrant.held(
        collection,
        page.data.map((f) => f.id),
      ),
    );
    const missing = page.data.filter((f) => !held.has(f.id));
    await upsertFragments(qdrant, embedder, collection, missing);
    total += page.data.length;
    added += missing.length;
    if (page.data.length < PAGE) break;
  }
  return { collection, fragments: total, added };
}

/**
 * Drops the index of the current model and builds it again from every fragment in Postgres. Run
 * with the server's own client (`pnpm search:reindex`): the index holds every project, and every
 * hit is read back under the user's row-level security before use.
 */
export async function rebuildIndex(
  db: Client,
  deps: IndexDeps = {},
): Promise<{ collection: string; fragments: number }> {
  const { qdrant, embedder: load } = resolveDeps(deps);
  const embedder = await load();
  const collection = collectionFor(embedder);
  if (await qdrant.exists(collection)) await qdrant.drop(collection);
  await qdrant.create(collection, embedder.dimension);
  let total = 0;
  for (let from = 0; ; from += PAGE) {
    const page = await db
      .from("live_fragment")
      .select("id, project_id, text, phase")
      .in("phase", INDEXED_PHASES)
      .order("id")
      .range(from, from + PAGE - 1);
    if (page.error) throw new Error(page.error.message);
    await upsertFragments(qdrant, embedder, collection, page.data);
    total += page.data.length;
    if (page.data.length < PAGE) break;
  }
  return { collection, fragments: total };
}
