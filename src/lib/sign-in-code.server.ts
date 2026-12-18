/**
 * Limits on what proves a mailbox to Supabase Auth: the codes e-mailed to sign in
 * (docs/DEPLOY.md, "Sign-in with an e-mailed code") and the links of a reset or of a copied
 * invitation. Auth derives a link's token from the address and the same short code
 * (sha224(address + code)), and applies no limit per IP address in this deployment, where every
 * request reaches it from the application (docs/DEPLOY.md, "What runs"): unbounded, a guesser
 * would find either. So every attempt is claimed here,
 * before Auth is asked, against one budget for the whole server: FAILURES_PER_HOUR wrong codes and
 * links together. A code is also accepted only within CODE_MINUTES of its request and refused
 * after FAILURES_PER_CODE attempts on the address. An accepted attempt gives its claim back.
 */

// shortcut: kept in this process only, like the e-mail limits of mail.server.ts; a deployment
// runs one application process (docs/DEPLOY.md), and a restart only voids the codes in flight.
export const CODE_MINUTES = 10;
export const FAILURES_PER_CODE = 5;
export const FAILURES_PER_HOUR = 20;
/** The shortest code Auth may issue for a sign-in code to be sent (GOTRUE_MAILER_OTP_LENGTH). */
export const CODE_DIGITS = 8;
const HOUR = 3_600_000;
const CODE_MS = CODE_MINUTES * 60_000;

type Requested = { at: number; claims: number };
const requested = new Map<string, Requested>();
let claims: { at: number }[] = [];
let prunedAt = 0;
/** At most this many codes in flight: past it, no code is asked for until some expire. */
const MAX_REQUESTED = 10_000;

/** The address as a code is kept and verified under. */
export const codeAddress = (email: string) => email.trim().toLowerCase();

function prune(now: number) {
  claims = claims.filter((c) => now - c.at < HOUR);
  // The codes in flight are swept at most once a minute, so a request never scans them all.
  if (now - prunedAt < 60_000 && requested.size < MAX_REQUESTED) return;
  prunedAt = now;
  for (const [address, code] of requested) if (now - code.at >= CODE_MS) requested.delete(address);
}

/** Whether a code asked for this address at `at` is still within its minutes. */
const live = (code: Requested | undefined, now: number): code is Requested =>
  code !== undefined && now - code.at < CODE_MS;

/**
 * Records that a code was asked for this address now, whether or not an account has it, so that
 * checking a code takes the same path and time for every address (review S5). It replaces any
 * earlier one. False when too many codes are in flight: the request is then not served.
 */
export function codeRequested(address: string, now = Date.now()): boolean {
  prune(now);
  if (!requested.has(address) && requested.size >= MAX_REQUESTED) return false;
  requested.set(address, { at: now, claims: 0 });
  return true;
}

/** A claim on the server's budget, given back by `release` when the attempt succeeds. */
export type Claim = { release: () => void };

/**
 * Claims one attempt of a code or a link on the server's budget, synchronously, before Auth is
 * asked: concurrent attempts each take their own (review M2). Null when the budget is spent.
 */
export function claimAttempt(now = Date.now()): Claim | null {
  prune(now);
  if (claims.length >= FAILURES_PER_HOUR) return null;
  const claim = { at: now };
  claims.push(claim);
  return {
    release: () => {
      claims = claims.filter((c) => c !== claim);
    },
  };
}

/**
 * Claims one attempt of the code asked for this address: one was asked less than CODE_MINUTES
 * ago and has had fewer than FAILURES_PER_CODE attempts, and the server's budget allows it.
 * The code's attempt counts even when Auth accepts it: the code is then used anyway. "budget"
 * says the server's budget is spent, which tells nothing of any address.
 */
export function claimCodeAttempt(address: string, now = Date.now()): Claim | "budget" | null {
  prune(now);
  const code = requested.get(address);
  if (!live(code, now) || code.claims >= FAILURES_PER_CODE) return null;
  const claim = claimAttempt(now);
  if (!claim) return "budget";
  code.claims += 1;
  return claim;
}

/** A code accepted by Auth: it is used, and nothing more is checked under it. */
export function codeUsed(address: string) {
  requested.delete(address);
}

/** For tests: forgets every code and claim. */
export function resetCodeLimits() {
  requested.clear();
  claims = [];
}
