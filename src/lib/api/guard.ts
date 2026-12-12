/**
 * R119: what an API session's client may send to the database. Default deny: only PostgREST
 * paths, only the tables and read functions an endpoint names, never an embedded resource (a
 * `select` naming another table would bypass the list), never Storage or Auth. The database still
 * decides every row by row-level security; this list keeps the API to its endpoints, so a session
 * can never reach a decision, a validation or a sending even where its person could on the screens.
 */
export type Allowlist = {
  /** Tables and views read with GET or HEAD. */
  tables: ReadonlySet<string>;
  /** Functions called with POST; each must be stable or immutable (tests/db/api-tokens.test.ts). */
  rpcs: ReadonlySet<string>;
};

export class ApiRefused extends Error {
  override name = "ApiRefused";
}

/** A call that outlived its session's minute when the token was no longer live. */
export class ApiSessionEnded extends Error {
  override name = "ApiSessionEnded";
}

/**
 * The kind of a failure raised inside the session's fetch. postgrest-js turns a thrown fetch into
 * an `{ error }` whose message starts with the thrown error's name, so the name is what survives.
 */
export function failureKind(failure: unknown): "refused" | "ended" | null {
  if (failure instanceof ApiRefused) return "refused";
  if (failure instanceof ApiSessionEnded) return "ended";
  const message = (failure as { message?: unknown } | null)?.message;
  if (typeof message !== "string") return null;
  if (message.startsWith("ApiRefused:")) return "refused";
  if (message.startsWith("ApiSessionEnded:")) return "ended";
  return null;
}

/** A fetch for the session's Supabase client that refuses anything off the list before it leaves. */
export function guardedFetch(restBase: string, allow: Allowlist, base: typeof fetch = fetch) {
  const root = `${restBase.replace(/\/+$/, "")}/rest/v1/`;
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const method = (
      init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")
    ).toUpperCase();
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!href.startsWith(root)) throw new ApiRefused(`refused ${method} outside the REST API`);
    const url = new URL(href);
    // The parsed path, `..` resolved: a path that climbs out of the REST API is refused.
    const rootPath = new URL(root).pathname;
    if (url.origin !== new URL(root).origin || !url.pathname.startsWith(rootPath))
      throw new ApiRefused(`refused ${method} outside the REST API`);
    const rest = url.pathname.slice(rootPath.length);
    const select = url.searchParams.getAll("select").join(",");
    if (select.includes("(")) throw new ApiRefused("refused an embedded resource");
    const rpc = rest.match(/^rpc\/([a-z0-9_]+)$/)?.[1];
    const table = rest.match(/^([a-z0-9_]+)$/)?.[1];
    const allowed =
      (rpc !== undefined && method === "POST" && allow.rpcs.has(rpc)) ||
      (table !== undefined && (method === "GET" || method === "HEAD") && allow.tables.has(table));
    if (!allowed) throw new ApiRefused(`refused ${method} ${rest}`);
    return base(input, init);
  }) as typeof fetch;
}
