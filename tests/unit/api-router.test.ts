import { describe, expect, it } from "vitest";
import { z } from "zod";
import { failureKind } from "@/lib/api/guard";
import { ENDPOINTS, handleApi, pathProject } from "@/lib/api/router.server";
import type { ApiSession } from "@/lib/api/signer";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";

const session = (projectIds: string[] | null): ApiSession => ({
  jwt: "eyJ.never-shown",
  tokenId: "33333333-3333-4333-8333-333333333333",
  userId: "44444444-4444-4444-8444-444444444444",
  scopes: ["read"],
  projectIds,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  sessionExpiresAt: Date.now() + 60_000,
});

const call = async (path: string, projectIds: string[] | null, handle = async () => ({})) =>
  handleApi(
    new Request(`http://app/api/v1${path}`, { headers: { authorization: "Bearer x" } }),
    {
      enabled: async () => true,
      signer: async () => session(projectIds),
      db: () => projectRows as never,
    },
    [
      {
        method: "GET",
        path: "/projects/{anyName}/things",
        scope: "read",
        allow: NONE,
        ...DOC,
        handle,
      },
      { method: "GET", path: "/things/{id}", scope: "read", allow: NONE, ...DOC, handle },
    ],
  );
// The router reads the project row before an endpoint runs: the stub sees every project.
const projectRows = {
  from: () => ({
    select: () => ({
      eq: (_: string, id: string) => ({ maybeSingle: async () => ({ data: { id }, error: null }) }),
    }),
  }),
};
const DOC = { operationId: "t", summary: "t", description: "t", response: z.unknown() };
const NONE = { tables: new Set<string>(), rpcs: new Set<string>() };

describe("the API's router", () => {
  it("keeps a token to its projects whatever an endpoint names its parameter", async () => {
    expect((await call(`/projects/${P1}/things`, [P1])).status).toBe(200);
    expect((await call(`/projects/${P2}/things`, [P1])).status).toBe(403);
    expect((await call(`/projects/${P2}/things`, null)).status).toBe(200);
  });

  it("answers 404 under a project the person does not read, before the endpoint runs", async () => {
    let ran = false;
    const none = {
      from: () => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }),
    };
    const r = await handleApi(
      new Request(`http://app/api/v1/projects/${P1}/things`, {
        headers: { authorization: "Bearer x" },
      }),
      { enabled: async () => true, signer: async () => session(null), db: () => none as never },
      [
        {
          method: "GET",
          path: "/projects/{anyName}/things",
          scope: "read",
          allow: NONE,
          ...DOC,
          handle: async () => {
            ran = true;
            return {};
          },
        },
      ],
    );
    expect([r.status, ran]).toEqual([404, false]);
  });

  it("puts every project-scoped endpoint under /projects/{id}", () => {
    for (const endpoint of ENDPOINTS) {
      const parts = endpoint.path.split("/").filter(Boolean);
      // A parameter naming a project anywhere else would escape the check of the token's list.
      parts.forEach((part, i) => {
        if (/^\{project/i.test(part))
          expect({ path: endpoint.path, i }).toEqual({ path: endpoint.path, i: 1 });
      });
      if (parts[0] === "projects" && parts.length > 1)
        expect(pathProject(endpoint.path)).toBe(parts[1]);
    }
  });

  it("answers 404, not a database error, for an identifier that is not a UUID", async () => {
    expect((await call(`/things/${"-".repeat(36)}`, null)).status).toBe(404);
    expect((await call(`/things/${"ABCDEF01-2345-4678-8abc-def012345678"}`, null)).status).toBe(
      404,
    );
    expect((await call(`/things/${P1}`, null)).status).toBe(200);
  });

  it("answers 401 when the token died during the call, 500 when the guard refused", async () => {
    const failing = (message: string) => async () => {
      throw { message, code: "" };
    };
    expect((await call(`/things/${P1}`, null, failing("ApiSessionEnded: gone"))).status).toBe(401);
    expect((await call(`/things/${P1}`, null, failing("ApiRefused: refused GET x"))).status).toBe(
      500,
    );
    expect(failureKind({ message: "TypeError: fetch failed" })).toBeNull();
  });

  it("cuts a chunked body off at 16 KB instead of buffering it whole", async () => {
    let sent = 0;
    let cancelled = false;
    // A body with no length that would never end: the router must stop reading it.
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 4096;
        controller.enqueue(new Uint8Array(4096).fill(32));
      },
      cancel() {
        cancelled = true;
      },
    });
    const r = await handleApi(
      new Request("http://app/api/v1/things", {
        method: "POST",
        headers: { authorization: "Bearer x", "content-type": "application/json" },
        body: endless,
        duplex: "half",
      } as RequestInit),
      {
        enabled: async () => true,
        signer: async () => session(null),
        db: () => projectRows as never,
      },
      [
        {
          method: "POST",
          path: "/things",
          scope: "read",
          allow: NONE,
          ...DOC,
          handle: async () => ({}),
        },
      ],
    );
    expect(r.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(sent).toBeLessThanOrEqual(16_384 + 2 * 4096);
  });

  it("never returns the session's JWT", async () => {
    const r = await call(`/things/${P1}`, null, async () => ({ ok: true }));
    expect(await r.text()).not.toContain("eyJ");
  });
});
