import { readFileSync } from "node:fs";
import { z } from "zod";

/**
 * The update channel (docs/DEPLOY.md, "Updates from the status page"): the latest release the
 * project announces, read by the server when a deployment administrator opens the status page.
 * Off unless the operator sets AXR_UPDATE_CHANNEL. The request carries no identifier, no account
 * and no content. What it answers is a hint only: the server's agent installs a release only if
 * its git tag is signed by a key the operator installed, whatever the channel said.
 */

const TIMEOUT_MS = 5_000;
const CACHE_MS = 10 * 60_000;
const MAX_BYTES = 4_096;

const SEMVER = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
/** The project's own release pages: a channel cannot send the administrator anywhere else. */
export const RELEASE_NOTES = "https://github.com/Trium-Tech-LAB/AxiomRivet/releases/tag/";
/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/releases\/tag\/v\d{1,4}\.\d{1,4}\.\d{1,4}$/;

const Manifest = z.object({
  schema: z.literal(1),
  version: z.string().regex(SEMVER),
  tag: z.string(),
  notes_url: z.string().max(200).nullable().optional(),
});

export type UpdateCheck =
  | { channel: "off" }
  | { channel: "unreachable" }
  | { channel: "on"; current: string; latest: string; available: boolean; notesUrl: string | null };

/** Compares two plain release versions (X.Y.Z): negative, zero or positive. */
export function compareVersions(a: string, b: string): number {
  const pa = SEMVER.exec(a);
  const pb = SEMVER.exec(b);
  if (!pa || !pb) throw new Error(`not a release version: ${pa ? b : a}`);
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) return d;
  }
  return 0;
}

/** The channel's answer, checked: a release tag that names its own version, or null. */
export function parseManifest(body: unknown): { version: string; notesUrl: string | null } | null {
  const parsed = Manifest.safeParse(body);
  if (!parsed.success || parsed.data.tag !== `v${parsed.data.version}`) return null;
  const notesUrl = parsed.data.notes_url ?? null;
  // The notes must be those of the same release, on the project's own page, never another one.
  if (notesUrl !== null && notesUrl !== `${RELEASE_NOTES}${parsed.data.tag}`) return null;
  return { version: parsed.data.version, notesUrl };
}

/** The channel's address, if the operator set one; only https. */
export function channelUrl(env: NodeJS.ProcessEnv = process.env): URL | null {
  const raw = env.AXR_UPDATE_CHANNEL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export const runningVersion = () =>
  (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;

let cached: {
  at: number;
  url: string;
  value: { version: string; notesUrl: string | null };
} | null = null;

/** Forgets the last answer of the channel (tests). */
export function resetUpdateCache() {
  cached = null;
}

async function readCapped(response: Response): Promise<string | null> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** Whether the channel announces a release after the running one. */
export async function checkForUpdate(
  env: NodeJS.ProcessEnv = process.env,
  fetcher: typeof fetch = fetch,
  current: string = runningVersion(),
  now: number = Date.now(),
): Promise<UpdateCheck> {
  const url = channelUrl(env);
  if (!url) return { channel: "off" };
  let latest =
    cached && cached.url === url.href && now - cached.at < CACHE_MS ? cached.value : null;
  if (!latest) {
    try {
      const response = await fetcher(url, {
        headers: { accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) return { channel: "unreachable" };
      const text = await readCapped(response);
      if (text === null) return { channel: "unreachable" };
      latest = parseManifest(JSON.parse(text));
    } catch {
      return { channel: "unreachable" };
    }
    if (!latest) return { channel: "unreachable" };
    cached = { at: now, url: url.href, value: latest };
  }
  // A development version (1.10.0-dev, say) is never offered an upgrade.
  const comparable = SEMVER.test(current);
  return {
    channel: "on",
    current,
    latest: latest.version,
    available: comparable && compareVersions(latest.version, current) > 0,
    notesUrl: latest.notesUrl,
  };
}
