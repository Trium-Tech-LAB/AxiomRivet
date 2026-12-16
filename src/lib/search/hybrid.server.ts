import type { SupabaseClient } from "@supabase/supabase-js";
import { CONTRACT_PHASES } from "../contract/kinds";
import type { Database } from "../database.types";
import { serviceClient } from "../service.server";
import { RRF_K, VECTOR_DEPTH } from "./config";
import { ModelUnavailableError } from "./embedder.server";
import { collectionFor, INDEXED_PHASES, type IndexDeps, resolveDeps } from "./index.server";
import { type PointScope, QdrantUnavailableError } from "./qdrant.server";

type Client = SupabaseClient<Database>;

const REFERENCE_PHASE = ["reference"] as const;

/** Why a hybrid search answered with full text alone. */
export type FallbackReason = "qdrant_unavailable" | "model_unavailable" | "index_stale";

export class VectorSearchUnavailable extends Error {
  constructor(
    readonly reason: FallbackReason,
    message: string,
  ) {
    super(message);
  }
}

export type VectorRow = {
  id: string;
  section_path: string[];
  article: string | null;
  page: number | null;
  text: string;
  piece_kind: string | null;
  sheet: string | null;
  row_number: number | null;
};

/**
 * The nearest fragments of a project for a query, best first. Qdrant only proposes fragment ids;
 * each one is read back from Postgres as the caller, under row-level security and filtered on the
 * project again, so a point of another project, or of a fragment the caller cannot read, is
 * dropped. Qdrant is never a security boundary.
 */
export async function vectorCandidates(
  supabase: Client,
  projectId: string,
  query: string,
  deps: IndexDeps = {},
  options: {
    /**
     * Which change orders' fragments come back: those in force now (the default, for a citation),
     * or all of them, for a caller that applies its own date to what it reads back (the search
     * screen, whose date filter may be in the future).
     */
    changeOrders?: "in_force_now" | "all";
    /**
     * The contract and its change orders (the default: an assessment cites only a contract source
     * in force, AR040), the reference texts of R17 alone, or both (the search screen; maintainer,
     * 2026-12-16).
     */
    scope?: PointScope;
  } = {},
): Promise<VectorRow[]> {
  const scope = options.scope ?? "contract";
  const phases =
    scope === "contract"
      ? CONTRACT_PHASES
      : scope === "reference"
        ? REFERENCE_PHASE
        : INDEXED_PHASES;
  const { qdrant, embedder: load } = resolveDeps(deps);
  try {
    const embedder = await load();
    const collection = collectionFor(embedder);
    // An index that misses fragments of the project (imported while Qdrant was down, or never
    // rebuilt) would silently weaken the search: it is reported as a fallback instead. Only the
    // phases of the scope count, so a reference text not indexed yet leaves the contract search
    // of an assessment hybrid. The count is
    // the project's, read with the service role once the caller's own session has read the project
    // row: a scoped account sees fewer fragments than the index holds, and the message gives no
    // count, so it never learns how many fragments the project has.
    const project = await supabase.from("project").select("id").eq("id", projectId).maybeSingle();
    if (project.error) throw new Error(project.error.message);
    if (!project.data) return [];
    const fragments = await serviceClient()
      .from("live_fragment")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId)
      .in("phase", phases);
    if (fragments.error) throw new Error(fragments.error.message);
    const points = (await qdrant.exists(collection))
      ? await qdrant.count(collection, projectId, scope)
      : -1;
    if (points !== (fragments.count ?? 0))
      throw new VectorSearchUnavailable(
        "index_stale",
        "the index misses fragments of this project: run pnpm search:reindex",
      );
    if (points === 0) return [];
    const [vector] = await embedder.embed([query], "query");
    const hits = await qdrant.search(collection, projectId, vector ?? [], VECTOR_DEPTH, scope);
    if (hits.length === 0) return [];
    const rows = await supabase
      .from("live_fragment")
      .select(
        "id, section_path, article, page, text, sheet, row_number, phase, document_id, document(piece_kind)",
      )
      .eq("project_id", projectId)
      .in("phase", phases)
      .in(
        "id",
        hits.map((h) => h.id),
      );
    if (rows.error) throw new Error(rows.error.message);
    // As the full-text search: a change order's fragments only while that order is in force. The
    // index holds them all (it follows imports); a citation of one not in force is refused.
    const now = new Date();
    const orders = [
      ...new Set(rows.data.filter((r) => r.phase === "change_order").map((r) => r.document_id)),
    ];
    const inForce = new Set<string>();
    for (const id of options.changeOrders === "all" ? [] : orders) {
      const check = await supabase.rpc("change_order_in_force", {
        p_document_id: id,
        p_effective_on: now.toISOString().slice(0, 10),
        p_recorded_at: now.toISOString(),
      });
      if (check.error) throw new Error(check.error.message);
      if (check.data) inForce.add(id);
    }
    const byId = new Map(
      rows.data
        .filter(
          (r) =>
            r.phase !== "change_order" ||
            options.changeOrders === "all" ||
            inForce.has(r.document_id),
        )
        .map(({ document, phase: _phase, document_id: _document, ...r }) => [
          r.id,
          { ...r, piece_kind: document.piece_kind },
        ]),
    );
    return hits.flatMap((h) => {
      const row = byId.get(h.id);
      return row ? [row] : [];
    });
  } catch (error) {
    if (error instanceof QdrantUnavailableError)
      throw new VectorSearchUnavailable("qdrant_unavailable", error.message);
    if (error instanceof ModelUnavailableError)
      throw new VectorSearchUnavailable("model_unavailable", error.message);
    throw error;
  }
}

/**
 * Reciprocal rank fusion of ranked id lists: each id scores the sum of 1 / (k + rank), rank from
 * 1. Ties go to the better single rank, then to the earlier list, then to the id seen first (the
 * sort is stable over the order of first appearance), so the order is a function of the lists
 * alone and not of the ids, random uuids that differ between two builds of the same project.
 */
export function fuse(lists: readonly (readonly string[])[], k = RRF_K): string[] {
  const seen = new Map<string, { score: number; best: number; list: number }>();
  lists.forEach((list, l) => {
    list.forEach((id, i) => {
      const entry = seen.get(id) ?? { score: 0, best: Number.POSITIVE_INFINITY, list: l };
      entry.score += 1 / (k + i + 1);
      entry.best = Math.min(entry.best, i + 1);
      seen.set(id, entry);
    });
  });
  return [...seen]
    .sort(([, x], [, y]) => y.score - x.score || x.best - y.best || x.list - y.list)
    .map(([id]) => id);
}
