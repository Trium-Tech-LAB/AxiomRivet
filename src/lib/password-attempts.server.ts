/**
 * A budget of wrong passwords (review F10), as sign-in-code.server.ts keeps one for codes and
 * links: every password tried on the sign-in page, or on an invitation link for an address that
 * already has an account, is claimed here before Auth is asked. Auth applies no limit per IP
 * address in this deployment: every request reaches it from the application, and no header names
 * the person's address to it (docs/DEPLOY.md). Two budgets an hour:
 * PASSWORD_FAILURES_PER_ADDRESS for one address, whoever tries it, and
 * PASSWORD_FAILURES_PER_CLIENT for one client, whatever the address. A client is the address the
 * HTTPS proxy forwards, an IPv6 one by its /64; a loopback or absent address counts no client,
 * since everyone who comes through an SSH tunnel to a proxy on the loopback shares it. A right
 * password gives its claim back. The address's budget is not the server's: wrong passwords on one
 * address never block another one, nor sign-in by an e-mailed code.
 */
import type { Claim } from "./sign-in-code.server";

// shortcut: kept in this process only, like the limits of sign-in-code.server.ts; a deployment
// runs one application process (docs/DEPLOY.md), and a restart forgets the failures counted.
export const PASSWORD_FAILURES_PER_ADDRESS = 10;
export const PASSWORD_FAILURES_PER_CLIENT = 30;
const HOUR = 3_600_000;
/**
 * At most this many addresses, and as many clients, counted: past it, the key claimed least
 * recently is forgotten to make room, so a new address or client is never refused for want of it.
 */
export const PASSWORD_KEYS_COUNTED = 10_000;

const byAddress = new Map<string, { at: number }[]>();
const byClient = new Map<string, { at: number }[]>();
let prunedAt = 0;

function prune(now: number) {
  // Swept at most once a minute, so a request never scans them all.
  if (now - prunedAt < 60_000) return;
  prunedAt = now;
  for (const counts of [byAddress, byClient])
    for (const [key, claims] of counts) {
      const live = claims.filter((c) => now - c.at < HOUR);
      if (live.length === 0) counts.delete(key);
      else counts.set(key, live);
    }
}

/** The claims of the last hour under a key. */
function claimsOf(counts: Map<string, { at: number }[]>, key: string, now: number) {
  return counts.get(key)?.filter((c) => now - c.at < HOUR) ?? [];
}

/**
 * Records the claims of a key as its most recent: a Map keeps its keys in insertion order, so
 * the first key is the one claimed least recently, and it goes when the table is full.
 */
function record(counts: Map<string, { at: number }[]>, key: string, claims: { at: number }[]) {
  counts.delete(key);
  while (counts.size >= PASSWORD_KEYS_COUNTED) {
    const oldest = counts.keys().next().value;
    if (oldest === undefined) break;
    counts.delete(oldest);
  }
  counts.set(key, claims);
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** The four bytes of an IPv4 address, or null when it is not one. */
function ipv4(text: string): [number, number, number, number] | null {
  const match = IPV4.exec(text);
  if (!match) return null;
  const [, a = "", b = "", c = "", d = ""] = match;
  const bytes = [a, b, c, d].map(Number);
  const [w = 256, x = 256, y = 256, z = 256] = bytes;
  return bytes.every((n) => n <= 255) ? [w, x, y, z] : null;
}

/** The groups of one side of an IPv6 address's "::", an IPv4 tail as two groups. */
function groupsOf(half: string): number[] | null {
  if (half === "") return [];
  const out: number[] = [];
  const parts = half.split(":");
  for (const [i, part] of parts.entries()) {
    const v4 = i === parts.length - 1 ? ipv4(part) : null;
    if (v4) out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
    else if (/^[0-9a-f]{1,4}$/i.test(part)) out.push(Number.parseInt(part, 16));
    else return null;
  }
  return out;
}

/** The eight groups of an IPv6 address, or null when it is not one. */
function ipv6(text: string): number[] | null {
  const [first = "", second, ...more] = text.split("::");
  if (more.length > 0) return null;
  const head = groupsOf(first);
  const tail = second === undefined ? [] : groupsOf(second);
  if (!head || !tail) return null;
  const missing = 8 - head.length - tail.length;
  if (second === undefined ? missing !== 0 : missing < 1) return null;
  return [...head, ...Array<number>(missing).fill(0), ...tail];
}

/**
 * The client a request comes from: the address the HTTPS proxy forwards (it replaces whatever
 * the browser sent, deploy/caddy/proxy.Caddyfile), the nearest one when there are several; an
 * IPv6 address by its /64, which one person often holds whole. Null, no client counted, for a
 * loopback address (a proxy on the loopback, reached through SSH tunnels, gives it to everyone),
 * for a request that reached the application without a proxy, and for a value that is no address.
 */
export function clientOf(forwardedFor: string | undefined): string | null {
  const nearest = forwardedFor?.split(",").at(-1)?.trim().replace(/%.*$/, "") ?? "";
  const v4 = ipv4(nearest);
  if (v4) return v4[0] === 127 ? null : v4.join(".");
  const v6 = ipv6(nearest);
  if (!v6) return null;
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = v6;
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0) {
    if (f === 0 && g === 0 && h === 1) return null;
    if (f === 0xffff) return g >> 8 === 127 ? null : [g >> 8, g & 255, h >> 8, h & 255].join(".");
  }
  return `${[a, b, c, d].map((n) => n.toString(16)).join(":")}::/64`;
}

/**
 * Claims one password attempt for this address from this client, synchronously, before Auth is
 * asked: concurrent attempts each take their own. Null when either budget of the hour is spent.
 */
export function claimPasswordAttempt(
  email: string,
  client: string | null,
  now = Date.now(),
): Claim | null {
  prune(now);
  const address = email.trim().toLowerCase();
  const forAddress = claimsOf(byAddress, address, now);
  const forClient = client === null ? [] : claimsOf(byClient, client, now);
  if (forAddress.length >= PASSWORD_FAILURES_PER_ADDRESS) return null;
  if (forClient.length >= PASSWORD_FAILURES_PER_CLIENT) return null;
  const claim = { at: now };
  record(byAddress, address, [...forAddress, claim]);
  if (client !== null) record(byClient, client, [...forClient, claim]);
  return {
    release: () => {
      for (const [counts, key] of [
        [byAddress, address],
        [byClient, client],
      ] as const) {
        if (key === null) continue;
        const left = counts.get(key)?.filter((c) => c !== claim);
        if (left === undefined) continue;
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
