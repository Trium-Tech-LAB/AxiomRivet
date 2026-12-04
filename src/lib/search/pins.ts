import raw from "./pins.json" with { type: "json" };

/**
 * What the vector search runs, pinned: the Qdrant release and the digest of each platform's
 * archive, the embedding model's revision and the digest of each file it loads. A null digest is
 * filled once by `pnpm search:setup --record`, then committed; nothing unpinned is ever run.
 */
export interface Pins {
  qdrant: {
    version: string;
    release: string;
    assets: Record<string, { file: string; sha256: string | null }>;
  };
  model: {
    id: string;
    revision: string | null;
    dimension: number;
    files: Record<string, string | null>;
  };
}

export const PINS: Pins = raw as Pins;
