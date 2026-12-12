import { type Allowlist, failureKind } from "./guard";
import { READ_ENDPOINTS } from "./read.server";
import { type Db, type Signer, sessionDb } from "./session.server";
import type { ApiScope, ApiSession } from "./signer";

/**
 * R119: the API under `/api/v1`. Off unless a deployment administrator turned it on: then every
 * path, `OPTIONS` included, answers 404 as if it did not exist. A call carries a person's token
 * (`Authorization: Bearer axr_...`); a token that opens no session gets one generic 401, a live
 * token outside its scope or its projects a 403. Every project-scoped endpoint stands under
 * `/api/v1/projects/{id}/`: the segment after `projects` is checked here against the token's
 * projects, whatever the endpoint names its parameter, so no endpoint can forget it.
 */

export type ApiDeps = {
  /** Whether the deployment's switch is on (read with the anonymous key). */
  enabled: () => Promise<boolean>;
  /** null when no signer is configured: the API answers 503. */
  signer: Signer | null;
  /** The client of one call (tests inject their own). */
  db?: (session: ApiSession, token: string, sign: Signer, allow: Allowlist) => Db;
};

export type ApiCall = {
  session: ApiSession;
  db: Db;
  params: Record<string, string>;
  query: URLSearchParams;
};

export type Endpoint = {
  method: "GET" | "POST";
  /** Path below `/api/v1`, `{name}` for a parameter. */
  path: string;
  scope: ApiScope;
  allow: Allowlist;
  handle: (call: ApiCall) => Promise<unknown>;
};

const NONE: Allowlist = { tables: new Set(), rpcs: new Set() };
const PROJECT_ONLY: Allowlist = { tables: new Set(["project"]), rpcs: new Set() };

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });

const error = (status: number, code: string) => json(status, { error: code });

/** Whether the token reaches this project (null: every project its person reads). */
export const reachesProject = (session: ApiSession, projectId: string) =>
  session.projectIds === null || session.projectIds.includes(projectId);

/** The size of a page: at most 100 items (R120). */
export function page(query: URLSearchParams): { limit: number; offset: number } {
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.get("limit") ?? "100", 10) || 100));
  const offset = Math.max(0, Number.parseInt(query.get("offset") ?? "0", 10) || 0);
  return { limit, offset };
}

export const ENDPOINTS: Endpoint[] = [
  {
    method: "GET",
    path: "/me",
    scope: "read",
    allow: NONE,
    handle: async ({ session }) => ({
      token: {
        id: session.tokenId,
        scopes: session.scopes,
        project_ids: session.projectIds,
        expires_at: session.expiresAt,
      },
    }),
  },
  {
    method: "GET",
    path: "/projects",
    scope: "read",
    allow: { tables: new Set(["project"]), rpcs: new Set() },
    handle: async ({ session, db, query }) => {
      const { limit, offset } = page(query);
      let read = db.from("project").select("id, name, created_at").order("name").order("id");
      if (session.projectIds !== null) read = read.in("id", session.projectIds);
      const { data, error: failed } = await read.range(offset, offset + limit - 1);
      if (failed) throw failed;
      return { items: data, limit, offset };
    },
  },
  {
    method: "GET",
    path: "/projects/{projectId}",
    scope: "read",
    allow: { tables: new Set(["project"]), rpcs: new Set() },
    handle: async ({ db, params }) => {
      const { data, error: failed } = await db
        .from("project")
        .select("id, name, created_at")
        .eq("id", params.projectId ?? "")
        .maybeSingle();
      if (failed) throw failed;
      if (!data) throw Object.assign(new Error("not found"), { code: "not_found" });
      return { project: data };
    },
  },
  ...READ_ENDPOINTS,
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The project a path stands under (`/projects/{id}/...`), or null. */
export function pathProject(path: string): string | null {
  const [first, second] = path.split("/").filter(Boolean);
  return first === "projects" && second !== undefined ? second : null;
}

function match(path: string, pattern: string): Record<string, string> | null {
  const got = path.split("/").filter(Boolean);
  const want = pattern.split("/").filter(Boolean);
  if (got.length !== want.length) return null;
  const params: Record<string, string> = {};
  for (const [i, part] of want.entries()) {
    const value = got[i] ?? "";
    if (part.startsWith("{")) {
      if (!UUID.test(value)) return null;
      params[part.slice(1, -1)] = value;
    } else if (part !== value) return null;
  }
  return params;
}

export async function handleApi(
  request: Request,
  deps: ApiDeps,
  endpoints: Endpoint[] = ENDPOINTS,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/v1/, "") || "/";
  let on: boolean;
  try {
    on = await deps.enabled();
  } catch {
    return error(503, "unavailable");
  }
  if (!on) return error(404, "not_found");
  if (!deps.signer) return error(503, "unavailable");
  const candidates = endpoints
    .map((e) => ({ endpoint: e, params: match(path, e.path) }))
    .filter((c) => c.params !== null);
  if (candidates.length === 0) return error(404, "not_found");
  const found = candidates.find((c) => c.endpoint.method === request.method);
  if (!found?.params)
    return json(
      405,
      { error: "method_not_allowed" },
      {
        allow: [...new Set(candidates.map((c) => c.endpoint.method))].join(", "),
      },
    );

  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/)?.[1] ?? "";
  const sign = deps.signer;
  let session: ApiSession | null;
  try {
    session = await sign(token);
  } catch {
    return error(503, "unavailable");
  }
  if (!session) return error(401, "unauthorized");
  const { endpoint, params } = found;
  if (!session.scopes.includes(endpoint.scope)) return error(403, "forbidden");
  const project = pathProject(path);
  if (project !== null && !reachesProject(session, project)) return error(403, "forbidden");
  const db = (deps.db ?? sessionDb)(session, token, sign, endpoint.allow);
  try {
    // A project the person does not read answers as one that does not exist, on every endpoint
    // under it, before its code runs.
    if (project !== null) {
      const probe = (deps.db ?? sessionDb)(session, token, sign, PROJECT_ONLY);
      const { data, error: failed } = await probe
        .from("project")
        .select("id")
        .eq("id", project)
        .maybeSingle();
      if (failed) throw failed;
      if (!data) return error(404, "not_found");
    }
    return json(200, await endpoint.handle({ session, db, params, query: url.searchParams }));
  } catch (failure) {
    // A database refusal (a token revoked within its minute, a policy) reads as forbidden; nothing
    // of the request, the token or the data is echoed.
    const kind = failureKind(failure);
    // A token revoked or expired while the call ran: the same answer as a dead token.
    if (kind === "ended") return error(401, "unauthorized");
    // The guard refused a request the endpoint itself built: a defect, never the caller's input.
    if (kind === "refused") return error(500, "internal");
    const code = (failure as { code?: string }).code;
    // A project the person does not read answers as one that does not exist.
    if (code === "not_found") return error(404, "not_found");
    // A query the endpoint's schema refuses: the parameters are named, never their values.
    if (code === "bad_request") return error(400, "bad_request");
    if (code === "42501" || code === "PGRST301" || code === "PGRST303")
      return error(403, "forbidden");
    return error(500, "internal");
  }
}
