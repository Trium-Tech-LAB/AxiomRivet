// R122: a typed client of the AxiomRivet API, for code a person or a model writes on the caller's
// side. One dependency-free file over `fetch`, typed by schema.d.ts (generated from
// openapi.json): each method is an operation of the document, named by its `operationId`.
//
//   const axr = axiomrivet({ baseUrl: "https://axr.example/api/v1", token: process.env.AXR_TOKEN });
//   const hits = await axr.searchProject({ projectId, q: "débit d'air neuf" });
//
// The token is the person's own: what it reads goes to whatever model the calling code hands it
// to. Keep it out of prompts and logs.
import type { operations } from "./schema";

type Op = keyof operations;
type Params<O extends Op> = operations[O] extends { parameters: infer P } ? P : never;
type PathOf<O extends Op> =
  Params<O> extends { path: infer A } ? (A extends object ? A : never) : never;
type QueryOf<O extends Op> =
  Params<O> extends { query?: infer Q } ? (Q extends object ? Q : never) : never;
type BodyOf<O extends Op> = operations[O] extends {
  requestBody: { content: { "application/json": infer B } };
}
  ? B
  : operations[O] extends { requestBody: { content: { "application/octet-stream": unknown } } }
    ? Bytes
    : never;

/** A part of a file sent by PUT (R127): its raw bytes. */
export type Bytes = Uint8Array | ArrayBuffer | Blob;

/**
 * What one method takes: the path parameters and the query at the top level, a POST's JSON
 * `body`, or a PUT's raw bytes as `body`.
 */
export type Input<O extends Op> = ([PathOf<O>] extends [never] ? unknown : PathOf<O>) &
  ([QueryOf<O>] extends [never] ? unknown : Partial<QueryOf<O>>) &
  ([BodyOf<O>] extends [never] ? unknown : { body: BodyOf<O> });

/** What one method answers with 200. */
export type Output<O extends Op> = operations[O] extends {
  responses: { 200: { content: { "application/json": infer R } } };
}
  ? R
  : never;

/** An answer other than 200: the status and the API's error code, never data. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly operation: string,
    /** Seconds to wait before calling again, when the answer says (429, 503). */
    readonly retryAfter: number | null = null,
  ) {
    super(`${operation}: ${status} ${code}`);
  }
}

/** Each operation of the document: its method and its path. */
export const OPERATIONS = {
  getMe: ["GET", "/me"],
  listProjects: ["GET", "/projects"],
  getProject: ["GET", "/projects/{projectId}"],
  searchProject: ["GET", "/projects/{projectId}/search"],
  getFragment: ["GET", "/projects/{projectId}/fragments/{fragmentId}"],
  listChecks: ["GET", "/projects/{projectId}/checks"],
  listRequirements: ["GET", "/projects/{projectId}/requirements"],
  listRemarks: ["GET", "/projects/{projectId}/remarks"],
  listRegister: ["GET", "/projects/{projectId}/register"],
  getSteering: ["GET", "/projects/{projectId}/steering"],
  askAssistant: ["POST", "/projects/{projectId}/assistant/questions"],
  assessRemark: ["POST", "/projects/{projectId}/remarks/{remarkId}/assessment"],
  runCheck: ["POST", "/projects/{projectId}/checks/{checkId}/run"],
  openUpload: ["POST", "/projects/{projectId}/uploads"],
  putUploadPart: ["PUT", "/projects/{projectId}/uploads/{batchId}/files/{ordinal}/parts/{part}"],
  closeUploadFile: ["POST", "/projects/{projectId}/uploads/{batchId}/files/{ordinal}/close"],
  advanceUpload: ["POST", "/projects/{projectId}/uploads/{batchId}/advance"],
  getUpload: ["GET", "/projects/{projectId}/uploads/{batchId}"],
  openTenderUpload: ["POST", "/projects/{projectId}/tender-uploads"],
  putTenderUploadPart: [
    "PUT",
    "/projects/{projectId}/tender-uploads/{batchId}/files/{ordinal}/parts/{part}",
  ],
  closeTenderUploadFile: [
    "POST",
    "/projects/{projectId}/tender-uploads/{batchId}/files/{ordinal}/close",
  ],
  getTenderUpload: ["GET", "/projects/{projectId}/tender-uploads/{batchId}"],
  openDeposit: ["POST", "/projects/{projectId}/deposits"],
  putDepositPart: ["PUT", "/projects/{projectId}/deposits/{batchId}/files/{ordinal}/parts/{part}"],
  closeDepositFile: ["POST", "/projects/{projectId}/deposits/{batchId}/files/{ordinal}/close"],
  getDeposit: ["GET", "/projects/{projectId}/deposits/{batchId}"],
} as const satisfies Record<Op, readonly ["GET" | "POST" | "PUT", string]>;

export type Client = { [O in Op]: (input: Input<O>) => Promise<Output<O>> };

export function axiomrivet(options: {
  /** The API's root, ending in `/api/v1`. */
  baseUrl: string;
  token: string;
  fetch?: typeof fetch;
}): Client {
  const send = options.fetch ?? fetch;
  const call = async (operation: Op, input: Record<string, unknown>) => {
    const [method, pattern] = OPERATIONS[operation];
    const rest = { ...input };
    const path = pattern.replace(/\{(\w+)\}/g, (_, name: string) => {
      const value = rest[name];
      delete rest[name];
      if (typeof value !== "string" && typeof value !== "number")
        throw new TypeError(`${operation}: ${name} is required`);
      return encodeURIComponent(String(value));
    });
    const { body, ...query } = rest;
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(query))
      if (value !== undefined && value !== null) search.set(key, String(value));
    const url = `${options.baseUrl.replace(/\/$/, "")}${path}${search.size ? `?${search}` : ""}`;
    const type: Record<string, string> = {
      POST: "application/json",
      PUT: "application/octet-stream",
    };
    const response = await send(url, {
      method,
      headers: {
        authorization: `Bearer ${options.token}`,
        ...(type[method] ? { "content-type": type[method] } : {}),
      },
      ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
      ...(method === "PUT" ? { body: body as BodyInit } : {}),
    });
    const answer = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) {
      const wait = Number(response.headers.get("retry-after"));
      throw new ApiError(
        response.status,
        answer.error ?? "unknown",
        operation,
        Number.isInteger(wait) && wait > 0 ? wait : null,
      );
    }
    return answer;
  };
  return Object.fromEntries(
    Object.keys(OPERATIONS).map((operation) => [
      operation,
      (input: Record<string, unknown> = {}) => call(operation as Op, input),
    ]),
  ) as unknown as Client;
}

/** Every page of a listing, `limit` items at a time (at most 100). */
export async function* pages<T>(
  list: (input: {
    offset: number;
    limit: number;
  }) => Promise<{ items: T[]; next_offset: number | null }>,
  limit = 100,
): AsyncGenerator<T> {
  for (let offset: number | null = 0; offset !== null; ) {
    const page: { items: T[]; next_offset: number | null } = await list({ offset, limit });
    yield* page.items;
    offset = page.next_offset;
  }
}
