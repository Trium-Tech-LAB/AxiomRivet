// R122 example: the host side of a Cloudflare Code Mode connector built from the API's OpenAPI
// document. It is the caller's own Worker, holding the person's token as a secret: the code the
// model writes calls `axiomrivet.searchProject({...})` and never sees the token. AxiomRivet itself
// is never deployed on Cloudflare. The class around these two functions, with
// `@cloudflare/codemode` installed in the Worker:
//
//   import { OpenApiConnector, type OpenApiRequestOptions } from "@cloudflare/codemode";
//   export class AxiomRivetConnector extends OpenApiConnector {
//     name() { return "axiomrivet"; }
//     instructions() { return guide; } // docs/API-GUIDE.md, "What to tell the model"
//     spec() { return spec(); }
//     request(options: OpenApiRequestOptions) { return request(options, this.env); }
//   }
//
// Every operation is read or a proposal: none needs the connector's approval step, because the API
// writes no decision.
import document from "../../api-client/openapi.json" with { type: "json" };

/** The API's OpenAPI document, its server set to the deployment's address. */
export function spec(baseUrl?: string) {
  return baseUrl ? { ...document, servers: [{ url: baseUrl }] } : document;
}

export type ConnectorRequest = {
  path: string;
  method: string;
  params?: Record<string, unknown>;
  body?: unknown;
  headers?: Record<string, string>;
};

/** Sends one request of the model's code, adding the token here; throws on an answer not 200. */
export async function request(
  options: ConnectorRequest,
  env: { AXR_API_URL: string; AXR_TOKEN: string },
  send: typeof fetch = fetch,
): Promise<unknown> {
  if (!options.path.startsWith("/") || options.path.includes(".."))
    throw new Error("a path below the API's root");
  const method = options.method.toUpperCase();
  if (method !== "GET" && method !== "POST") throw new Error("the API takes GET and POST only");
  const url = new URL(`${env.AXR_API_URL.replace(/\/$/, "")}${options.path}`);
  for (const [key, value] of Object.entries(options.params ?? {}))
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  const response = await send(url, {
    method,
    // The model's headers are not forwarded: only the token and the content type are sent.
    headers: {
      authorization: `Bearer ${env.AXR_TOKEN}`,
      ...(method === "POST" ? { "content-type": "application/json" } : {}),
    },
    ...(method === "POST" ? { body: JSON.stringify(options.body ?? {}) } : {}),
  });
  const answer = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(`${response.status} ${answer.error ?? "unknown"}`);
  return answer;
}
