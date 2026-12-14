// The maintainer's reading screen (src/admin.ts), against the site's real migrations in SQLite.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { COOKIE, SESSION_SECONDS, sessionValue, sha256Hex } from "../src/admin.ts";
import worker, { type Env } from "../src/worker.ts";

const ORIGIN = "https://axiomrivet.trium-tech.com";
const KEY = "kkkkkkkkkkkkkkkkkkkkZq3-_9xY2wP8vL1mN4bT6"; // 41 characters, as a generated key
let hash: string;

/** A D1Database over node:sqlite: the statements the site uses, nothing more. */
function fakeD1(db: DatabaseSync): D1Database {
  const statement = (sql: string, params: unknown[] = []) => ({
    bind: (...values: unknown[]) => statement(sql, values),
    async all<T>() {
      return { results: db.prepare(sql).all(...(params as never[])) as T[], success: true };
    },
    async first<T>() {
      return (db.prepare(sql).get(...(params as never[])) ?? null) as T | null;
    },
    async run() {
      const result = db.prepare(sql).run(...(params as never[]));
      return { success: true, meta: { changes: Number(result.changes) } };
    },
  });
  return { prepare: (sql: string) => statement(sql) } as unknown as D1Database;
}

let sqlite: DatabaseSync;
let calls: string[];
let allow: boolean;
let env: Env;

beforeEach(async () => {
  hash = await sha256Hex(KEY);
  sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(new URL("../migrations/", import.meta.url)).sort()) {
    sqlite.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
  }
  calls = [];
  allow = true;
  env = {
    REPORTS: fakeD1(sqlite),
    MEDIA: {} as R2Bucket,
    REPORT_LIMIT: {
      async limit({ key }) {
        calls.push(key);
        return { success: allow };
      },
    },
    ADMIN_KEY_HASH: hash,
  };
});

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

function fetchSite(path: string, init: RequestInit = {}, withEnv: Env = env): Promise<Response> {
  const request = new Request(`${ORIGIN}${path}`, init) as Request<
    unknown,
    IncomingRequestCfProperties
  >;
  return worker.fetch(request, withEnv, ctx) as Promise<Response>;
}

function post(path: string, form: Record<string, string>, headers: Record<string, string> = {}) {
  return fetchSite(path, {
    method: "POST",
    body: new URLSearchParams(form).toString(),
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      origin: ORIGIN,
      ...headers,
    },
  });
}

async function signIn(): Promise<string> {
  const response = await post("/admin/login", { key: KEY });
  expect(response.status).toBe(303);
  const cookie = response.headers.get("set-cookie") ?? "";
  return cookie.split(";")[0] ?? "";
}

function addReport(id: string, comment: string, status = "new", at = "2026-12-14T09:00:00.000Z") {
  sqlite
    .prepare(
      "INSERT INTO report (id, received_at, app_version, screen, action, comment, locale, status) VALUES (?, ?, '1.12.0', '/_authed/projects/$projectId/remarks', 'export', ?, 'fr', ?)",
    )
    .run(id, at, comment, status);
}

const ID = "11111111-2222-4333-8444-555555555555";

describe("maintainer's screen", () => {
  it("does not exist when no key digest is configured, or a malformed one", async () => {
    addReport(ID, "Secret comment");
    for (const ADMIN_KEY_HASH of [undefined, "", "abc", KEY]) {
      const off = { ...env, ADMIN_KEY_HASH };
      for (const path of ["/admin/", "/admin/classification/", "/admin"]) {
        const response = await fetchSite(path, {}, off);
        expect(response.status).toBe(404);
        expect(await response.text()).not.toContain("Secret comment");
      }
      const login = await fetchSite(
        "/admin/login",
        {
          method: "POST",
          body: `key=${KEY}`,
          headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN },
        },
        off,
      );
      expect(login.status).toBe(404);
    }
  });

  it("shows only the sign-in form without a session, never a report", async () => {
    addReport(ID, "Secret comment");
    for (const path of ["/admin/", "/admin/?status=all", "/admin/classification/"]) {
      const response = await fetchSite(path);
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(body).toContain('type="password"');
      expect(body).not.toContain("Secret comment");
    }
  });

  it("is never cached, indexed or framed, and lets forms post to the site only", async () => {
    const response = await fetchSite("/admin/");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const csp = response.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("script-src");
    // A browser sends the Origin its forms need only when the policy is not no-referrer.
    expect(response.headers.get("referrer-policy")).toBe("same-origin");
    // The rest of the site keeps its own policy, where no form posts anywhere.
    const home = await fetchSite("/docs/");
    expect(home.headers.get("content-security-policy")).toContain("form-action 'none'");
  });

  it("refuses a wrong, short or missing key, and counts every attempt in the rate limit", async () => {
    for (const key of ["", "short", `${KEY}x`, KEY.toUpperCase()]) {
      const response = await post("/admin/login", { key });
      expect(response.status).toBe(401);
      expect(response.headers.get("set-cookie")).toBeNull();
    }
    expect(calls).toHaveLength(4);
    expect(calls.every((key) => key.startsWith("admin-login:"))).toBe(true);
    allow = false;
    const limited = await post("/admin/login", { key: KEY });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("set-cookie")).toBeNull();
  });

  it("refuses a sign-in or a change posted from another origin", async () => {
    for (const origin of ["https://evil.example", "null", ""]) {
      const response = await post("/admin/login", { key: KEY }, { origin });
      expect(response.status).toBe(403);
    }
    const cookie = await signIn();
    addReport(ID, "A comment");
    const response = await post(
      "/admin/reports/status",
      { id: ID, status: "dismissed" },
      { origin: "https://evil.example", cookie },
    );
    expect(response.status).toBe(403);
    expect(sqlite.prepare("SELECT status FROM report").get()).toEqual({ status: "new" });
  });

  it("opens a strict, short session with the right key", async () => {
    const response = await post("/admin/login", { key: KEY });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/admin/");
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie.startsWith(`${COOKIE}=`)).toBe(true);
    for (const flag of [
      "Path=/",
      "Secure",
      "HttpOnly",
      "SameSite=Strict",
      `Max-Age=${SESSION_SECONDS}`,
    ])
      expect(cookie).toContain(flag);
    // The cookie holds an expiry and a signature, never the key or its digest.
    expect(cookie).not.toContain(KEY);
    expect(cookie).not.toContain(hash);
  });

  it("refuses a forged, expired or other-key session", async () => {
    addReport(ID, "Secret comment");
    const now = Date.now();
    const expired = await sessionValue(hash, now - (SESSION_SECONDS + 60) * 1000);
    const otherKey = await sessionValue(
      await sha256Hex("another key of enough length 0123456789"),
      now,
    );
    const valid = await sessionValue(hash, now);
    const [expiry, signature] = valid.split(".");
    const forgedExpiry = `${Number(expiry) + 3600}.${signature}`;
    const farFuture = `${Number(expiry) + 365 * 86400}.${signature}`;
    for (const value of [expired, otherKey, forgedExpiry, farFuture, "1.abc", "", hash]) {
      const response = await fetchSite("/admin/", { headers: { cookie: `${COOKIE}=${value}` } });
      expect(await response.text()).not.toContain("Secret comment");
    }
    const ok = await fetchSite("/admin/", { headers: { cookie: `${COOKIE}=${valid}` } });
    expect(await ok.text()).toContain("Secret comment");
  });

  it("lists the new reports, escaped, with counts per status", async () => {
    addReport(ID, '<script>alert("x")</script>\nSecond line');
    addReport("22222222-2222-4333-8444-555555555555", "Already read", "read");
    const cookie = await signIn();
    const response = await fetchSite("/admin/", {
      headers: { cookie, "accept-language": "fr-FR,fr;q=0.9" },
    });
    const body = await response.text();
    expect(body).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(body).not.toContain("<script>");
    expect(body).not.toContain("Already read");
    expect(body).toContain('lang="fr"');
    expect(body).toMatch(/Nouveau <span class="admin-count">1<\/span>/);
    expect(body).toMatch(/Tous <span class="admin-count">2<\/span>/);
    const all = await (await fetchSite("/admin/?status=all", { headers: { cookie } })).text();
    expect(all).toContain("Already read");
    expect(all).toContain('lang="en"');
  });

  it("moves a report from one status to another, and refuses an unknown status", async () => {
    addReport(ID, "A comment");
    const cookie = await signIn();
    const moved = await post(
      "/admin/reports/status",
      { id: ID, status: "issue_opened", from: "new" },
      { cookie },
    );
    expect(moved.status).toBe(303);
    expect(moved.headers.get("location")).toBe("/admin/?status=new");
    expect(sqlite.prepare("SELECT status FROM report").get()).toEqual({ status: "issue_opened" });
    for (const form of [
      { id: ID, status: "deleted" },
      { id: "1 OR 1=1", status: "read" },
    ]) {
      expect((await post("/admin/reports/status", form, { cookie })).status).toBe(400);
    }
    // Without a session, nothing moves.
    expect((await post("/admin/reports/status", { id: ID, status: "read" })).status).toBe(403);
    expect(sqlite.prepare("SELECT status FROM report").get()).toEqual({ status: "issue_opened" });
  });

  it("shows the classification reports as tables", async () => {
    sqlite
      .prepare(
        "INSERT INTO learning_report (id, received_at, app_version, body) VALUES (?, ?, ?, ?)",
      )
      .run(
        ID,
        "2026-12-14T09:00:00.000Z",
        "1.12.0",
        JSON.stringify({
          schema: 1,
          app_version: "1.12.0",
          agreement: [
            {
              proposed_kind: "cctp",
              origin: "model",
              model: "<model>",
              prompt_version: "v1",
              outcome: "confirmed",
              confirmed_kind: "cctp",
              files: 12,
            },
          ],
          patterns: [{ position: 1, token: "CCTP", kind: "cctp" }],
          labels: [{ label: "NOTE <word>", pieces: 3 }],
        }),
      );
    sqlite
      .prepare(
        "INSERT INTO learning_report (id, received_at, app_version, body) VALUES (?, ?, ?, ?)",
      )
      .run(
        "33333333-2222-4333-8444-555555555555",
        "2026-12-13T09:00:00.000Z",
        "1.12.0",
        "{not json",
      );
    const cookie = await signIn();
    const body = await (await fetchSite("/admin/classification/", { headers: { cookie } })).text();
    expect(body).toContain("&lt;model&gt;");
    expect(body).toContain("NOTE &lt;word&gt;");
    expect(body).toContain("<td>12</td>");
    expect(body).toContain("{not json");
  });

  it("answers 404 to every other spelling of the paths, with or without a session", async () => {
    addReport(ID, "Secret comment");
    const cookie = await signIn();
    const paths = [
      "/admin//",
      "/ADMIN/",
      "/%61dmin/",
      "/admin%2f",
      "/admin/;x",
      "/admin/index.html",
      "/admin/classification//",
      "/admin/reports/",
    ];
    for (const path of paths) {
      for (const headers of [{}, { cookie }] as Record<string, string>[]) {
        const response = await fetchSite(path, { headers });
        expect([404, 301]).toContain(response.status);
        expect(await response.text()).not.toContain("Secret comment");
      }
    }
    for (const method of ["PUT", "DELETE", "PATCH", "OPTIONS"]) {
      expect((await fetchSite("/admin/", { method, headers: { cookie } })).status).toBe(405);
    }
  });

  it("stops reading a sign-in body past its cap, whatever its declared length", async () => {
    let pulled = 0;
    const chunk = new Uint8Array(1024).fill(97);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += chunk.byteLength;
        if (pulled > 1024 * 1024) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const response = await fetchSite("/admin/login", {
      method: "POST",
      body: stream,
      headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN },
      duplex: "half",
    } as RequestInit);
    expect(response.status).toBe(401);
    expect(pulled).toBeLessThan(8 * 1024);
  });

  it("takes only the cookie of that exact name", async () => {
    const cookie = await signIn();
    const value = cookie.slice(COOKIE.length + 1);
    addReport(ID, "Secret comment");
    const decoy = `\u00a0${COOKIE}=junk; ${COOKIE}=${value}`;
    expect(await (await fetchSite("/admin/", { headers: { cookie: decoy } })).text()).toContain(
      "Secret comment",
    );
    const lookalike = `\u00a0${COOKIE}=${value}`;
    expect(
      await (await fetchSite("/admin/", { headers: { cookie: lookalike } })).text(),
    ).not.toContain("Secret comment");
  });

  it("shows a mis-shaped classification row as unreadable, and the others still", async () => {
    const insert = sqlite.prepare(
      "INSERT INTO learning_report (id, received_at, app_version, body) VALUES (?, ?, '1.12.0', ?)",
    );
    insert.run(ID, "2026-12-14T09:00:00.000Z", "null");
    insert.run(
      "44444444-2222-4333-8444-555555555555",
      "2026-12-14T08:00:00.000Z",
      '{"agreement":[null]}',
    );
    insert.run(
      "55555555-2222-4333-8444-555555555555",
      "2026-12-14T07:00:00.000Z",
      JSON.stringify({
        schema: 1,
        agreement: [],
        patterns: [{ position: 2, token: "PLAN", kind: "drawing" }],
        labels: [],
      }),
    );
    const cookie = await signIn();
    const response = await fetchSite("/admin/classification/", { headers: { cookie } });
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body.match(/Unreadable content/g)).toHaveLength(2);
    expect(body).toContain("<td>PLAN</td>");
  });

  it("signs out by clearing the cookie", async () => {
    const response = await post("/admin/logout", {});
    expect(response.status).toBe(303);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});
