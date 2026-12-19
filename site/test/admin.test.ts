// The maintainer's reading screen (src/admin.ts) behind Cloudflare Access (src/access.ts), against
// the site's real migrations in SQLite. Access tokens are signed here with a generated RSA key.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { accessConfig, resetAccessKeys } from "../src/access.ts";
import { adminRoute } from "../src/admin.ts";
import worker, { type Env } from "../src/worker.ts";

const ORIGIN = "https://axiomrivet.trium-tech.com";
const TEAM = "example-team.cloudflareaccess.com";
const AUD = "a".repeat(64);
const KID = "test-key-1";

type KeyPair = { privateKey: CryptoKey; publicKey: CryptoKey };
let signer: KeyPair;
let stranger: KeyPair;
let jwks: { keys: JsonWebKey[] };
let fetches: number;

const generate = () =>
  crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  ) as Promise<KeyPair>;

beforeAll(async () => {
  signer = await generate();
  stranger = await generate();
  const jwk = await crypto.subtle.exportKey("jwk", signer.publicKey);
  jwks = { keys: [{ ...jwk, kid: KID } as unknown as JsonWebKey] };
});

const b64 = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const part = (value: unknown) => b64(new TextEncoder().encode(JSON.stringify(value)));

async function token(
  claims: Record<string, unknown> = {},
  options: { key?: CryptoKey; header?: Record<string, unknown> } = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = part({ alg: "RS256", kid: KID, typ: "JWT", ...options.header });
  const payload = part({
    iss: `https://${TEAM}`,
    aud: [AUD],
    email: "maintainer@example.org",
    iat: now - 10,
    nbf: now - 10,
    exp: now + 600,
    ...claims,
  });
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    options.key ?? signer.privateKey,
    new TextEncoder().encode(`${header}.${payload}`),
  );
  return `${header}.${payload}.${b64(new Uint8Array(signature))}`;
}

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
let env: Env;

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(new URL("../migrations/", import.meta.url)).sort()) {
    sqlite.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
  }
  env = {
    REPORTS: fakeD1(sqlite),
    MEDIA: {} as R2Bucket,
    REPORT_LIMIT: {
      async limit() {
        return { success: true };
      },
    },
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: AUD,
  };
  resetAccessKeys();
  fetches = 0;
  // The Worker fetches the team's signing keys: answered here, never from the network.
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url !== `https://${TEAM}/cdn-cgi/access/certs`) throw new Error(`unexpected fetch ${url}`);
    fetches++;
    return new Response(JSON.stringify(jwks), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
});

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

function fetchSite(path: string, init: RequestInit = {}, withEnv: Env = env): Promise<Response> {
  const request = new Request(`${ORIGIN}${path}`, init) as Request<
    unknown,
    IncomingRequestCfProperties
  >;
  return worker.fetch(request, withEnv, ctx) as Promise<Response>;
}

async function get(path: string, jwt?: string, headers: Record<string, string> = {}) {
  return fetchSite(path, {
    headers: { ...(jwt === undefined ? {} : { "cf-access-jwt-assertion": jwt }), ...headers },
  });
}

async function post(
  path: string,
  form: Record<string, string>,
  headers: Record<string, string> = {},
) {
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

function addReport(id: string, comment: string, status = "new", at = "2026-12-14T09:00:00.000Z") {
  sqlite
    .prepare(
      "INSERT INTO report (id, received_at, app_version, screen, action, comment, locale, status) VALUES (?, ?, '1.12.0', '/_authed/projects/$projectId/remarks', 'export', ?, 'fr', ?)",
    )
    .run(id, at, comment, status);
}

const ID = "11111111-2222-4333-8444-555555555555";

describe("Access settings", () => {
  it("accepts only a team domain of Cloudflare Access and a 64-digit audience tag", () => {
    expect(accessConfig(TEAM, AUD)).toEqual({ teamDomain: TEAM, audience: AUD });
    for (const [team, aud] of [
      [undefined, AUD],
      [TEAM, undefined],
      [TEAM, ""],
      ["evil.example", AUD],
      [`${TEAM}.evil.example`, AUD],
      [TEAM, "abc"],
    ] as const) {
      expect(accessConfig(team, aud)).toBeNull();
    }
  });
});

describe("maintainer's screen", () => {
  it("does not exist while the Access settings are missing or malformed", async () => {
    addReport(ID, "Secret comment");
    const jwt = await token();
    for (const settings of [
      { ACCESS_AUD: undefined },
      { ACCESS_AUD: "" },
      { ACCESS_TEAM_DOMAIN: undefined },
      { ACCESS_TEAM_DOMAIN: "evil.example" },
    ]) {
      const off = { ...env, ...settings };
      for (const path of ["/admin/", "/admin/classification/", "/admin"]) {
        const response = await fetchSite(
          path,
          { headers: { "cf-access-jwt-assertion": jwt } },
          off,
        );
        expect(response.status).toBe(404);
        expect(await response.text()).not.toContain("Secret comment");
      }
    }
  });

  it("refuses a request without a valid Access token, showing nothing", async () => {
    addReport(ID, "Secret comment");
    const now = Math.floor(Date.now() / 1000);
    const [h, p, sig] = (await token()).split(".");
    const tampered = `${h}.${part({ iss: `https://${TEAM}`, aud: [AUD], email: "intruder@example.org", exp: now + 600 })}.${sig}`;
    const cases: (string | undefined)[] = [
      undefined,
      "",
      "not-a-jwt",
      tampered,
      `${h}.${p}.`,
      await token({}, { key: stranger.privateKey }),
      await token({}, { header: { alg: "none" } }),
      await token({}, { header: { alg: "HS256" } }),
      await token({}, { header: { kid: "unknown-key" } }),
      await token({ iss: "https://evil.cloudflareaccess.com" }),
      await token({ aud: ["b".repeat(64)] }),
      await token({ aud: "b".repeat(64) }),
      await token({ exp: now - 120 }),
      await token({ nbf: now + 3600 }),
      await token({ email: undefined }),
    ];
    for (const jwt of cases) {
      for (const path of ["/admin/", "/admin/?status=all", "/admin/classification/"]) {
        const response = await get(path, jwt);
        expect(response.status, String(jwt).slice(0, 40)).toBe(403);
        expect(await response.text()).not.toContain("Secret comment");
      }
    }
  });

  it("shows the reports to a request carrying a valid token, with the signed-in address", async () => {
    addReport(ID, '<script>alert("x")</script>\nSecond line');
    addReport("22222222-2222-4333-8444-555555555555", "Already read", "read");
    const jwt = await token();
    const response = await get("/admin/", jwt, { "accept-language": "fr-FR,fr;q=0.9" });
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(body).not.toContain("<script>");
    expect(body).not.toContain("Already read");
    expect(body).toContain("maintainer@example.org");
    expect(body).toContain('href="/cdn-cgi/access/logout"');
    expect(body).toContain('lang="fr"');
    expect(body).toMatch(/Nouveau <span class="admin-count">1<\/span>/);
    expect(body).toMatch(/Tous <span class="admin-count">2<\/span>/);
    const all = await (await get("/admin/?status=all", jwt)).text();
    expect(all).toContain("Already read");
    expect(all).toContain('lang="en"');
  });

  it("fetches the signing keys once, and again only for an unknown key id", async () => {
    const jwt = await token();
    await get("/admin/", jwt);
    await get("/admin/", jwt);
    expect(fetches).toBe(1);
    await get("/admin/", await token({}, { header: { kid: "rotated" } }));
    expect(fetches).toBe(2);
  });

  it("is never cached, indexed or framed, and lets forms post to the site only", async () => {
    const response = await get("/admin/", await token());
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const csp = response.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("script-src");
    // A browser sends the Origin its forms need only when the policy is not no-referrer.
    expect(response.headers.get("referrer-policy")).toBe("same-origin");
    // The rest of the site keeps its own policy, where no form posts anywhere.
    const docs = await fetchSite("/docs/");
    expect(docs.headers.get("content-security-policy")).toContain("form-action 'none'");
  });

  it("moves a report between statuses, only with a token and from the site itself", async () => {
    addReport(ID, "A comment");
    const jwt = await token();
    const auth = { "cf-access-jwt-assertion": jwt };
    const status = () => sqlite.prepare("SELECT status FROM report").get();

    expect((await post("/admin/reports/status", { id: ID, status: "read" })).status).toBe(403);
    for (const origin of ["https://evil.example", "null", ""]) {
      const response = await post(
        "/admin/reports/status",
        { id: ID, status: "read" },
        { ...auth, origin },
      );
      expect(response.status).toBe(403);
    }
    expect(status()).toEqual({ status: "new" });

    const moved = await post(
      "/admin/reports/status",
      { id: ID, status: "issue_opened", from: "new" },
      auth,
    );
    expect(moved.status).toBe(303);
    expect(moved.headers.get("location")).toBe("/admin/?status=new");
    expect(status()).toEqual({ status: "issue_opened" });
    for (const form of [
      { id: ID, status: "deleted" },
      { id: "1 OR 1=1", status: "read" },
    ]) {
      expect((await post("/admin/reports/status", form, auth)).status).toBe(400);
    }
    expect(status()).toEqual({ status: "issue_opened" });
  });

  it("answers 404 to every other spelling of the paths, and 405 to other methods", async () => {
    addReport(ID, "Secret comment");
    const jwt = await token();
    for (const path of [
      "/admin//",
      "/ADMIN/",
      "/%61dmin/",
      "/admin%2f",
      "/admin/;x",
      "/admin/index.html",
      "/admin/classification//",
      "/admin/login",
    ]) {
      for (const value of [undefined, jwt]) {
        const response = await get(path, value);
        expect([403, 404, 301]).toContain(response.status);
        expect(await response.text()).not.toContain("Secret comment");
      }
    }
    for (const method of ["PUT", "DELETE", "PATCH", "OPTIONS"]) {
      const response = await fetchSite("/admin/", {
        method,
        headers: { "cf-access-jwt-assertion": jwt },
      });
      expect(response.status).toBe(405);
    }
  });

  it("stops reading a form body past its cap, whatever its declared length", async () => {
    let pulled = 0;
    const chunk = new Uint8Array(1024).fill(97);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += chunk.byteLength;
        if (pulled > 1024 * 1024) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const response = await fetchSite("/admin/reports/status", {
      method: "POST",
      body: stream,
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: ORIGIN,
        "cf-access-jwt-assertion": await token(),
      },
      duplex: "half",
    } as RequestInit);
    expect(response.status).toBe(400);
    expect(pulled).toBeLessThan(8 * 1024);
  });

  it("shows the classification reports as tables, and a mis-shaped row as unreadable", async () => {
    const insert = sqlite.prepare(
      "INSERT INTO learning_report (id, received_at, app_version, body) VALUES (?, ?, '1.12.0', ?)",
    );
    insert.run(
      ID,
      "2026-12-14T09:00:00.000Z",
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
    insert.run("33333333-2222-4333-8444-555555555555", "2026-12-13T09:00:00.000Z", "{not json");
    insert.run("44444444-2222-4333-8444-555555555555", "2026-12-12T09:00:00.000Z", "null");
    insert.run(
      "55555555-2222-4333-8444-555555555555",
      "2026-12-11T09:00:00.000Z",
      '{"agreement":[null]}',
    );
    const response = await get("/admin/classification/", await token());
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("&lt;model&gt;");
    expect(body).toContain("NOTE &lt;word&gt;");
    expect(body).toContain("<td>12</td>");
    expect(body).toContain("{not json");
    expect(body.match(/Unreadable content/g)).toHaveLength(3);
  });

  it("answers through adminRoute with keys given directly, without the network", async () => {
    const jwt = await token();
    const request = new Request(`${ORIGIN}/admin/`, {
      headers: { "cf-access-jwt-assertion": jwt },
    });
    const response = await adminRoute(request, env, Date.now(), async () => jwks as never);
    expect(response.status).toBe(200);
  });

  it("lists the quote requests, escaped, and moves or deletes one", async () => {
    sqlite
      .prepare(
        "INSERT INTO quote_request (id, received_at, locale, name, company, email, phone, services, trades, team_size, hosting, message) VALUES (?, '2026-12-19T09:00:00.000Z', 'fr', ?, 'Example Climate', 'jane@example.org', '', 'install,pilot', 'hvac', '11-50', 'own_server', ?)",
      )
      .run(ID, "<script>Jane</script>", "Two jobs a year.");
    const jwt = await token();
    const auth = { "cf-access-jwt-assertion": jwt, "accept-language": "en" };
    const page = await get("/admin/quotes/", jwt, { "accept-language": "en" });
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("&lt;script&gt;Jane&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("Installation on your server, A pilot project on a closed job");
    expect(html).toContain("Two jobs a year.");
    const status = () => sqlite.prepare("SELECT status FROM quote_request").get();
    expect((await post("/admin/quotes/status", { id: ID, status: "contacted" })).status).toBe(403);
    expect(
      (
        await post(
          "/admin/quotes/status",
          { id: ID, status: "contacted" },
          { ...auth, origin: "https://evil.example" },
        )
      ).status,
    ).toBe(403);
    expect((await post("/admin/quotes/status", { id: ID, status: "won" }, auth)).status).toBe(400);
    const moved = await post(
      "/admin/quotes/status",
      { id: ID, status: "contacted", from: "new" },
      auth,
    );
    expect(moved.status).toBe(303);
    expect(moved.headers.get("location")).toBe("/admin/quotes/?status=new");
    expect(status()).toEqual({ status: "contacted" });
    const ask = await post("/admin/quotes/delete", { id: ID, from: "new" }, auth);
    expect(ask.status).toBe(200);
    expect(await ask.text()).toContain('name="confirm" value="yes"');
    expect(status()).toEqual({ status: "contacted" });
    expect((await post("/admin/quotes/delete", { id: ID, confirm: "yes" }, auth)).status).toBe(303);
    expect(status()).toBeUndefined();
  });

  it("deletes every request of a list, after asking", async () => {
    const insert = sqlite.prepare(
      "INSERT INTO quote_request (id, received_at, locale, name, company, email, services, team_size, hosting, status) VALUES (?, '2026-12-19T09:00:00.000Z', 'fr', 'n', 'c', 'e@x.y', 'install', '1-10', 'undecided', ?)",
    );
    for (let i = 0; i < 3; i++) insert.run(crypto.randomUUID(), "new");
    insert.run(ID, "contacted");
    const jwt = await token();
    const auth = { "cf-access-jwt-assertion": jwt, "accept-language": "en" };
    const ask = await (await post("/admin/quotes/delete-list", { from: "new" }, auth)).text();
    expect(ask).toContain("Delete these 3 requests for good?");
    const count = () => sqlite.prepare("SELECT count(*) AS n FROM quote_request").get();
    expect(count()).toEqual({ n: 4 });
    const field = (name: string) =>
      ask.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1] ?? "";
    const confirm = { from: "new", n: field("n"), upto: field("upto"), confirm: "yes" };
    expect(confirm.n).toBe("3");
    // A request that arrives while the confirmation is open stops the deletion, which asks again.
    const late = crypto.randomUUID();
    sqlite
      .prepare(
        "INSERT INTO quote_request (id, received_at, locale, name, company, email, services, team_size, hosting) VALUES (?, '2026-12-19T09:05:00.000Z', 'fr', 'n', 'c', 'e@x.y', 'install', '1-10', 'undecided')",
      )
      .run(late);
    const again = await (await post("/admin/quotes/delete-list", confirm, auth)).text();
    expect(again).toContain("Delete these 4 requests for good?");
    expect(count()).toEqual({ n: 5 });
    sqlite.prepare("DELETE FROM quote_request WHERE id = ?").run(late);
    const done = await post("/admin/quotes/delete-list", confirm, auth);
    expect(done.status).toBe(303);
    expect(count()).toEqual({ n: 1 });
    const bad = await post(
      "/admin/quotes/delete-list",
      { from: "new", n: "2", upto: "x", confirm: "yes" },
      auth,
    );
    expect(bad.status).toBe(400);
  });

  it("deletes a list of a hundred requests within the form's size", async () => {
    const insert = sqlite.prepare(
      "INSERT INTO quote_request (id, received_at, locale, name, company, email, services, team_size, hosting) VALUES (?, '2026-12-19T09:00:00.000Z', 'fr', 'n', 'c', 'e@x.y', 'install', '1-10', 'undecided')",
    );
    for (let i = 0; i < 100; i++) insert.run(crypto.randomUUID());
    const auth = { "cf-access-jwt-assertion": await token(), "accept-language": "en" };
    const ask = await (await post("/admin/quotes/delete-list", { from: "all" }, auth)).text();
    const field = (name: string) =>
      ask.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1] ?? "";
    const done = await post(
      "/admin/quotes/delete-list",
      { from: "all", n: field("n"), upto: field("upto"), confirm: "yes" },
      auth,
    );
    expect(done.status).toBe(303);
    expect(sqlite.prepare("SELECT count(*) AS n FROM quote_request").get()).toEqual({ n: 0 });
  });
});
