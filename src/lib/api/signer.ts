import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * R119: the signer. The only code that holds the database's signing secret on behalf of the API
 * (docs/DEPLOY.md, "Code-mode API"): it runs in its own process (scripts/api-signer.ts), never in
 * the web application, as the digest's command does. The application sends it a caller's token;
 * the signer asks the database whether the token is live (`api_token_resolve`, with the anonymous
 * key, no service role) and, if so, signs a one-minute session for the token's person carrying
 * the claim `axr_api_token`, which row-level security reads.
 */

import type { ApiScope } from "./scopes";

export type { ApiScope } from "./scopes";

/** A token's text: `axr_` and 43 characters of base64url (32 random bytes). */
export const API_TOKEN_PATTERN = /^axr_[A-Za-z0-9_-]{43}$/;

/** How long a session lives: one is signed per call, refreshed if a call outlives it. */
export const API_SESSION_SECONDS = 60;

export type ResolvedToken = {
  tokenId: string;
  userId: string;
  scopes: ApiScope[];
  /** null: every project the person reads at the time of the call. */
  projectIds: string[] | null;
  expiresAt: string;
};

export type ApiSession = ResolvedToken & { jwt: string; sessionExpiresAt: number };

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/** Signs the session of a live token, never beyond the token's own expiry. */
export function signSession(secret: string, token: ResolvedToken, now = Date.now()): ApiSession {
  const iat = Math.floor(now / 1000);
  const exp = Math.min(iat + API_SESSION_SECONDS, Math.floor(Date.parse(token.expiresAt) / 1000));
  if (!(exp > iat)) throw new Error("token expired");
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({
      sub: token.userId,
      role: "authenticated",
      aud: "authenticated",
      // The token was created at the level its person had then; the database refuses the session
      // when the deployment requires a second factor and the token was not created with it.
      aal: "aal2",
      axr_api_token: token.tokenId,
      iat,
      exp,
    }),
  );
  const signature = createHmac("sha256", secret).update(`${header}.${claims}`).digest("base64url");
  return { ...token, jwt: `${header}.${claims}.${signature}`, sessionExpiresAt: exp * 1000 };
}

type ResolveRow = {
  token_id: string;
  user_id: string;
  scopes: ApiScope[];
  project_ids: string[] | null;
  expires_at: string;
};

/**
 * Asks the database about a token through PostgREST with the anonymous key. Null for any text
 * that is not a live token; throws only when the database cannot be reached.
 */
export async function resolveToken(
  restUrl: string,
  anonKey: string,
  token: string,
  base: typeof fetch = fetch,
): Promise<ResolvedToken | null> {
  if (!API_TOKEN_PATTERN.test(token)) return null;
  const response = await base(`${restUrl}/rest/v1/rpc/api_token_resolve`, {
    method: "POST",
    headers: { apikey: anonKey, "content-type": "application/json" },
    body: JSON.stringify({ p_token: token }),
  });
  if (!response.ok) throw new Error(`resolve: ${response.status}`);
  const rows = (await response.json()) as ResolveRow[];
  const row = rows[0];
  if (!row) return null;
  return {
    tokenId: row.token_id,
    userId: row.user_id,
    scopes: row.scopes,
    projectIds: row.project_ids,
    expiresAt: row.expires_at,
  };
}

/** Constant-time comparison of the key the application presents to the signer. */
export function sameKey(given: string | null, expected: string): boolean {
  if (given === null) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type SignerOptions = {
  secret: string;
  /** The key the application presents (`x-axr-signer-key`), shared by the two processes only. */
  key: string;
  resolve: (token: string) => Promise<ResolvedToken | null>;
  now?: () => number;
};

/**
 * The signer's one route, `POST /session` with `{ "token": "axr_..." }`: 200 with the session,
 * 401 for a token that opens none, 403 without the application's key. Logs nothing of a token.
 */
export function signerHandler(options: SignerOptions): (request: Request) => Promise<Response> {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  return async (request) => {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/session")
      return json(404, { error: "not_found" });
    if (!sameKey(request.headers.get("x-axr-signer-key"), options.key))
      return json(403, { error: "forbidden" });
    let token: unknown;
    try {
      token = ((await request.json()) as { token?: unknown }).token;
    } catch {
      return json(400, { error: "bad_request" });
    }
    if (typeof token !== "string") return json(400, { error: "bad_request" });
    const resolved = await options.resolve(token);
    if (!resolved) return json(401, { error: "unauthorized" });
    try {
      return json(200, signSession(options.secret, resolved, options.now?.() ?? Date.now()));
    } catch {
      return json(401, { error: "unauthorized" });
    }
  };
}
