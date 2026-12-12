import { randomUUID } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleApi } from "@/lib/api/router.server";
import { SimulatedModel } from "@/lib/llm";
import { axiomrivet, pages } from "../../api-client/client";
import { main as axr } from "../../examples/api/axr";
import { ask, guidePrompt, runTool, TOOLS } from "../../examples/api/claude-programmatic";
import { request, spec } from "../../examples/api/cloudflare-connector";
import { loadDemo } from "../../scripts/demo-load";
import { totp } from "../totp";
import { apiOn, checked, createToken, deps } from "./api-setup";
import { anonClient, serviceClient } from "./helpers";

// R122: each example of docs/API-GUIDE.md runs against the fabricated demonstration project, the
// model replaced by a scripted turn. Every answer 200 is read through its endpoint's schema.

const BASE = "http://app/api/v1";
/** The deployment as the examples' `fetch` reaches it, its model the simulated one. */
const send = (async (url: string | URL | Request, init?: RequestInit) => {
  const request = new Request(url, init);
  const path = new URL(request.url);
  const response = await handleApi(request, { ...deps, model: async () => new SimulatedModel() });
  return checked(
    `${path.pathname.replace(/^\/api\/v1/, "")}${path.search}`,
    request.method,
    response,
  );
}) as typeof fetch;

let off: () => Promise<void>;
let token = "";
let projectId = "";

beforeAll(async () => {
  off = await apiOn();
  const loaded = await loadDemo(`api-demo-${randomUUID()}@example.test`, serviceClient());
  if (loaded.state !== "loaded") throw new Error("the demonstration did not load");
  projectId = loaded.projectId;
  // Its owner signs in again, confirms a second factor and creates a token, as on the screen.
  const db = anonClient();
  const signedIn = await db.auth.signInWithPassword({
    email: loaded.email,
    password: loaded.password,
  });
  if (signedIn.error) throw signedIn.error;
  const factor = await db.auth.mfa.enroll({ factorType: "totp" });
  if (factor.error) throw factor.error;
  const verified = await db.auth.mfa.challengeAndVerify({
    factorId: factor.data.id,
    code: totp(factor.data.totp.secret),
  });
  if (verified.error) throw verified.error;
  token = await createToken(db, { scopes: ["read", "analyse"] });
}, 240_000);
afterAll(async () => {
  await off();
});

describe("the typed client", () => {
  it("reads the demonstration project and asks its assistant, citing exact passages", async () => {
    const client = axiomrivet({ baseUrl: BASE, token, fetch: send });
    const projects = await client.listProjects({});
    expect(projects.items.map((p) => p.id)).toContain(projectId);
    const hits = await client.searchProject({ projectId, q: "air neuf" });
    expect(hits.items.length).toBeGreaterThan(0);
    const first = hits.items[0];
    if (!first) throw new Error("no hit");
    const fragment = await client.getFragment({ projectId, fragmentId: first.fragment_id });
    expect(fragment.fragment.text).toBe(first.text);
    let remarks = 0;
    for await (const _ of pages((at) => client.listRemarks({ projectId, ...at }), 2)) remarks++;
    expect(remarks).toBeGreaterThan(2);
    const answer = await client.askAssistant({
      projectId,
      body: {
        question: "Quel est le débit d'air neuf ?",
        as_of: new Date().toISOString().slice(0, 10),
      },
    });
    for (const sentence of answer.exchange.sentences)
      for (const c of sentence.citations) {
        const cited = await client.getFragment({ projectId, fragmentId: c.fragment_id });
        expect(cited.fragment.text).toContain(c.passage);
      }
  }, 120_000);
});

describe("the Claude API with programmatic tool calling", () => {
  it("runs the tool calls of Claude's code with the token, and only the final text comes back", async () => {
    const client = axiomrivet({ baseUrl: BASE, token, fetch: send });
    const requests: Record<string, unknown>[] = [];
    const scripted = [
      {
        stop_reason: "tool_use",
        container: { id: "container_1" },
        content: [
          {
            type: "server_tool_use",
            id: "srvtoolu_1",
            name: "code_execution",
            input: { code: "…" },
          },
          {
            type: "tool_use",
            id: "toolu_1",
            name: "axiomrivet",
            input: { operation: "searchProject", input: { projectId, q: "air neuf" } },
            caller: { type: "code_execution_20260120", tool_id: "srvtoolu_1" },
          },
        ],
      },
      {
        stop_reason: "end_turn",
        container: { id: "container_1" },
        content: [{ type: "text", text: "Done." }],
      },
    ];
    const anthropic = {
      beta: {
        messages: {
          stream: (params: Record<string, unknown>) => {
            requests.push(structuredClone(params));
            const next = scripted.shift();
            return { finalMessage: async () => next };
          },
        },
      },
    } as unknown as Anthropic;
    const answer = await ask(anthropic, client, "Find the fresh air passages.");
    expect(answer).toEqual({ text: "Done.", toolCalls: 1 });
    // The continuation reuses the paused container and the same tools; the tool's answer went to
    // Claude's code as a tool result.
    const second = requests[1] as {
      container: string;
      tools: unknown;
      messages: { content: unknown }[];
    };
    expect(second.container).toBe("container_1");
    expect(second.tools).toEqual(TOOLS);
    const result = second.messages.at(-1)?.content as { tool_use_id: string; content: string }[];
    expect(result[0]?.tool_use_id).toBe("toolu_1");
    expect(
      (JSON.parse(result[0]?.content ?? "{}") as { items: unknown[] }).items.length,
    ).toBeGreaterThan(0);
    expect(JSON.stringify(requests)).not.toContain(token);
    // The system prompt is the guide's block; a bad call answers as data.
    expect(guidePrompt()).toContain("fragment_id");
    expect(JSON.parse(await runTool(client, { operation: "dropTables", input: {} }))).toEqual({
      status: 400,
      error: "unknown_operation",
    });
    expect(
      JSON.parse(
        await runTool(client, { operation: "getProject", input: { projectId: randomUUID() } }),
      ),
    ).toEqual({ status: 404, error: "not_found" });
  }, 120_000);
});

describe("the command for Claude Code in Code Mode", () => {
  it("prints an operation's JSON, and refuses without a token in the environment", async () => {
    const env = { AXR_API_URL: BASE, AXR_TOKEN: token };
    const found = await axr(
      ["searchProject", JSON.stringify({ projectId, q: "air neuf" })],
      env,
      send,
    );
    expect(found.code).toBe(0);
    expect((JSON.parse(found.out) as { items: unknown[] }).items.length).toBeGreaterThan(0);
    expect((await axr(["searchProject", "{}"], { AXR_API_URL: BASE }, send)).code).toBe(2);
    const dead = await axr(["listProjects", "{}"], { ...env, AXR_TOKEN: "axr_dead" }, send);
    expect([dead.code, JSON.parse(dead.out)]).toEqual([1, { status: 401, error: "unauthorized" }]);
  }, 60_000);
});

describe("the Cloudflare Code Mode connector", () => {
  it("adds the token on the host and calls the operations the document names", async () => {
    const env = { AXR_API_URL: BASE, AXR_TOKEN: token };
    expect(spec("https://axr.example/api/v1").servers).toEqual([
      { url: "https://axr.example/api/v1" },
    ]);
    const hits = (await request(
      { path: `/projects/${projectId}/search`, method: "get", params: { q: "air neuf" } },
      env,
      send,
    )) as { items: unknown[] };
    expect(hits.items.length).toBeGreaterThan(0);
    const asked = (await request(
      {
        path: `/projects/${projectId}/assistant/questions`,
        method: "POST",
        body: {
          question: "Quel est le débit d'air neuf ?",
          as_of: new Date().toISOString().slice(0, 10),
        },
        headers: { authorization: "Bearer someone-else" },
      },
      env,
      send,
    )) as { exchange: { status: string } };
    expect(asked.exchange.status).toBeDefined();
    await expect(request({ path: "../../admin", method: "GET" }, env, send)).rejects.toThrow();
    await expect(request({ path: "/projects", method: "DELETE" }, env, send)).rejects.toThrow();
  }, 60_000);
});
