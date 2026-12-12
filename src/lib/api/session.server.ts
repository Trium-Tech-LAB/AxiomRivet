import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { supabasePublishableKey, supabaseUrl } from "../supabase-config";
import { type Allowlist, ApiSessionEnded, guardedFetch } from "./guard";
import { API_TOKEN_PATTERN, type ApiSession } from "./signer";

export type Db = SupabaseClient<Database>;

/** Turns a caller's token into a session, or null when it opens none. */
export type Signer = (token: string) => Promise<ApiSession | null>;

/** The signer process, reached over HTTP with the key the two processes share. */
export function httpSigner(url: string, key: string, base: typeof fetch = fetch): Signer {
  const endpoint = `${url.replace(/\/+$/, "")}/session`;
  return async (token) => {
    if (!API_TOKEN_PATTERN.test(token)) return null;
    const response = await base(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", "x-axr-signer-key": key },
      body: JSON.stringify({ token }),
    });
    if (response.status === 401) return null;
    if (!response.ok) throw new Error(`signer: ${response.status}`);
    return (await response.json()) as ApiSession;
  };
}

/** The signer named by the environment, or null: then the API answers as unavailable. */
export function signerFromEnv(): Signer | null {
  const url = process.env.AXR_API_SIGNER_URL ?? "";
  const key = process.env.AXR_API_SIGNER_KEY ?? "";
  return url && key.length >= 32 ? httpSigner(url, key) : null;
}

/** A client without a session: the API's switch is read with the anonymous key. */
export const anonDb = (): Db =>
  createClient<Database>(supabaseUrl, supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

/**
 * The client of one call: it reads as the token's person, through that person's policies, and
 * only what the endpoint's list allows. A call that outlives the session's minute signs again.
 */
export function sessionDb(session: ApiSession, token: string, sign: Signer, allow: Allowlist): Db {
  let current = session;
  return createClient<Database>(supabaseUrl, supabasePublishableKey, {
    accessToken: async () => {
      if (current.sessionExpiresAt - Date.now() < 5_000) {
        const next = await sign(token);
        if (!next) throw new ApiSessionEnded("the API token is no longer live");
        current = next;
      }
      return current.jwt;
    },
    global: { fetch: guardedFetch(supabaseUrl, allow) },
  });
}
