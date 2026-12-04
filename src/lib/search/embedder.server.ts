import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { MODEL_DIMENSION, MODEL_ID, PASSAGE_PREFIX, QUERY_PREFIX } from "./config";
import { PINS as pins } from "./pins";

/**
 * Turns texts into unit vectors on this machine. `id` names the model and its pinned files, so
 * that an index built by another model is never queried with this one.
 */
export interface Embedder {
  id: string;
  dimension: number;
  embed(texts: string[], kind: "query" | "passage"): Promise<number[][]>;
  /** Tokens of each text with its prefix; beyond MAX_MODEL_TOKENS the model reads a truncation. */
  tokenCounts?(texts: string[], kind: "query" | "passage"): Promise<number[]>;
}

/** Longest input of the e5 family; the tokenizer truncates beyond it. */
export const MAX_MODEL_TOKENS = 512;

/** Where `pnpm search:setup` puts the model files; SEARCH_MODEL_DIR overrides it. */
export function modelRoot(env: NodeJS.ProcessEnv = process.env): string {
  return resolve(env.SEARCH_MODEL_DIR || ".local/models");
}

export class ModelUnavailableError extends Error {}

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/**
 * The digest of the pinned model: SHA-256 of its files' "path sha256" lines, sorted by path.
 * Throws when a pin is missing: an unpinned model is never loaded.
 */
export function modelDigest(): string {
  const files = Object.entries(pins.model.files);
  const missing = files.filter(([, sha]) => !sha).map(([path]) => path);
  if (!pins.model.revision || missing.length > 0)
    throw new ModelUnavailableError(
      `model ${MODEL_ID} is not pinned (revision or digests of ${missing.join(", ") || "none"}): run pnpm search:setup --record`,
    );
  const lines = files.map(([path, sha]) => `${path} ${sha}`).sort();
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

/** Checks every model file against its pinned digest. Throws on a missing or altered file. */
export async function verifyModelFiles(root = modelRoot()): Promise<string> {
  const digest = modelDigest();
  for (const [path, sha] of Object.entries(pins.model.files)) {
    const file = join(root, MODEL_ID, path);
    if (!existsSync(file))
      throw new ModelUnavailableError(`model file ${path} missing: run pnpm search:setup`);
    const actual = await sha256File(file);
    if (actual !== sha)
      throw new ModelUnavailableError(`model file ${path} does not match its pinned digest`);
  }
  return digest;
}

type Extractor = ((
  texts: string[],
  options: { pooling: "mean"; normalize: boolean },
) => Promise<{ tolist(): number[][] }>) & { tokenizer: { encode(text: string): number[] } };

let loading: Promise<Embedder> | undefined;

/**
 * The pinned multilingual model, run by ONNX Runtime on this machine's CPU. Remote downloads are
 * disabled: the files come from `pnpm search:setup` and are checked against their digests once
 * per process. No text leaves the machine.
 */
export function localEmbedder(): Promise<Embedder> {
  loading ??= (async () => {
    const digest = await verifyModelFiles();
    let extractor: Extractor;
    try {
      const { env, pipeline } = await import("@huggingface/transformers");
      env.allowRemoteModels = false;
      env.allowLocalModels = true;
      env.localModelPath = `${modelRoot()}/`;
      extractor = (await pipeline("feature-extraction", MODEL_ID, {
        dtype: "fp32",
        device: "cpu",
        local_files_only: true,
      })) as unknown as Extractor;
    } catch (error) {
      // A runtime that cannot load (ONNX Runtime, a missing native library) is the model being
      // unavailable: the search falls back to full text rather than stopping a run.
      throw new ModelUnavailableError(`model runtime failed to load: ${(error as Error).message}`);
    }
    return {
      id: `${MODEL_ID}@${digest.slice(0, 12)}`,
      dimension: MODEL_DIMENSION,
      async embed(texts, kind) {
        if (texts.length === 0) return [];
        const prefix = kind === "query" ? QUERY_PREFIX : PASSAGE_PREFIX;
        try {
          const output = await extractor(
            texts.map((t) => prefix + t),
            { pooling: "mean", normalize: true },
          );
          return output.tolist();
        } catch (error) {
          throw new ModelUnavailableError(`embedding failed: ${(error as Error).message}`);
        }
      },
      async tokenCounts(texts, kind) {
        const prefix = kind === "query" ? QUERY_PREFIX : PASSAGE_PREFIX;
        return texts.map((t) => extractor.tokenizer.encode(prefix + t).length);
      },
    } satisfies Embedder;
  })();
  // A failed load is retried by the next call rather than cached.
  loading.catch(() => {
    loading = undefined;
  });
  return loading;
}
