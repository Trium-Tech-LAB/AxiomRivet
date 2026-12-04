// Step 28: full-text search against hybrid search on one real project, 0 model call. The method
// was designed by the expert review recorded in docs/MEASUREMENT-v2.md: per in-scope comment, does
// each arm's candidate list hold a fragment of the pinned page; the arms are paired and compared
// by an exact one-sided McNemar test. Only counts and ratios leave this module.
import { searchCandidates, searchQuery } from "../../src/lib/assessment/assess.server.ts";
import { OCR_ENGINE } from "../../src/lib/ocr/context.server.ts";
import { RRF_K, VECTOR_DEPTH } from "../../src/lib/search/config.ts";
import { MAX_MODEL_TOKENS } from "../../src/lib/search/embedder.server.ts";
import { collectionFor, type IndexDeps, resolveDeps } from "../../src/lib/search/index.server.ts";
import type { Db } from "../../tests/db/helpers.ts";
import { commentFacts, pinnedScope } from "./measure.ts";
import { MeasureInputError } from "./owner-session.ts";
import { all } from "./run.ts";

/** One-sided level of the exact McNemar test: hybrid passes a project at p <= ALPHA. */
export const ALPHA = 0.025;
/** A pinned text shorter than this cannot pair a remark with its page (see pairTwins). */
const LONG_QUOTE = 20;
const CAP = 8;

/** P(X >= c) for X ~ Binomial(b + c, 1/2): the chance of c or more hybrid-only wins by luck. */
export function mcnemarOneSided(b: number, c: number): number {
  const n = b + c;
  if (n === 0) return 1;
  let tail = 0n;
  let choose = 1n; // C(n, 0)
  for (let i = 0; i <= n; i++) {
    if (i >= c) tail += choose;
    choose = (choose * BigInt(n - i)) / BigInt(i + 1);
  }
  // Exact to 15 digits whatever n: 2 ** n overflows a double beyond 1023 pairs.
  const SCALE = 10n ** 15n;
  return Number((tail * SCALE) / 2n ** BigInt(n)) / 1e15;
}

export type Decision = "passes" | "does_not_pass" | "undefined";

/**
 * Hybrid passes a project when its hybrid-only wins are significant (p <= ALPHA) and still
 * outnumber its losses once the annotated document with the most hybrid-only wins is removed (a
 * third of the remarks may come from one document: the pairs are not independent).
 */
export function decide(
  inScope: number,
  paired: { b: number; c: number },
  withoutTop: { b: number; c: number },
): { decision: Decision; p: number | null } {
  if (inScope === 0) return { decision: "undefined", p: null };
  const p = mcnemarOneSided(paired.b, paired.c);
  const passes = paired.b + paired.c > 0 && p <= ALPHA && withoutTop.c > withoutTop.b;
  return { decision: passes ? "passes" : "does_not_pass", p };
}

export interface Pair {
  documentId: string;
  fullText: boolean;
  hybrid: boolean;
  longQuote: boolean;
  /** 1-based rank of the first candidate on the pinned page in each arm, null without one. */
  fullTextRank: number | null;
  hybridRank: number | null;
}

export interface Cells {
  a: number;
  b: number;
  c: number;
  d: number;
}

export function cells(pairs: readonly Pair[]): Cells {
  const count = (ft: boolean, hy: boolean) =>
    pairs.filter((p) => p.fullText === ft && p.hybrid === hy).length;
  return {
    a: count(true, true),
    b: count(true, false),
    c: count(false, true),
    d: count(false, false),
  };
}

/** The cells once the annotated document with the most hybrid-only wins is set aside. */
export function withoutTopDocument(pairs: readonly Pair[]): Cells {
  const wins = new Map<string, number>();
  for (const p of pairs)
    if (!p.fullText && p.hybrid) wins.set(p.documentId, (wins.get(p.documentId) ?? 0) + 1);
  const [top] = [...wins].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));
  return cells(top ? pairs.filter((p) => p.documentId !== top[0]) : pairs);
}

export interface CompareFigures {
  inScope: number;
  excludedNoPage: number;
  excludedUnpairedDocument: number;
  paired: { k: number; n: number };
  config: string;
  points: number;
  fragments: number;
  cells: Cells;
  withoutTop: Cells;
  long: Cells;
  short: Cells;
  firstRank: { better: number; equal: number; worse: number };
  decision: Decision;
  p: number | null;
  overlap: {
    comments: number;
    identical: number;
    meanShared: number;
    withCandidateFullText: number;
    withCandidateHybrid: number;
  };
  drawingContext: { stored: number; eligible: number };
  repeatIdentical: number;
  truncated: { queries: number; passages: number } | null;
}

/** Runs both searches for every comment of the project, as its owner. Refuses a partial index. */
export async function searchCompare(
  db: Db,
  projectId: string,
  deps: IndexDeps = {},
): Promise<CompareFigures> {
  const { qdrant, embedder: load } = resolveDeps(deps);
  const embedder = await load().catch((error: Error) => {
    throw new MeasureInputError(`cannot compare: embedding model unavailable (${error.message})`);
  });
  const collection = collectionFor(embedder);

  const documents = await all((from, to) =>
    db.from("document").select("id, type").eq("project_id", projectId).order("id").range(from, to),
  );
  const fragments = await all((from, to) =>
    db
      .from("fragment")
      .select("id, document_id, ordinal, page, text")
      .eq("project_id", projectId)
      .order("document_id")
      .order("ordinal")
      .range(from, to),
  );
  const comments = await all((from, to) =>
    db
      .from("comment")
      .select("id, document_id, anchor, original_text")
      .eq("project_id", projectId)
      .order("document_id")
      .order("ordinal")
      .range(from, to),
  );
  // Drawing words already read, never a new reading: drawingContext would insert one.
  const ocr = await all((from, to) =>
    db
      .from("comment_ocr")
      .select("comment_id, words")
      .eq("project_id", projectId)
      .eq("engine", OCR_ENGINE)
      .order("comment_id")
      .range(from, to),
  );
  if (comments.length === 0) throw new MeasureInputError("no comment in this project");

  let points: number;
  try {
    points = (await qdrant.exists(collection)) ? await qdrant.count(collection, projectId) : 0;
  } catch (error) {
    throw new MeasureInputError(`cannot compare: ${(error as Error).message}`);
  }
  // Never measure full text twice: a partial index would be a weakened hybrid arm.
  if (points !== fragments.length)
    throw new MeasureInputError(
      `cannot compare: index holds ${points} points for ${fragments.length} fragments (pnpm search:reindex)`,
    );

  const facts = commentFacts(comments);
  const fragmentFacts = fragments.map((f) => ({
    id: f.id,
    documentId: f.document_id,
    ordinal: f.ordinal,
    page: f.page,
    text: f.text,
  }));
  const scope = pinnedScope({
    documents: documents.map((d) => ({
      id: d.id,
      type: d.type,
      entries: null,
      skippedReasons: [],
    })),
    comments: facts,
    fragments: fragmentFacts,
  });
  const byId = new Map(fragmentFacts.map((f) => [f.id, f]));
  const words = new Map(ocr.map((o) => [o.comment_id, o.words]));
  const firstOnPinned = (commentId: string, ids: string[]): number | null => {
    const where = scope.inScope.get(commentId);
    if (!where) return null;
    const i = ids.findIndex((id) => {
      const f = byId.get(id);
      return f?.documentId === where.twin && f.page !== null && where.pages.has(f.page);
    });
    return i < 0 ? null : i + 1;
  };

  const pairs: Pair[] = [];
  const overlap = {
    comments: 0,
    identical: 0,
    meanShared: 0,
    withCandidateFullText: 0,
    withCandidateHybrid: 0,
  };
  let shared = 0;
  let repeatIdentical = 0;
  const queries: string[] = [];
  for (const [index, comment] of comments.entries()) {
    const fact = facts[index];
    const { extra, query } = searchQuery(
      comment.original_text,
      fact?.quote || null,
      words.get(comment.id) ?? null,
    );
    queries.push(query);
    const run = async (mode: "full_text" | "hybrid") => {
      const result = await searchCandidates(db, projectId, comment.original_text, extra, {
        mode,
        deps: { qdrant, embedder: async () => embedder },
      });
      if (result.search.fallback)
        throw new MeasureInputError(
          `cannot compare: hybrid search fell back (${result.search.fallback})`,
        );
      return result.candidates.map((c) => c.id);
    };
    const fullText = await run("full_text");
    const hybrid = await run("hybrid");
    const again = await run("hybrid");
    if (again.join() === hybrid.join()) repeatIdentical++;
    overlap.comments++;
    if (fullText.join() === hybrid.join()) overlap.identical++;
    shared += hybrid.filter((id) => fullText.includes(id)).length;
    if (fullText.length > 0) overlap.withCandidateFullText++;
    if (hybrid.length > 0) overlap.withCandidateHybrid++;
    if (scope.inScope.has(comment.id)) {
      const fullTextRank = firstOnPinned(comment.id, fullText);
      const hybridRank = firstOnPinned(comment.id, hybrid);
      pairs.push({
        documentId: comment.document_id,
        fullText: fullTextRank !== null,
        hybrid: hybridRank !== null,
        longQuote: (fact?.quote.trim().length ?? 0) >= LONG_QUOTE,
        fullTextRank,
        hybridRank,
      });
    }
  }
  overlap.meanShared = overlap.comments === 0 ? 0 : shared / overlap.comments;

  const both = pairs.filter((p) => p.fullTextRank !== null && p.hybridRank !== null);
  const firstRank = {
    better: both.filter((p) => (p.hybridRank ?? 0) < (p.fullTextRank ?? 0)).length,
    equal: both.filter((p) => p.hybridRank === p.fullTextRank).length,
    worse: both.filter((p) => (p.hybridRank ?? 0) > (p.fullTextRank ?? 0)).length,
  };
  const all4 = cells(pairs);
  const withoutTop = withoutTopDocument(pairs);
  const { decision, p } = decide(pairs.length, all4, withoutTop);

  let truncated: CompareFigures["truncated"] = null;
  if (embedder.tokenCounts) {
    const over = (counts: number[]) => counts.filter((n) => n > MAX_MODEL_TOKENS).length;
    truncated = {
      queries: over(await embedder.tokenCounts(queries, "query")),
      passages: over(
        await embedder.tokenCounts(
          fragments.map((f) => f.text),
          "passage",
        ),
      ),
    };
  }
  const pdfWithRect = comments.filter((c) => {
    const anchor = (c.anchor ?? {}) as { kind?: unknown; rect?: unknown };
    return anchor.kind === "pdf" && Array.isArray(anchor.rect);
  });

  return {
    inScope: pairs.length,
    excludedNoPage: scope.excludedNoPage,
    excludedUnpairedDocument: scope.excludedUnpairedDocument,
    paired: { k: scope.paired, n: scope.annotated },
    config: `rrf_k ${RRF_K}, depth ${CAP}+${VECTOR_DEPTH}, cap ${CAP}, exact true, embedding ${embedder.id}`,
    points,
    fragments: fragments.length,
    cells: all4,
    withoutTop,
    long: cells(pairs.filter((x) => x.longQuote)),
    short: cells(pairs.filter((x) => !x.longQuote)),
    firstRank,
    decision,
    p,
    overlap,
    drawingContext: {
      stored: pdfWithRect.filter((c) => words.has(c.id)).length,
      eligible: pdfWithRect.length,
    },
    repeatIdentical,
    truncated,
  };
}
