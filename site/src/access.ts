// Verifies the token Cloudflare Access adds to every request it lets through to a protected path
// (header `Cf-Access-Jwt-Assertion`). Access itself signs the person in at the edge; the Worker
// checks the token again, so that a request reaching it by another route (a misconfigured or
// removed Access application, a workers.dev or preview URL) is refused rather than trusted.
// https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/

export type AccessConfig = {
  /** The Zero Trust team domain, `<team>.cloudflareaccess.com`. */
  teamDomain: string;
  /** The Application Audience (AUD) tag of the Access application protecting the path. */
  audience: string;
};

export type AccessIdentity = { email: string };

type Jwk = JsonWebKey & { kid?: string };
type KeySet = { keys: Jwk[] };
export type FetchKeys = (url: string) => Promise<KeySet>;

const TEAM = /^[a-z0-9-]+\.cloudflareaccess\.com$/;
const AUD = /^[0-9a-f]{64}$/;
/** Clock skew tolerated on `exp`, `nbf` and `iat`, in seconds. */
const SKEW = 60;
const KEYS_TTL_MS = 3600_000;

/** The configuration from the Worker's variables, or null (the screen is then off). */
export function accessConfig(teamDomain?: string, audience?: string): AccessConfig | null {
  const team = teamDomain?.trim().toLowerCase() ?? "";
  const aud = audience?.trim().toLowerCase() ?? "";
  return TEAM.test(team) && AUD.test(aud) ? { teamDomain: team, audience: aud } : null;
}

function base64urlBytes(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  const padded = text.replaceAll("-", "+").replaceAll("_", "/");
  try {
    const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function json(part: string): Record<string, unknown> | null {
  const bytes = base64urlBytes(part);
  if (bytes === null) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const defaultFetch: FetchKeys = async (url) => {
  const response = await fetch(url, { cf: { cacheTtl: 300 } } as RequestInit);
  if (!response.ok) throw new Error(`access certs: ${response.status}`);
  return (await response.json()) as KeySet;
};

let cached: { url: string; at: number; keys: Jwk[] } | null = null;

/** Forgets the cached signing keys (tests). */
export function resetAccessKeys(): void {
  cached = null;
}

async function signingKey(
  config: AccessConfig,
  kid: string,
  now: number,
  fetchKeys: FetchKeys,
): Promise<Jwk | null> {
  const url = `https://${config.teamDomain}/cdn-cgi/access/certs`;
  const fresh = cached !== null && cached.url === url && now - cached.at < KEYS_TTL_MS;
  let key = fresh ? cached?.keys.find((k) => k.kid === kid) : undefined;
  // An unknown kid after a key rotation: fetch the set again, once.
  if (key === undefined) {
    const set = await fetchKeys(url).catch(() => null);
    if (set === null || !Array.isArray(set.keys)) return null;
    cached = { url, at: now, keys: set.keys };
    key = set.keys.find((k) => k.kid === kid);
  }
  return key !== undefined && key.kty === "RSA" ? key : null;
}

/**
 * The identity in a request's Access token, or null when the token is absent, malformed, signed
 * by another key, issued for another team or application, expired, or carries no e-mail.
 */
export async function verifyAccess(
  request: Request,
  config: AccessConfig,
  now = Date.now(),
  fetchKeys: FetchKeys = defaultFetch,
): Promise<AccessIdentity | null> {
  const token = request.headers.get("cf-access-jwt-assertion") ?? "";
  if (token.length === 0 || token.length > 8192) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [rawHeader, rawPayload, rawSignature] = parts as [string, string, string];
  const header = json(rawHeader);
  const payload = json(rawPayload);
  const signature = base64urlBytes(rawSignature);
  if (header === null || payload === null || signature === null) return null;
  if (header.alg !== "RS256" || typeof header.kid !== "string") return null;

  const jwk = await signingKey(config, header.kid, now, fetchKeys);
  if (jwk === null) return null;
  let valid = false;
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      signature,
      new TextEncoder().encode(`${rawHeader}.${rawPayload}`),
    );
  } catch {
    return null;
  }
  if (!valid) return null;

  const seconds = Math.floor(now / 1000);
  if (payload.iss !== `https://${config.teamDomain}`) return null;
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(config.audience)) return null;
  if (typeof payload.exp !== "number" || payload.exp + SKEW <= seconds) return null;
  if (typeof payload.nbf === "number" && payload.nbf - SKEW > seconds) return null;
  if (typeof payload.iat === "number" && payload.iat - SKEW > seconds) return null;
  if (typeof payload.email !== "string" || !payload.email.includes("@")) return null;
  return { email: payload.email };
}
