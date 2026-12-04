import { PINS as pins } from "./pins";

/**
 * How candidates are searched. `full_text` is Postgres full-text search alone; `hybrid` adds the
 * Qdrant vector index and merges both by reciprocal rank fusion. SEARCH_MODE picks it; the default
 * follows the step 28 measure (docs/MEASUREMENT-v2.md).
 */
export const SEARCH_MODES = ["full_text", "hybrid"] as const;
export type SearchMode = (typeof SEARCH_MODES)[number];
export const DEFAULT_SEARCH_MODE: SearchMode = "full_text";

export function searchMode(env: NodeJS.ProcessEnv = process.env): SearchMode {
  const mode = env.SEARCH_MODE;
  return SEARCH_MODES.find((m) => m === mode) ?? DEFAULT_SEARCH_MODE;
}

/** The k of reciprocal rank fusion, frozen before the first measure on real documents. */
export const RRF_K = 60;
/** Vector hits fetched per query: as many as the full-text arm, before the cap. */
export const VECTOR_DEPTH = 8;
/** A Qdrant call slower than this counts as Qdrant being down. */
export const QDRANT_TIMEOUT_MS = 3000;

/** Prefixes the e5 family was trained with. */
export const QUERY_PREFIX = "query: ";
export const PASSAGE_PREFIX = "passage: ";

export const QDRANT_VERSION = pins.qdrant.version;
export const MODEL_ID = pins.model.id;
export const MODEL_DIMENSION = pins.model.dimension;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * The Qdrant address, QDRANT_URL or the default port. Only a loopback address is accepted
 * (CLAUDE.md: Qdrant runs on the machine of the application server, bound to localhost); only
 * the server talks to it, never a browser. On a machine shared by several accounts, set
 * QDRANT_API_KEY: `pnpm search:qdrant` passes it to Qdrant and the server sends it.
 */
export function qdrantUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = new URL(env.QDRANT_URL || "http://127.0.0.1:6333");
  if (url.protocol !== "http:" || !LOOPBACK.has(url.hostname))
    throw new Error(
      `QDRANT_URL must be a loopback http address, got ${url.protocol}//${url.hostname}`,
    );
  return url.origin;
}
