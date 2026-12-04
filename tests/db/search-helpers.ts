import { createHash } from "node:crypto";
import type { Embedder } from "@/lib/search/embedder.server";

/**
 * A deterministic stand-in for the embedding model: hashed word counts, normalised. It makes the
 * index, isolation and fallback tests independent of the model files; the model itself is checked
 * by `pnpm search:status`.
 */
export function hashEmbedder(dimension = 64, run = ""): Embedder {
  const vector = (text: string) => {
    const v = new Array<number>(dimension).fill(0);
    for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
      const slot = createHash("sha256").update(word).digest().readUInt32BE(0) % dimension;
      v[slot] = (v[slot] ?? 0) + 1;
    }
    const norm = Math.hypot(...v) || 1;
    return v.map((x) => x / norm);
  };
  return {
    // A run of its own collection: two test runs sharing one Qdrant never drop each other's.
    id: `test-hash-${dimension}${run ? `-${run}` : ""}`,
    dimension,
    async embed(texts) {
      return texts.map(vector);
    },
  };
}
