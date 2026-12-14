import { z } from "zod";
import pkg from "../../../package.json" with { type: "json" };
import { CallCapError, type ModelClient, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import type { ModelTask } from "../model-settings/tasks";
import { ANALYSIS_ENDPOINTS } from "./analyse.server";
import { ApiFailure, type Endpoint, endpoint, MAX_BODY } from "./endpoint";
import { type Allowlist, failureKind } from "./guard";
import {
  type CallLog,
  CallStartFailed,
  CallStartRefused,
  counted,
  DailyModelCapReached,
  databaseLog,
} from "./log.server";
import { openApiDocument } from "./openapi";
import { INTEGER_PARAMS } from "./params";
import { badRequest, paging, parse } from "./query";
import { READ_ENDPOINTS } from "./read.server";
import * as R from "./responses";
import { type Db, type Signer, sessionDb } from "./session.server";
import type { ApiSession } from "./signer";
import { UPLOAD_ENDPOINTS } from "./upload.server";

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
  /**
   * R127: whether uploads through the API are on, a switch of their own. Off when not given: the
   * upload endpoints then answer as absent.
   */
  uploadsEnabled?: () => Promise<boolean>;
  /**
   * R137: whether tender uploads through the API are on, a third switch. Off when not given: the
   * tender upload endpoints then answer as absent.
   */
  tenderUploadsEnabled?: () => Promise<boolean>;
  /** null when no signer is configured: the API answers 503. */
  signer: Signer | null;
  /** The client of one call (tests inject their own). */
  db?: (session: ApiSession, token: string, sign: Signer, allow: Allowlist) => Db;
  /** The deployment's model for a task, metered against its cap (tests inject their own). */
  model?: (task: ModelTask) => Promise<ModelClient>;
  /** R123: where calls are logged and limited (unit tests inject their own). */
  log?: CallLog;
};

export type { ApiCall, Endpoint, TypedCall } from "./endpoint";

const NOTHING = z.object({});

/** The query and the body of a call through its endpoint's schemas; a refusal answers 400. */
function inputs(endpoint: Endpoint, query: URLSearchParams, body: unknown) {
  const q = parse((endpoint.query ?? NOTHING).strict(), query);
  if (endpoint.method !== "POST") return { q, b: null };
  const parsed = (endpoint.body ?? NOTHING).strict().safeParse(body);
  if (!parsed.success) throw badRequest();
  return { q, b: parsed.data };
}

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
export const ENDPOINTS: Endpoint[] = [
  endpoint({
    method: "GET",
    path: "/me",
    scope: "read",
    allow: NONE,
    operationId: "getMe",
    summary: "The token this call carries: its scopes, its projects and its expiry.",
    description:
      "Reads nothing of a project. A token limited to some projects lists them; `project_ids` null means every project its person reads.",
    response: R.me,
    handle: async ({ session }) => ({
      token: {
        id: session.tokenId,
        scopes: session.scopes,
        project_ids: session.projectIds,
        expires_at: session.expiresAt,
      },
    }),
  }),
  endpoint({
    method: "GET",
    path: "/projects",
    scope: "read",
    allow: { tables: new Set(["project"]), rpcs: new Set() },
    operationId: "listProjects",
    summary: "The projects the token's person reads, by name, in pages of at most 100.",
    description:
      "A token limited to some projects lists those its person still reads. A project the person does not read is never listed and answers 404 everywhere under it.",
    query: paging,
    response: R.projects,
    handle: async ({ session, db, q }) => {
      const { limit, offset } = q;
      let read = db
        .from("project")
        .select("id, name, created_at", { count: "exact" })
        .order("name")
        .order("id");
      if (session.projectIds !== null) read = read.in("id", session.projectIds);
      const { data, count, error: failed } = await read.range(offset, offset + limit - 1);
      if (failed) throw failed;
      const total = count ?? data.length;
      return { items: data, total, next_offset: offset + limit < total ? offset + limit : null };
    },
  }),
  endpoint({
    method: "GET",
    path: "/projects/{projectId}",
    scope: "read",
    allow: { tables: new Set(["project"]), rpcs: new Set() },
    operationId: "getProject",
    summary: "One project the token's person reads.",
    description:
      "Answers 404 for a project the person does not read, as for one that does not exist.",
    response: R.project,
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
  }),
  ...READ_ENDPOINTS,
  ...ANALYSIS_ENDPOINTS,
  ...UPLOAD_ENDPOINTS,
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const INTEGER = /^(0|[1-9][0-9]{0,5})$/;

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
      const name = part.slice(1, -1);
      if (!(INTEGER_PARAMS.has(name) ? INTEGER : UUID).test(value)) return null;
      params[name] = value;
    } else if (part !== value) return null;
  }
  return params;
}

/** The endpoint a method and a path below `/api/v1` reach, with its parameters (tests, R122). */
export function findEndpoint(method: string, path: string, endpoints: Endpoint[] = ENDPOINTS) {
  for (const endpoint of endpoints) {
    const params = endpoint.method === method ? match(path, endpoint.path) : null;
    if (params) return { endpoint, params };
  }
  return null;
}

/**
 * A body read as it arrives, at most `max` bytes: a chunked body without a length is cut off at
 * the limit, never buffered whole. null beyond the limit.
 */
async function readBody(request: Request, max: number): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

/** What a call targets: an endpoint, or the API's own description (R122). */
type Target = { endpoint: Endpoint; params: Record<string, string> } | { openapi: true };

const OPENAPI = { operationId: "getOpenApi", scope: "read" as const };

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
  // R127: the upload endpoints exist only while uploads through the API are on; R137: the tender
  // upload endpoints only while tender uploads are on too.
  let uploadsOn: boolean;
  let tenderOn: boolean;
  try {
    uploadsOn = endpoints.some((e) => e.uploads) && (await (deps.uploadsEnabled?.() ?? false));
    tenderOn =
      uploadsOn &&
      endpoints.some((e) => e.tenderUploads) &&
      (await (deps.tenderUploadsEnabled?.() ?? false));
  } catch {
    return error(503, "unavailable");
  }
  endpoints = endpoints.filter((e) => (uploadsOn || !e.uploads) && (tenderOn || !e.tenderUploads));
  let target: Target;
  if (path === "/openapi.json") {
    if (request.method !== "GET")
      return json(405, { error: "method_not_allowed" }, { allow: "GET" });
    target = { openapi: true };
  } else {
    const candidates = endpoints
      .map((e) => ({ endpoint: e, params: match(path, e.path) }))
      .filter((c) => c.params !== null);
    if (candidates.length === 0) return error(404, "not_found");
    const found = candidates.find((c) => c.endpoint.method === request.method);
    if (!found?.params)
      return json(
        405,
        { error: "method_not_allowed" },
        { allow: [...new Set(candidates.map((c) => c.endpoint.method))].join(", ") },
      );
    target = { endpoint: found.endpoint, params: found.params };
  }

  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/)?.[1] ?? "";
  const sign = deps.signer;
  let session: ApiSession | null;
  try {
    session = await sign(token);
  } catch {
    return error(503, "unavailable");
  }
  // No row for a call without a live token: there is no token to log it under.
  if (!session) return error(401, "unauthorized");

  // R123: the call starts in the log, under the token's own session, and within its limits.
  const started = Date.now();
  const log = deps.log ?? databaseLog;
  const what = "openapi" in target ? OPENAPI : target.endpoint;
  const project = pathProject(path);
  let start: Awaited<ReturnType<CallLog["begin"]>>;
  try {
    start = await log.begin(session, token, sign, {
      operation: what.operationId,
      scope: what.scope,
      projectId: project !== null && UUID.test(project) ? project : null,
    });
  } catch (failure) {
    if (failure instanceof CallStartRefused) return error(401, "unauthorized");
    // Fail closed: a call the log cannot record is not served.
    if (failure instanceof CallStartFailed && failure.busy)
      return json(503, { error: "unavailable" }, { "retry-after": "5" });
    return error(503, "unavailable");
  }
  if (start.kind === "refused") {
    const response = json(
      429,
      { error: start.refused === "rate" ? "rate_limited" : "daily_cap_reached" },
      { "retry-after": String(start.retryAfter) },
    );
    if (start.id)
      await log
        .end(start.id, {
          status: 429,
          items: 0,
          modelCalls: 0,
          responseBytes: 0,
          durationMs: Date.now() - started,
        })
        .catch(() => console.error("api call log: the end was not written (client)"));
    return response;
  }

  let modelCalls = 0;
  const resolve = deps.model ?? ((task: ModelTask) => resolveModel(task));
  const model = async (task: ModelTask) => {
    // Past the person's daily cap a read makes no model call (a search runs without variants);
    // an analysis past it was refused above.
    // An upload's classification is counted as a read's model call (R127).
    if (!start.modelAllowed && what.scope !== "analyse") throw new DailyModelCapReached();
    const id = start.id;
    return counted(await resolve(task), async () => {
      // A read's model call is recorded within the person's day before it is made; an analysis
      // was counted at its start.
      if (what.scope !== "analyse" && !(await log.spend(id))) throw new DailyModelCapReached();
      modelCalls++;
    });
  };
  let response: Response;
  try {
    response =
      "openapi" in target
        ? json(200, openApiDocument(endpoints, pkg.version))
        : await serve(request, url, path, deps, session, token, target, model);
  } catch {
    // A body the caller stopped sending, or a defect: the call still ends in the log.
    response = error(500, "internal");
  }
  const text = await response.clone().text();
  let items = 0;
  if (response.status === 200) {
    try {
      const answer = JSON.parse(text) as { items?: unknown };
      items = Array.isArray(answer.items) ? answer.items.length : 1;
    } catch {
      items = 1;
    }
  }
  try {
    await log.end(start.id, {
      status: response.status,
      items,
      modelCalls,
      responseBytes: new TextEncoder().encode(text).length,
      durationMs: Date.now() - started,
    });
  } catch {
    // The work is done: the answer stands even when its end cannot be written.
    console.error("api call log: the end was not written (client)");
  }
  return response;
}

async function serve(
  request: Request,
  url: URL,
  path: string,
  deps: ApiDeps,
  session: ApiSession,
  token: string,
  target: { endpoint: Endpoint; params: Record<string, string> },
  model: (task: ModelTask) => Promise<ModelClient>,
): Promise<Response> {
  const sign = deps.signer as Signer;
  const { endpoint, params } = target;
  if (!session.scopes.includes(endpoint.scope)) return error(403, "forbidden");
  const project = pathProject(path);
  if (project !== null && !reachesProject(session, project)) return error(403, "forbidden");
  let body: unknown = null;
  let bytes: Uint8Array | null = null;
  if (request.method === "POST" || request.method === "PUT") {
    const max = endpoint.maxBody ?? MAX_BODY;
    if (Number(request.headers.get("content-length") ?? 0) > max) return error(413, "too_large");
    // A POST takes JSON; a PUT (R127, a part of a file) raw bytes.
    const type = request.method === "POST" ? "application/json" : "application/octet-stream";
    const given = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
    if (given !== type) return error(415, "unsupported_media_type");
    const read = await readBody(request, max);
    if (read === null) return error(413, "too_large");
    if (request.method === "PUT") bytes = read;
    else {
      const text = new TextDecoder().decode(read);
      try {
        body = text === "" ? {} : JSON.parse(text);
      } catch {
        return error(400, "bad_request");
      }
    }
  }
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
    const { q, b } = inputs(endpoint, url.searchParams, body);
    return json(
      200,
      await endpoint.handle({
        session,
        db,
        params,
        query: url.searchParams,
        body,
        bytes,
        q,
        b,
        model,
      }),
    );
  } catch (failure) {
    // R127: an answer the endpoint chose (a batch closed, a part not expected).
    if (failure instanceof ApiFailure)
      return failure.retryAfter === null
        ? error(failure.status, failure.code)
        : json(
            failure.status,
            { error: failure.code },
            { "retry-after": String(failure.retryAfter) },
          );
    // A database refusal (a token revoked within its minute, a policy) reads as forbidden; nothing
    // of the request, the token or the data is echoed.
    // R121: the deployment's model cap (shared by the screens and the API) or no model configured.
    if (failure instanceof CallCapError) return error(429, "model_cap_reached");
    // R123: an endpoint that needs the model past the person's day.
    if (failure instanceof DailyModelCapReached) return error(429, "daily_cap_reached");
    if (failure instanceof NoProviderError) return error(503, "no_model");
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
