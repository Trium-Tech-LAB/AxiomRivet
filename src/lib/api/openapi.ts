import { z } from "zod";
import type { Endpoint } from "./endpoint";
import { INTEGER_PARAMS } from "./params";

/**
 * R122: the OpenAPI 3.1 document of the API, built from the endpoints' own Zod schemas (query,
 * body and answer), so the document cannot drift from the code that reads and answers. Served at
 * `/api/v1/openapi.json` to a live token, written to `api-client/openapi.json` for the typed
 * client (`pnpm api:client`).
 */

/** The answers every endpoint may give besides 200, with the one error code each carries. */
const ERRORS: Record<string, { description: string; codes: string[]; retryAfter?: string }> = {
  "400": {
    description: "A query parameter or a body the endpoint does not take.",
    codes: ["bad_request"],
  },
  "401": { description: "No token, or one revoked, expired or unknown.", codes: ["unauthorized"] },
  "403": {
    description:
      "The token lacks the endpoint's scope or the project, or the person may not do this.",
    codes: ["forbidden"],
  },
  "404": {
    description: "No such path, or a project or item the person does not read.",
    codes: ["not_found"],
  },
  "409": {
    description:
      "An upload endpoint only (R127): a part or a file not expected (`unexpected`), a file closed while a part is missing (`parts_missing`), another call staging the same batch (`busy`, retry), or a deposit for a register entry not awaiting an index (`not_awaiting_index`, R138).",
    codes: ["unexpected", "parts_missing", "busy", "not_awaiting_index"],
  },
  "410": {
    description: "An upload endpoint only (R127): the batch is past its 72 hours.",
    codes: ["closed"],
  },
  "413": {
    description:
      "A body over the endpoint's size (16 KB for JSON, 4 MiB for a manifest, 8 MiB for a part), or a manifest over the deployment's limits of a batch (`over_limits`).",
    codes: ["too_large", "over_limits"],
  },
  "415": {
    description:
      "A body that is not `application/json`, or for a part not `application/octet-stream`.",
    codes: ["unsupported_media_type"],
  },
  "429": {
    description:
      "A limit is reached: the token's calls per minute (the calls of uploads in a budget of their own), or for a part the token's parts at once (`rate_limited`), the person's analyses of the day (`daily_cap_reached`, an analysis endpoint), the person's files or bytes of the day (`daily_upload_cap_reached`, opening an upload), or the deployment's model cap (`model_cap_reached`, an analysis endpoint, or a search while the reformulation is on).",
    codes: ["rate_limited", "daily_cap_reached", "daily_upload_cap_reached", "model_cap_reached"],
    retryAfter:
      "Seconds to wait before calling again, with `rate_limited` (at most 60) and `daily_cap_reached` or `daily_upload_cap_reached` (until midnight UTC).",
  },
  "503": {
    description: "The API is not reachable now, or no model is configured.",
    codes: ["unavailable", "no_model"],
    retryAfter: "Seconds to wait, when the call log was busy.",
  },
};

type Schema = Record<string, unknown>;

/** A Zod schema as JSON Schema 2020-12, the dialect of OpenAPI 3.1, without its `$schema` key. */
function jsonSchema(schema: z.ZodType, io: "input" | "output"): Schema {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, { io, unrepresentable: "any" }) as Schema;
  return rest;
}

function parameters(endpoint: Endpoint) {
  const path = [...endpoint.path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
    name,
    in: "path",
    required: true,
    schema: INTEGER_PARAMS.has(name ?? "")
      ? { type: "integer", minimum: 0, maximum: 999999 }
      : { type: "string", format: "uuid" },
  }));
  if (!endpoint.query) return path;
  const query = jsonSchema(endpoint.query, "input") as {
    properties?: Record<string, Schema>;
    required?: string[];
  };
  return [
    ...path,
    ...Object.entries(query.properties ?? {}).map(([name, schema]) => ({
      name,
      in: "query",
      required: query.required?.includes(name) ?? false,
      schema,
    })),
  ];
}

export function openApiDocument(endpoints: Endpoint[], version: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const e of endpoints) {
    const responses: Record<string, unknown> = {
      "200": {
        description: e.summary,
        content: { "application/json": { schema: jsonSchema(e.response, "output") } },
      },
    };
    for (const status of Object.keys(ERRORS)) {
      if ((status === "413" || status === "415") && e.method === "GET") continue;
      if ((status === "409" || status === "410") && !e.uploads) continue;
      responses[status] = { $ref: `#/components/responses/E${status}` };
    }
    paths[e.path] ??= {};
    (paths[e.path] as Record<string, unknown>)[e.method.toLowerCase()] = {
      operationId: e.operationId,
      summary: e.summary,
      description: `${e.description}\n\nScope: \`${e.scope}\`.`,
      tags: [e.scope],
      parameters: parameters(e),
      ...(e.method === "POST"
        ? {
            requestBody: {
              required: true,
              content: {
                // Strict, as the router reads it: an unknown field answers 400.
                "application/json": {
                  schema: jsonSchema((e.body ?? z.object({})).strict(), "input"),
                },
              },
            },
          }
        : e.method === "PUT"
          ? {
              requestBody: {
                required: true,
                content: {
                  "application/octet-stream": {
                    schema: { type: "string", format: "binary" },
                  },
                },
              },
            }
          : {}),
      responses,
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "AxiomRivet API",
      version,
      description:
        "A person's own client to their AxiomRivet deployment (R119 to R124): it reads what that person reads on the screens and asks for model proposals; it never validates, decides or sends. See docs/API-GUIDE.md.",
    },
    servers: [{ url: "/api/v1" }],
    security: [{ token: [] }],
    tags: [
      { name: "read", description: "Endpoints a token of scope `read` reaches." },
      { name: "analyse", description: "Endpoints a token of scope `analyse` reaches." },
      {
        name: "upload",
        description:
          "Endpoints a token of scope `upload` reaches, while the deployment's administrator keeps uploads through the API on (R127): files for the import screen, and a design office's deposits (R138).",
      },
      {
        name: "tender_upload",
        description:
          "Endpoints a token of scope `tender_upload` reaches, while the deployment's administrator keeps uploads and tender uploads through the API on (R137): files for the tender file's screen, where the person who sent them confirms them. Nothing of the tender file is read.",
      },
    ],
    paths,
    components: {
      securitySchemes: {
        token: {
          type: "http",
          scheme: "bearer",
          description:
            "A personal token `axr_...` created on the screen *API tokens* (`/settings/api`).",
        },
      },
      schemas: {
        Error: {
          type: "object",
          properties: {
            error: {
              type: "string",
              enum: [
                ...new Set([
                  ...Object.values(ERRORS).flatMap((e) => e.codes),
                  "method_not_allowed",
                  "internal",
                ]),
              ],
            },
          },
          required: ["error"],
          additionalProperties: false,
        },
      },
      responses: Object.fromEntries(
        Object.entries(ERRORS).map(([status, error]) => [
          `E${status}`,
          {
            description: `${error.description} Codes: ${error.codes.join(", ")}.`,
            ...(error.retryAfter && {
              headers: {
                "Retry-After": {
                  description: error.retryAfter,
                  required: false,
                  schema: { type: "integer", minimum: 1 },
                },
              },
            }),
            content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
          },
        ]),
      ),
    },
  };
}
