import { readFileSync } from "node:fs";
import { type EngineRequest, runEngine } from "@/lib/checks/engine.server";
import { checkWithLean, leanInputFor, PINNED_TOOLCHAIN } from "@/lib/checks/lean.server";
import { SANDBOX, sandboxProblem } from "@/lib/checks/sandbox.server";
import { resolveMail } from "@/lib/mail-settings/transport.server";
import { MODEL_ID, QDRANT_VERSION, qdrantUrl } from "@/lib/search/config";
import { verifyModelFiles } from "@/lib/search/embedder.server";
import { PINS } from "@/lib/search/pins";
import { serviceClient } from "@/lib/service.server";
import { supabasePublishableKey, supabaseUrl } from "@/lib/supabase-config";

/**
 * The parts of a deployment, in the order the status page and `pnpm status` show them. Each is
 * checked by using it, not by reading a flag: the engine and Lean decide a fixed, fabricated
 * check in their sandbox, the model files are hashed against their pins.
 */
export const STATUS_PARTS = [
  "application",
  "database",
  "auth",
  "storage",
  "qdrant",
  "model",
  "sandbox",
  "engine",
  "lean",
  "mail",
] as const;
export type StatusPart = (typeof STATUS_PARTS)[number];

export type PartStatus = {
  part: StatusPart;
  ok: boolean;
  /** The version running, when the part states one. */
  version: string | null;
  /** The version pinned in the repository, when there is one to compare. */
  pinned: string | null;
  /** Why the part is not healthy, in English for the operator (a log line, not a sentence). */
  problem: string | null;
};

export type DeploymentStatus = {
  ok: boolean;
  checkedAt: string;
  parts: PartStatus[];
};

const TIMEOUT_MS = 10_000;

/** A fixed, fabricated check that holds: 2000 m3/h in 0.20 m2 is 2.78 m/s, at most 3 m/s. */
const PROBE: EngineRequest = {
  rule: "duct_air_velocity_max",
  inputs: { flow: { value: "2000", unit: "m3/h" }, area: { value: "0.20", unit: "m2" } },
  requirement: { comparator: "le", threshold: { value: "3", unit: "m/s" } },
};

const packageVersion = () =>
  (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;

async function get(url: string, headers: Record<string, string> = {}) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: response.status, json };
}

const fieldOf = (json: unknown, key: string) =>
  json && typeof json === "object" && key in json
    ? String((json as Record<string, unknown>)[key])
    : null;

async function part(
  name: StatusPart,
  pinned: string | null,
  probe: () => Promise<string | null>,
): Promise<PartStatus> {
  try {
    const version = await probe();
    const ok = pinned === null || version === pinned;
    return {
      part: name,
      ok,
      version,
      pinned,
      problem: ok ? null : `running ${version}, pinned ${pinned}`,
    };
  } catch (error) {
    return { part: name, ok: false, version: null, pinned, problem: (error as Error).message };
  }
}

/** Every part of the deployment, checked now. Holds no key, no path and no document content. */
export async function deploymentStatus(
  env: NodeJS.ProcessEnv = process.env,
): Promise<DeploymentStatus> {
  // The health endpoints need no right: the publishable key, which the gateway of a local stack
  // asks for, is enough.
  const apikey = { apikey: supabasePublishableKey };
  const parts = await Promise.all([
    part("application", null, async () => {
      const revision = env.AXR_REVISION;
      return `${packageVersion()}${revision && revision !== "unknown" ? ` (${revision.slice(0, 12)})` : ""}`;
    }),
    part("database", null, async () => {
      // One row read through PostgREST, which answers only when Postgres does.
      const { error } = await serviceClient()
        .from("project")
        .select("id", { head: true, count: "exact" })
        .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
      if (error) throw new Error(`database: ${error.message}`);
      return null;
    }),
    part("auth", null, async () => {
      const { status, json } = await get(`${supabaseUrl}/auth/v1/health`, apikey);
      if (status !== 200) throw new Error(`Auth answered ${status}`);
      return fieldOf(json, "version");
    }),
    part("storage", null, async () => {
      const { status } = await get(`${supabaseUrl}/storage/v1/status`, apikey);
      if (status !== 200) throw new Error(`Storage answered ${status}`);
      return null;
    }),
    part("qdrant", QDRANT_VERSION, async () => {
      const url = qdrantUrl(env);
      const key = env.QDRANT_API_KEY ? { "api-key": env.QDRANT_API_KEY } : undefined;
      const collections = await get(`${url}/collections`, key);
      if (collections.status !== 200) throw new Error(`Qdrant answered ${collections.status}`);
      return fieldOf((await get(`${url}/`)).json, "version");
    }),
    part("model", null, async () => {
      await verifyModelFiles();
      return `${MODEL_ID}@${PINS.model.revision?.slice(0, 12)}`;
    }),
    part("sandbox", null, async () => {
      const problem = await sandboxProblem();
      if (problem) throw new Error(problem);
      return SANDBOX?.kind ?? null;
    }),
    part("engine", null, async () => {
      const outcome = await runEngine(PROBE);
      if (outcome.state !== "satisfied") throw new Error(`fixed check gave ${outcome.state}`);
      return `rule ${outcome.rule} v${outcome.rule_version}`;
    }),
    part("lean", PINNED_TOOLCHAIN.replace(/^.*:v/, ""), async () => {
      const input = leanInputFor(PROBE, await runEngine(PROBE));
      if (!input) throw new Error("the engine decided nothing on the fixed check");
      const result = await checkWithLean(input);
      if (result.status !== "proved")
        throw new Error(`fixed check gave ${result.status} (${result.reason})`);
      return result.toolchain?.match(/version ([\w.-]+),/)?.[1] ?? result.toolchain;
    }),
    // R31, R97: e-mail is a choice of the operator, not a failure: "off" says that nothing is
    // sent (invitations, digest, event e-mails), and the page says it in the person's words.
    // Saved settings whose password this server cannot read are a failure: nothing is sent.
    part("mail", null, async () => {
      const mail = await resolveMail(serviceClient());
      if (mail.problem) throw new Error("the saved SMTP password does not decrypt here");
      return mail.config && process.env.AXR_PUBLIC_URL ? "on" : "off";
    }),
  ]);
  return { ok: parts.every((p) => p.ok), checkedAt: new Date().toISOString(), parts };
}
