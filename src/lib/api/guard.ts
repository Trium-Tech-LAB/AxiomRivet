/**
 * R119: what an API session's client may send to the database. Default deny: only PostgREST
 * paths, only the tables and read functions an endpoint names, an embedded resource only when its
 * relation is on the same list (a `select` naming another table would otherwise bypass it), never
 * Storage or Auth. The database still
 * decides every row by row-level security; this list keeps the API to its endpoints, so a session
 * can never reach a decision, a validation or a sending even where its person could on the screens.
 */
export type Allowlist = {
  /** Tables and views read with GET or HEAD. */
  tables: ReadonlySet<string>;
  /**
   * Functions called with POST. A read endpoint's are stable or immutable (tests/db/api-read.test.ts);
   * an analysis endpoint (R121) may name the one function it writes through.
   */
  rpcs: ReadonlySet<string>;
  /**
   * Tables an analysis endpoint inserts a row into (R121), never updated or upserted. The database
   * refuses any other write of an API session (migration 20270211100800).
   */
  inserts?: ReadonlySet<string>;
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

/**
 * The relations a PostgREST `select` embeds: the name before each `(`, without its alias, spread
 * or hint (`alias:relation!hint(...)`, `...relation(...)`). Null for a select this reading does not
 * understand (a quoted name, unbalanced brackets, an odd name): the caller refuses it.
 */
export function embeddedRelations(select: string): string[] | null {
  if (/["'\\]/.test(select)) return null;
  const names: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < select.length; i++) {
    const c = select[i];
    if (c === ",") start = i + 1;
    else if (c === "(") {
      const token = select
        .slice(start, i)
        .trim()
        .replace(/^\.\.\./, "");
      const relation = (token.includes(":") ? token.slice(token.lastIndexOf(":") + 1) : token)
        .split("!")[0]
        ?.trim();
      if (!relation || !/^[a-z0-9_]+$/.test(relation)) return null;
      names.push(relation);
      depth++;
      start = i + 1;
    } else if (c === ")") {
      depth--;
      if (depth < 0) return null;
      start = i + 1;
    }
  }
  return depth === 0 ? names : null;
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
    const embedded = embeddedRelations(select);
    if (embedded === null) throw new ApiRefused("refused a select it does not read");
    for (const relation of embedded)
      if (!allow.tables.has(relation)) throw new ApiRefused(`refused an embedded ${relation}`);
    const rpc = rest.match(/^rpc\/([a-z0-9_]+)$/)?.[1];
    const table = rest.match(/^([a-z0-9_]+)$/)?.[1];
    const prefer = new Headers(
      init?.headers ?? (typeof input === "object" && "headers" in input ? input.headers : {}),
    ).get("prefer");
    const inserts =
      table !== undefined &&
      method === "POST" &&
      (allow.inserts?.has(table) ?? false) &&
      // A plain insert: never an upsert, which would update a row.
      !url.searchParams.has("on_conflict") &&
      !/resolution=/i.test(prefer ?? "");
    const allowed =
      (rpc !== undefined && method === "POST" && allow.rpcs.has(rpc)) ||
      (table !== undefined && (method === "GET" || method === "HEAD") && allow.tables.has(table)) ||
      inserts;
    if (!allowed) throw new ApiRefused(`refused ${method} ${rest}`);
    return base(input, init);
  }) as typeof fetch;
}
