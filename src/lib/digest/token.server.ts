import { createHmac } from "node:crypto";

/** How long a digest token lives: one is minted for each request (review S2). */
export const DIGEST_TOKEN_SECONDS = 60;

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/**
 * R42: a short-lived token that lets the digest command read as one person, through the same
 * policies as that person's own session, at the second-factor level the person reached when
 * enrolling. It carries no e-mail and no session. Minted only by the operator's digest command
 * (`axr digest`), which alone holds the signing secret; never by the web application, never
 * stored, logged or returned. The client that uses it can only read (see `readOnlyFetch`).
 */
export function mintDigestToken(secret: string, userId: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({
      sub: userId,
      role: "authenticated",
      aud: "authenticated",
      aal: "aal2",
      iat,
      exp: iat + DIGEST_TOKEN_SECONDS,
    }),
  );
  const signature = createHmac("sha256", secret).update(`${header}.${claims}`).digest("base64url");
  return `${header}.${claims}.${signature}`;
}

/** The read functions the digest calls as a person; any other call is refused before it leaves. */
export const DIGEST_READS = new Set([
  "access_level",
  "baseline_in_force",
  "checks_as_of",
  "change_order_retroactive",
  "document_remark_routes",
  "my_access",
  "my_roles",
  "my_work_packages",
  "owns_project",
  "pm_question_has_change_order",
  "project_members",
  "readable_interface_items",
  "interface_flags",
  "register_waiting",
  "remark_follow_up",
  "resolved_durations",
  // R104: the snags of the handover the person reads (a stable function, no write).
  "snag_rows",
]);

/**
 * A fetch that lets the digest's client read only: GET and HEAD, and POST to an allowed read
 * function. Anything else throws, so the command can never write as the person it reads for.
 * Another operator command that reads as a person passes its own read functions and name.
 */
export function readOnlyFetch(
  base: typeof fetch = fetch,
  reads: ReadonlySet<string> = DIGEST_READS,
  name = "digest",
): typeof fetch {
  return (input, init) => {
    // A Request carries its own method; an init's method wins over it, as in fetch (review M1).
    const method = (
      init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")
    ).toUpperCase();
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input : input.url,
    );
    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/)?.[1];
    const allowed =
      method === "GET" ||
      method === "HEAD" ||
      (method === "POST" && rpc !== undefined && reads.has(rpc));
    if (!allowed) throw new Error(`${name}: refused ${method} ${url.pathname}`);
    return base(input, init);
  };
}
