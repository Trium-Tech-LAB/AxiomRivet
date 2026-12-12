import { describe, expect, it } from "vitest";
import { ApiRefused, embeddedRelations, guardedFetch } from "@/lib/api/guard";
import { signerHandler, signSession } from "@/lib/api/signer";

// R119: the API session's client reaches only what an endpoint lists; the signer answers only the
// application, and signs a session never longer than a minute or than its token.

const BASE = "http://db.test";
const allow = { tables: new Set(["project", "document"]), rpcs: new Set(["access_level"]) };
const sent: string[] = [];
const fetchOk = (async (input: RequestInfo | URL, init?: RequestInit) => {
  sent.push(`${init?.method ?? "GET"} ${String(input)}`);
  return new Response("[]");
}) as typeof fetch;
const guarded = guardedFetch(BASE, allow, fetchOk);

describe("the guard", () => {
  it("lets through a listed table read and a listed function", async () => {
    await guarded(`${BASE}/rest/v1/project?select=id,name`, { method: "GET" });
    await guarded(`${BASE}/rest/v1/rpc/access_level`, { method: "POST", body: "{}" });
    await guarded(`${BASE}/rest/v1/project?select=id,doc:document!inner(id,file_name)`);
    expect(sent).toHaveLength(3);
  });

  it("reads the relations a select embeds, and refuses one it does not understand", () => {
    expect(embeddedRelations("id,name")).toEqual([]);
    expect(embeddedRelations("id, d:document!fk(id, f:fragment(id)), ...party(kind)")).toEqual([
      "document",
      "fragment",
      "party",
    ]);
    for (const odd of ['id,"tender"(id)', "id,document(id", "id),x(", "id,(id)", "id,a-b(id)"])
      expect({ odd, read: embeddedRelations(odd) }).toEqual({ odd, read: null });
  });

  it.each([
    ["an unlisted table", `${BASE}/rest/v1/comment?select=id`, "GET"],
    ["a write to a listed table", `${BASE}/rest/v1/project`, "POST"],
    ["an update", `${BASE}/rest/v1/project?id=eq.x`, "PATCH"],
    ["an embedded resource", `${BASE}/rest/v1/project?select=id,owner:owner_id(id)`, "GET"],
    [
      "an embed of an unlisted table",
      `${BASE}/rest/v1/project?select=id,tender_document(id)`,
      "GET",
    ],
    [
      "a spread of an unlisted table",
      `${BASE}/rest/v1/project?select=id,...tender_piece(id)`,
      "GET",
    ],
    [
      "an inner embed of an unlisted table",
      `${BASE}/rest/v1/project?select=tender_piece!inner(id)`,
      "GET",
    ],
    ["an aggregate", `${BASE}/rest/v1/project?select=count()`, "GET"],
    ["a second select", `${BASE}/rest/v1/project?select=id&select=tender_piece(id)`, "GET"],
    ["an encoded embed", `${BASE}/rest/v1/project?select=id,tender_piece%28id%29`, "GET"],
    [
      "an embed on a listed function",
      `${BASE}/rest/v1/rpc/access_level?select=tender_piece(id)`,
      "POST",
    ],
    [
      "an embed nested in a listed one",
      `${BASE}/rest/v1/project?select=document(comment(id))`,
      "GET",
    ],
    ["an unlisted function", `${BASE}/rest/v1/rpc/decide_validation`, "POST"],
    ["a listed function by GET", `${BASE}/rest/v1/rpc/access_level`, "GET"],
    ["Storage", `${BASE}/storage/v1/object/list/documents`, "POST"],
    ["Auth", `${BASE}/auth/v1/user`, "GET"],
    ["another host", "http://elsewhere.test/rest/v1/project", "GET"],
    ["a path that climbs", `${BASE}/rest/v1/../auth/v1/user`, "GET"],
  ])("refuses %s", (_what, url, method) => {
    expect(() => guarded(url, { method })).toThrow(ApiRefused);
  });
});

describe("the guard's inserts (R121)", () => {
  const writes = guardedFetch(
    BASE,
    {
      tables: new Set(["assistant_exchange"]),
      rpcs: new Set(),
      inserts: new Set(["assistant_exchange"]),
    },
    fetchOk,
  );
  it("lets through a plain insert into a listed table", async () => {
    await writes(`${BASE}/rest/v1/assistant_exchange?select=id`, { method: "POST", body: "{}" });
  });
  it.each([
    ["an upsert by parameter", `${BASE}/rest/v1/assistant_exchange?on_conflict=id`, {}],
    [
      "an upsert by header",
      `${BASE}/rest/v1/assistant_exchange`,
      { prefer: "resolution=merge-duplicates" },
    ],
    ["an insert into another table", `${BASE}/rest/v1/assessment`, {}],
  ])("refuses %s", (_what, url, headers) => {
    expect(() => writes(url, { method: "POST", headers })).toThrow(ApiRefused);
  });
  it("refuses an update or a delete of a listed table", () => {
    for (const method of ["PATCH", "PUT", "DELETE"])
      expect(() => writes(`${BASE}/rest/v1/assistant_exchange?id=eq.x`, { method })).toThrow(
        ApiRefused,
      );
  });
});

describe("the signer", () => {
  const token = {
    tokenId: "00000000-0000-4000-8000-000000000001",
    userId: "00000000-0000-4000-8000-000000000002",
    scopes: ["read" as const],
    projectIds: null,
    expiresAt: new Date(Date.now() + 30_000).toISOString(),
  };

  it("signs a minute at most, never beyond the token", () => {
    const now = Date.now();
    const session = signSession("s".repeat(32), token, now);
    const claims = JSON.parse(Buffer.from(session.jwt.split(".")[1] ?? "", "base64url").toString());
    expect(claims).toMatchObject({ sub: token.userId, role: "authenticated", aal: "aal2" });
    expect(claims.axr_api_token).toBe(token.tokenId);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(30);
    expect(() =>
      signSession("s".repeat(32), { ...token, expiresAt: new Date(now - 1).toISOString() }, now),
    ).toThrow();
  });

  it("answers only the application's key, and 401 for a token that opens nothing", async () => {
    const handle = signerHandler({
      secret: "s".repeat(32),
      key: "k".repeat(32),
      resolve: async (t) => (t === "good" ? token : null),
    });
    const ask = (key: string | null, body: unknown) =>
      handle(
        new Request("http://signer/session", {
          method: "POST",
          headers: key ? { "x-axr-signer-key": key } : {},
          body: JSON.stringify(body),
        }),
      );
    expect((await ask(null, { token: "good" })).status).toBe(403);
    expect((await ask("x".repeat(32), { token: "good" })).status).toBe(403);
    expect((await ask("k".repeat(32), { token: "bad" })).status).toBe(401);
    expect((await ask("k".repeat(32), { token: 3 })).status).toBe(400);
    const ok = await ask("k".repeat(32), { token: "good" });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
  });
});
