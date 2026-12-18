/**
 * A budget of wrong passwords (review F10), as sign-in-code.server.ts keeps one for codes and
 * links: every password tried on the sign-in page, or on an invitation link for an address that
 * already has an account, is claimed here before Auth is asked. Auth's own limits count per IP
 * address, and behind the application every request comes from the application's address, so
 * they are a ceiling for the whole server, not a limit per person. Two budgets an hour:
 * PASSWORD_FAILURES_PER_ADDRESS for one address, whoever tries it, and
 * PASSWORD_FAILURES_PER_CLIENT for one client, whatever the address. A right password gives its
 * claim back. The address's budget is not the server's: wrong passwords on one address never
 * block another one, nor sign-in by an e-mailed code.
 */
import type { Claim } from "./sign-in-code.server";

// shortcut: kept in this process only, like the limits of sign-in-code.server.ts; a deployment
// runs one application process (docs/DEPLOY.md), and a restart forgets the failures counted.
export const PASSWORD_FAILURES_PER_ADDRESS = 10;
export const PASSWORD_FAILURES_PER_CLIENT = 30;
const HOUR = 3_600_000;
/** At most this many addresses and clients counted: past it, a new one is refused until some age. */
const MAX_KEYS = 10_000;

const byAddress = new Map<string, { at: number }[]>();
const byClient = new Map<string, { at: number }[]>();
let prunedAt = 0;

function prune(now: number) {
  // Swept at most once a minute, so a request never scans them all.
  if (now - prunedAt < 60_000 && byAddress.size < MAX_KEYS && byClient.size < MAX_KEYS) return;
  prunedAt = now;
  for (const counts of [byAddress, byClient])
    for (const [key, claims] of counts) {
      const live = claims.filter((c) => now - c.at < HOUR);
      if (live.length === 0) counts.delete(key);
      else counts.set(key, live);
    }
}

/** The claims of the last hour under a key; null when the key is new and no room is left. */
function claimsOf(counts: Map<string, { at: number }[]>, key: string, now: number) {
  const claims = counts.get(key)?.filter((c) => now - c.at < HOUR);
  if (claims) return claims;
  return counts.size >= MAX_KEYS ? null : [];
}

/**
 * The client a request comes from: the address the HTTPS proxy forwards (it replaces whatever
 * the browser sent, deploy/caddy/proxy.Caddyfile), the nearest one when there are several.
 * "direct" for a request that reached the application without a proxy.
 */
export function clientOf(forwardedFor: string | undefined): string {
  const nearest = forwardedFor?.split(",").at(-1)?.trim();
  return nearest ? nearest.slice(0, 64) : "direct";
}

/**
 * Claims one password attempt for this address from this client, synchronously, before Auth is
 * asked: concurrent attempts each take their own. Null when either budget of the hour is spent.
 */
export function claimPasswordAttempt(
  email: string,
  client: string,
  now = Date.now(),
): Claim | null {
  prune(now);
  const address = email.trim().toLowerCase();
  const forAddress = claimsOf(byAddress, address, now);
  const forClient = claimsOf(byClient, client, now);
  if (!forAddress || !forClient) return null;
  if (forAddress.length >= PASSWORD_FAILURES_PER_ADDRESS) return null;
  if (forClient.length >= PASSWORD_FAILURES_PER_CLIENT) return null;
  const claim = { at: now };
  byAddress.set(address, [...forAddress, claim]);
  byClient.set(client, [...forClient, claim]);
  return {
    release: () => {
      for (const [counts, key] of [
        [byAddress, address],
        [byClient, client],
      ] as const) {
        const left = counts.get(key)?.filter((c) => c !== claim) ?? [];
        if (left.length === 0) counts.delete(key);
        else counts.set(key, left);
      }
    },
  };
}

/** For tests: forgets every failure counted. */
export function resetPasswordLimits() {
  byAddress.clear();
  byClient.clear();
  prunedAt = 0;
}
