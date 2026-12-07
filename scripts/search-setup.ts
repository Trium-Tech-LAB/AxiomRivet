// Fetches what the hybrid search runs on this machine, checked against src/lib/search/pins.json:
// the Qdrant release archive for this platform, and the files of the embedding model.
//   pnpm search:setup            download what is missing, refuse anything that does not match
//   pnpm search:setup --record   also fill the null pins (once, by the maintainer), then commit
//   pnpm search:setup --model-only   the model files alone (Qdrant from its pinned image, CI)
// A first recording is cross-checked with what the publishers state: the digest GitHub publishes
// for each Qdrant archive (all platforms are recorded, whichever runs this), and the Hub's git
// and LFS object ids of each model file. Without that statement the recording is refused.
// No script is piped into a shell: the archive is checked by digest, then unpacked with tar.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { modelRoot } from "../src/lib/search/embedder.server.ts";
import type { Pins } from "../src/lib/search/pins.ts";
import { qdrantBinary, qdrantDir } from "./qdrant.ts";

const PINS_FILE = resolve("src/lib/search/pins.json");
const HUB = "https://huggingface.co";

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function download(url: string): Promise<Uint8Array> {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** Checks bytes against a pin; with `record`, a null pin takes the digest. */
function check(label: string, bytes: Uint8Array, pin: string | null, record: boolean): string {
  const actual = sha256(bytes);
  if (pin === null) {
    if (!record) throw new Error(`${label} has no pinned digest: run pnpm search:setup --record`);
    console.log(`recorded ${label} sha256 ${actual}`);
    return actual;
  }
  if (actual !== pin) throw new Error(`${label} does not match its pinned digest`);
  return pin;
}

/** The digest GitHub publishes for a release asset, to cross-check a first recording. */
async function githubDigest(version: string, file: string): Promise<string | null> {
  try {
    const response = await fetch(
      `https://api.github.com/repos/qdrant/qdrant/releases/tags/v${version}`,
    );
    if (!response.ok) return null;
    const release = (await response.json()) as { assets: { name: string; digest?: string }[] };
    const digest = release.assets.find((a) => a.name === file)?.digest;
    return digest?.startsWith("sha256:") ? digest.slice(7) : null;
  } catch {
    return null;
  }
}

/** The version a binary reports, or null when it cannot run. */
function binaryVersion(binary: string): string | null {
  try {
    return execFileSync(binary, ["--version"], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

async function setupQdrant(pins: Pins, record: boolean): Promise<void> {
  const { version } = pins.qdrant;
  if (record)
    for (const [platform, asset] of Object.entries(pins.qdrant.assets)) {
      if (asset.sha256) continue;
      const bytes = await download(pins.qdrant.release + asset.file);
      const published = await githubDigest(version, asset.file);
      if (!published) throw new Error(`GitHub publishes no digest for ${asset.file}: not recorded`);
      if (published !== sha256(bytes))
        throw new Error(`${asset.file} does not match the digest GitHub publishes`);
      asset.sha256 = check(`${platform} ${asset.file}`, bytes, null, true);
    }
  const platform = `${process.platform}-${process.arch}`;
  const asset = pins.qdrant.assets[platform];
  if (!asset) throw new Error(`no pinned Qdrant release for ${platform}`);
  if (binaryVersion(qdrantBinary()) === `qdrant ${version}`) {
    console.log(`qdrant ${version}: already installed`);
    return;
  }
  const bytes = await download(pins.qdrant.release + asset.file);
  check(asset.file, bytes, asset.sha256, false);
  const dir = qdrantDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const archive = join(dir, asset.file);
  writeFileSync(archive, bytes);
  // The binary alone: nothing else of the archive is written.
  execFileSync("tar", ["-xzf", archive, "-C", dir, "qdrant"]);
  if (binaryVersion(qdrantBinary()) !== `qdrant ${version}`)
    throw new Error(`the unpacked binary does not report qdrant ${version}`);
  console.log(`qdrant ${version}: installed in ${dir}`);
}

const gitBlob = (bytes: Uint8Array) =>
  createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

/** The object ids the Hub states for each file of a model revision. */
async function hubObjects(
  id: string,
  revision: string,
): Promise<Map<string, { oid: string; lfs: string | null }>> {
  const response = await fetch(`${HUB}/api/models/${id}/tree/${revision}?recursive=true`);
  if (!response.ok) throw new Error(`cannot list ${id}@${revision}: ${response.status}`);
  const entries = (await response.json()) as { path: string; oid: string; lfs?: { oid: string } }[];
  return new Map(entries.map((e) => [e.path, { oid: e.oid, lfs: e.lfs?.oid ?? null }]));
}

async function setupModel(pins: Pins, record: boolean): Promise<void> {
  const { id } = pins.model;
  if (!pins.model.revision) {
    if (!record) throw new Error(`model ${id} has no pinned revision: run --record`);
    const info = (await (await fetch(`${HUB}/api/models/${id}/revision/main`)).json()) as {
      sha?: string;
    };
    if (!info.sha) throw new Error(`cannot resolve the revision of ${id}`);
    pins.model.revision = info.sha;
    console.log(`recorded ${id} revision ${info.sha}`);
  }
  const stated = record ? await hubObjects(id, pins.model.revision) : new Map();
  for (const [path, pin] of Object.entries(pins.model.files)) {
    const target = join(modelRoot(), id, path);
    if (pin && existsSync(target) && sha256(readFileSync(target)) === pin) continue;
    const bytes = await download(`${HUB}/${id}/resolve/${pins.model.revision}/${path}`);
    if (pin === null) {
      // The Hub states a git blob id for a small file and a SHA-256 for a large (LFS) one.
      const object = stated.get(path);
      const matches = object?.lfs ? object.lfs === sha256(bytes) : object?.oid === gitBlob(bytes);
      if (!object || !matches)
        throw new Error(`${id}/${path} does not match what the Hub states: not recorded`);
    }
    pins.model.files[path] = check(`${id}/${path}`, bytes, pin, record);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  console.log(`model ${id}@${pins.model.revision}: files in place and checked`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      record: { type: "boolean", default: false },
      // The model files alone, where Qdrant runs from its pinned container image (CI).
      "model-only": { type: "boolean", default: false },
    },
  });
  const pins = JSON.parse(readFileSync(PINS_FILE, "utf8")) as Pins;
  const before = JSON.stringify(pins);
  try {
    if (!values["model-only"]) await setupQdrant(pins, values.record);
    await setupModel(pins, values.record);
  } finally {
    if (JSON.stringify(pins) !== before) {
      writeFileSync(PINS_FILE, `${JSON.stringify(pins, null, 2)}\n`);
      console.log("pins updated: review and commit src/lib/search/pins.json");
    }
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
