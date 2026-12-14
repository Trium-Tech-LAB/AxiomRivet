import type { z } from "zod";
import type { ModelClient } from "../llm";
import type { ModelTask } from "../model-settings/tasks";
import type { Allowlist } from "./guard";
import type { Db } from "./session.server";
import type { ApiScope, ApiSession } from "./signer";

// R122: what an endpoint of the API is, apart from the router so that the modules declaring
// endpoints (read.server.ts, analyse.server.ts) do not import the router that lists them.

export type ApiCall = {
  session: ApiSession;
  db: Db;
  params: Record<string, string>;
  query: URLSearchParams;
  /** A POST's JSON body (R121), at most the endpoint's `maxBody` bytes; null for a GET or a PUT. */
  body: unknown;
  /** A PUT's raw bytes (R127, a part of an uploaded file); null otherwise. */
  bytes: Uint8Array | null;
  /** The deployment's model for a task, as the screens resolve it: metered against the cap. */
  model: (task: ModelTask) => Promise<ModelClient>;
};

/** A call as its endpoint's code receives it: the query and the body read through its schemas. */
export type TypedCall<Q, B> = ApiCall & { q: Q; b: B };

/** A POST's body: a question and its filters fit well within it. */
export const MAX_BODY = 16_384;

/**
 * An answer other than 200 that an endpoint's code chooses (R127: a batch closed, a part not
 * expected), with the one error code it carries.
 */
export class ApiFailure extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 410 | 413 | 429,
    readonly code: string,
    /** Seconds to wait, sent as `Retry-After` (R129: a 429). */
    readonly retryAfter: number | null = null,
  ) {
    super(code);
  }
}

export type Endpoint = {
  /** PUT only for a part of an uploaded file (R127), whose body is raw bytes. */
  method: "GET" | "POST" | "PUT";
  /** Path below `/api/v1`, `{name}` for a parameter. */
  path: string;
  scope: ApiScope;
  allow: Allowlist;
  /** R122: the OpenAPI document's name of the operation, the typed client's method. */
  operationId: string;
  /** One line, then what the endpoint does and never does, for a person and for a model. */
  summary: string;
  description: string;
  /** The query string, read strictly by the router: an unknown parameter answers 400. */
  query?: z.ZodObject;
  /** A POST's JSON body, read strictly by the router. */
  body?: z.ZodObject;
  /** The largest body the endpoint takes, in bytes: MAX_BODY when not said. */
  maxBody?: number;
  /**
   * R127: an upload endpoint, which answers as absent while uploads through the API are off,
   * whatever the API's own switch.
   */
  uploads?: true;
  /**
   * R137: a tender upload endpoint, which also answers as absent while tender uploads through the
   * API are off. Implies `uploads`.
   */
  tenderUploads?: true;
  /** What a 200 answers; every endpoint's answers are tested against it. */
  response: z.ZodType;
  handle: (call: TypedCall<unknown, unknown>) => Promise<unknown>;
};

/** An endpoint whose code receives its query and body typed by their schemas. */
export function endpoint<
  Q extends z.ZodObject = z.ZodObject<Record<string, never>>,
  B extends z.ZodObject = z.ZodObject<Record<string, never>>,
>(
  e: Omit<Endpoint, "query" | "body" | "handle"> & {
    query?: Q;
    body?: B;
    handle: (call: TypedCall<z.output<Q>, z.output<B>>) => Promise<unknown>;
  },
): Endpoint {
  return e as unknown as Endpoint;
}
