import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { guardedFetch } from "@/lib/api/guard";
import { findEndpoint } from "@/lib/api/router.server";
import type { ApiSession } from "@/lib/api/signer";
import type { Database } from "@/lib/database.types";
import type { ModelClient, Prompt } from "@/lib/llm";

// R117, R120: the API's search reformulates the query only for a member of the project, through
// the endpoint's own allowlist. No database: the guard's fetch answers as PostgREST would.

const BASE = "http://db.test";
const P1 = "11111111-1111-4111-8111-111111111111";

function run(level: string | null) {
  const found = findEndpoint("GET", `/projects/${P1}/search`);
  if (!found) throw new Error("no search endpoint");
  const reached: string[] = [];
  const answer = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname.replace("/rest/v1/", "");
    reached.push(path);
    const body =
      path === "rpc/search_arms" ? ["reformulation"] : path === "rpc/access_level" ? level : [];
    return new Response(JSON.stringify(body), {
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const db = createClient<Database>(BASE, "key", {
    global: { fetch: guardedFetch(BASE, found.endpoint.allow, answer) },
  });
  const asked: string[] = [];
  const model = (async () =>
    ({
      model: `stub-${crypto.randomUUID()}`,
      async reformulate(_prompt: Prompt, question: string) {
        asked.push(question);
        return { variants: ["centrale de traitement d'air"] };
      },
    }) as unknown as ModelClient) as never;
  const q = { q: "CTA hall" };
  const call = found.endpoint.handle({
    session: {} as ApiSession,
    db,
    params: { projectId: P1 },
    query: new URLSearchParams(q),
    body: null,
    bytes: null,
    q,
    b: null,
    model,
  } as never);
  return { call, asked, reached };
}

describe("the API's search and its reformulation", () => {
  it("reformulates for a member of the project, reading the access level through its allowlist", async () => {
    const { call, asked, reached } = run("limited");
    const answered = (await call) as { search: { variants: string[] | null } };
    expect(reached).toContain("rpc/access_level");
    expect(asked).toEqual(["CTA hall"]);
    expect(answered.search.variants).toEqual(["centrale de traitement d'air"]);
  });

  it("calls no model for a caller with no access level on the project", async () => {
    const { call, asked } = run(null);
    const answered = (await call) as { search: { variants: unknown } };
    expect(asked).toEqual([]);
    expect(answered.search.variants).toBeNull();
  });
});
