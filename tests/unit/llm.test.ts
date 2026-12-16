import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findBannedWords } from "@/i18n/banned-words";
import {
  AnthropicModel,
  anthropicClientOptions,
  effortsFromEnv,
  getAssessmentModel,
  type LlmAssessment,
  LlmError,
  type MessagesClient,
  NoProviderError,
  OPENAI_SCHEMA_INSTRUCTION,
  OpenAiCompatibleModel,
  OUTPUT_LIMITS,
  SimulatedModel,
} from "@/lib/llm";

const prompt = { system: "s", user: "u" };
const good: LlmAssessment = {
  technical_merit: "justified",
  contract_status: "in_scope",
  citations: [{ fragment_id: "f1", passage: "Les gaines sont en acier galvanise." }],
  proposed_reply: "Voir article 3.2.1.",
  missing_information: "",
};

const text = (value: string, stop_reason = "end_turn") => ({
  stop_reason,
  content: [{ type: "text", text: value }],
});

/** A client whose messages.create resolves to `result` or throws it; parse does not exist. */
function stub(result: unknown, calls: unknown[] = []): MessagesClient {
  return {
    messages: {
      create: async (params: unknown) => {
        calls.push(params);
        if (result instanceof Error) throw result;
        return result;
      },
    },
  } as unknown as MessagesClient;
}

const model = (result: unknown, calls?: unknown[]) =>
  new AnthropicModel("test-model", "medium", stub(result, calls));

const headers = new Headers();
const http = (status: number) => new Anthropic.APIError(status, {}, "x", headers);

describe("AnthropicModel", () => {
  it("returns the validated output and asks the API to constrain the JSON", async () => {
    const calls: Record<string, unknown>[] = [];
    const result = await model(text(JSON.stringify(good)), calls).assess(prompt);
    expect(result).toEqual(good);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ model: "test-model", system: "s" });
    const config = calls[0]?.output_config as { effort: string; format: { type: string } };
    expect(config.effort).toBe("medium");
    expect(config.format.type).toBe("json_schema");
  });

  it("sends exactly these request fields: no tool, no sampling parameter, no extra key", async () => {
    const calls: Record<string, unknown>[] = [];
    await model(text(JSON.stringify(good)), calls).assess(prompt);
    const request = calls[0] ?? {};
    expect(Object.keys(request).sort()).toEqual([
      "max_tokens",
      "messages",
      "model",
      "output_config",
      "system",
    ]);
    expect(Object.keys(request.output_config as object).sort()).toEqual(["effort", "format"]);
    expect(request.messages).toEqual([{ role: "user", content: "u" }]);
  });

  it("returns the token usage the API reports, and none when it reports none", async () => {
    const withUsage = {
      ...text(JSON.stringify(good)),
      usage: { input_tokens: 120, output_tokens: 45 },
    };
    await expect(model(withUsage).assess(prompt)).resolves.toEqual({
      ...good,
      usage: { inputTokens: 120, outputTokens: 45 },
    });
    const without = await model(text(JSON.stringify(good))).assess(prompt);
    expect(without).not.toHaveProperty("usage");
  });

  it("skips a thinking block and reads the text block", async () => {
    const response = {
      stop_reason: "end_turn",
      content: [{ type: "thinking", thinking: "..." }, ...text(JSON.stringify(good)).content],
    };
    await expect(model(response).assess(prompt)).resolves.toEqual(good);
  });

  it.each([
    ["truncated JSON", text('{"technical_merit": "justif')],
    ["a refusal", text("", "refusal")],
    ["a refusal that carries valid JSON", text(JSON.stringify(good), "refusal")],
    ["an output cut at max_tokens", text(JSON.stringify(good), "max_tokens")],
    ["no text block", { stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }] }],
    ["text that is not JSON", text("I cannot answer.")],
    ["an unknown axis value", text(JSON.stringify({ ...good, technical_merit: "perfect" }))],
    [
      `${OUTPUT_LIMITS.citations + 1} citations`,
      text(
        JSON.stringify({
          ...good,
          citations: Array.from({ length: OUTPUT_LIMITS.citations + 1 }, () => good.citations[0]),
        }),
      ),
    ],
    [
      `a ${OUTPUT_LIMITS.replyChars + 1}-character reply`,
      text(JSON.stringify({ ...good, proposed_reply: "x".repeat(OUTPUT_LIMITS.replyChars + 1) })),
    ],
  ])("throws LlmError on %s", async (_name, response) => {
    await expect(model(response).assess(prompt)).rejects.toBeInstanceOf(LlmError);
  });

  it.each([
    ["a 400", new Anthropic.BadRequestError(400, {}, "bad", headers)],
    ["a 413", http(413)],
  ])("maps %s to LlmError, so the run goes on", async (_name, error) => {
    await expect(model(error).assess(prompt)).rejects.toBeInstanceOf(LlmError);
  });

  it.each([
    ["authentication", new Anthropic.AuthenticationError(401, {}, "x", headers)],
    ["permission", new Anthropic.PermissionDeniedError(403, {}, "x", headers)],
    ["rate-limit", new Anthropic.RateLimitError(429, {}, "x", headers)],
    ["server", new Anthropic.InternalServerError(500, {}, "x", headers)],
    ["connection", new Anthropic.APIConnectionError({ message: "offline" })],
  ])("lets a %s error stop the run", async (_name, error) => {
    const thrown = await model(error)
      .assess(prompt)
      .catch((e: unknown) => e);
    expect(thrown).toBe(error);
    expect(thrown).not.toBeInstanceOf(LlmError);
  });
});

describe("getAssessmentModel", () => {
  afterEach(() => vi.unstubAllEnvs());
  const env = (values: Record<string, string>) => {
    for (const name of [
      "LLM_API",
      "LLM_PROVIDER",
      "ANTHROPIC_API_KEY",
      "LLM_MODEL",
      "LLM_EFFORT",
      "LLM_BASE_URL",
      "LLM_API_KEY",
    ])
      vi.stubEnv(name, values[name] ?? "");
  };

  it("returns the stand-in only when LLM_PROVIDER=simulated asks for it", () => {
    env({ LLM_PROVIDER: "simulated" });
    expect(getAssessmentModel()).toBeInstanceOf(SimulatedModel);
  });

  it.each([
    ["nothing is set", {}],
    ["the key is set without a model", { ANTHROPIC_API_KEY: "k" }],
    ["the model is set without a key", { LLM_MODEL: "some-model" }],
  ])("throws NoProviderError, and never simulates, when %s", (_name, values) => {
    env(values);
    expect(() => getAssessmentModel()).toThrow(NoProviderError);
    expect(() => getAssessmentModel()).toThrow(/ANTHROPIC_API_KEY.*LLM_MODEL.*LLM_PROVIDER/);
  });

  it("takes the model id from the environment, never from code", () => {
    env({ ANTHROPIC_API_KEY: "k", LLM_MODEL: "my-model-id" });
    const chosen = getAssessmentModel();
    expect(chosen).toBeInstanceOf(AnthropicModel);
    expect(chosen.model).toBe("my-model-id");
  });
});

describe("anthropicClientOptions", () => {
  it("uses the Anthropic API key directly", () => {
    const options = anthropicClientOptions({ ANTHROPIC_API_KEY: "direct-key" });
    expect(options?.apiKey).toBe("direct-key");
    expect(options?.baseURL).toBeUndefined();
    expect(options?.maxRetries).toBe(2);
  });

  it("sends a gateway key as a bearer token, never as an Anthropic key", () => {
    const options = anthropicClientOptions({
      LLM_BASE_URL: "https://gateway.example/anthropic",
      LLM_API_KEY: "gateway-key",
      ANTHROPIC_API_KEY: "direct-key",
    });
    expect(options?.baseURL).toBe("https://gateway.example/anthropic");
    expect(options?.authToken).toBe("gateway-key");
    expect(options?.apiKey).toBeNull();
    const headers = options?.defaultHeaders as Record<string, string>;
    expect(headers["x-opencode-session"]).toBeUndefined();
    expect(headers["user-agent"]).toBe("axiomrivet/0.1");
  });

  it("needs both the gateway URL and its key", () => {
    expect(anthropicClientOptions({ LLM_BASE_URL: "https://gateway.example" })).toBeNull();
    expect(anthropicClientOptions({ LLM_API_KEY: "gateway-key" })).toBeNull();
    expect(anthropicClientOptions({})).toBeNull();
  });
});

describe("getAssessmentModel with a gateway", () => {
  afterEach(() => vi.unstubAllEnvs());
  beforeEach(() => vi.stubEnv("LLM_API", ""));

  it("builds a Claude model behind the gateway", () => {
    vi.stubEnv("LLM_PROVIDER", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("LLM_BASE_URL", "https://gateway.example/anthropic");
    vi.stubEnv("LLM_API_KEY", "gateway-key");
    vi.stubEnv("LLM_MODEL", "claude-haiku-5-5");
    const chosen = getAssessmentModel();
    expect(chosen).toBeInstanceOf(AnthropicModel);
    expect(chosen.model).toBe("claude-haiku-5-5");
  });
});

const completion = (content: string | null, finish_reason = "stop") =>
  new Response(JSON.stringify({ choices: [{ finish_reason, message: { content } }] }), {
    status: 200,
  });

/** A fetch that plays `responses` in order (an Error is thrown) and records each request. */
function fetchStub(
  responses: (Response | Error)[],
  requests: { url: string; init: RequestInit }[] = [],
) {
  const queue = [...responses];
  const fn = async (url: unknown, init?: RequestInit) => {
    requests.push({ url: String(url), init: init ?? {} });
    const next = queue.shift();
    if (!next) throw new Error("no response left");
    if (next instanceof Error) throw next;
    return next;
  };
  return fn as unknown as typeof fetch;
}

const waits: number[] = [];
const openai = (
  responses: (Response | Error)[],
  requests?: { url: string; init: RequestInit }[],
  base = "https://api.example/v1",
) =>
  new OpenAiCompatibleModel("m", base, "secret", fetchStub(responses, requests), async (ms) => {
    waits.push(ms);
  });

describe("OpenAiCompatibleModel", () => {
  afterEach(() => {
    waits.length = 0;
  });

  it("returns the validated output of the first choice", async () => {
    const result = await openai([completion(JSON.stringify(good))]).assess(prompt);
    expect(result).toEqual(good);
  });

  it("sends the bearer token, the gateway headers, the model and the JSON mode", async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    await openai([completion(JSON.stringify(good))], requests).assess(prompt);
    const [request] = requests;
    expect(request?.url).toBe("https://api.example/v1/chat/completions");
    expect(request?.init.method).toBe("POST");
    const headers = request?.init.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer secret");
    expect(headers["user-agent"]).toBe("axiomrivet/0.1");
    expect(headers["x-opencode-session"]).toBeUndefined();
    const body = JSON.parse(String(request?.init.body));
    expect(body).toMatchObject({
      model: "m",
      max_tokens: 16000,
      response_format: { type: "json_object" },
      temperature: 0,
    });
    expect(body.messages[0]).toMatchObject({ role: "system" });
    expect(body.messages[0].content.startsWith("s")).toBe(true);
    expect(body.messages[0].content).toContain("proposed_reply");
    expect(body.messages[1]).toEqual({ role: "user", content: "u" });
  });

  it("sends exactly these body fields: no tool, no extra key", async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    await openai([completion(JSON.stringify(good))], requests).assess(prompt);
    const body = JSON.parse(String(requests[0]?.init.body));
    expect(Object.keys(body).sort()).toEqual([
      "max_tokens",
      "messages",
      "model",
      "response_format",
      "temperature",
    ]);
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(["system", "user"]);
  });

  it("returns the token usage the provider reports, and none when it reports none", async () => {
    const reply = (usage?: unknown) =>
      new Response(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: JSON.stringify(good) } }],
          usage,
        }),
        { status: 200 },
      );
    await expect(
      openai([reply({ prompt_tokens: 200, completion_tokens: 30, total_tokens: 230 })]).assess(
        prompt,
      ),
    ).resolves.toEqual({ ...good, usage: { inputTokens: 200, outputTokens: 30 } });
    expect(await openai([reply()]).assess(prompt)).not.toHaveProperty("usage");
    // A malformed count is dropped, never stored.
    expect(
      await openai([reply({ prompt_tokens: -1, completion_tokens: "x" })]).assess(prompt),
    ).not.toHaveProperty("usage");
  });

  it("adds no double slash when the base URL ends with one", async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    await openai([completion(JSON.stringify(good))], requests, "https://api.example/v1/").assess(
      prompt,
    );
    expect(requests[0]?.url).toBe("https://api.example/v1/chat/completions");
  });

  it("states no verdict word in its schema instruction", () => {
    expect(findBannedWords(OPENAI_SCHEMA_INSTRUCTION)).toEqual([]);
  });

  it.each([
    ["fenced JSON", completion(`\`\`\`json\n${JSON.stringify(good)}\n\`\`\``)],
    ["text that is not JSON", completion("I cannot answer.")],
    ["no content", completion(null)],
    ["no choice", new Response(JSON.stringify({ choices: [] }))],
    ["an unknown axis value", completion(JSON.stringify({ ...good, technical_merit: "perfect" }))],
    [
      `${OUTPUT_LIMITS.citations + 1} citations`,
      completion(
        JSON.stringify({
          ...good,
          citations: Array.from({ length: OUTPUT_LIMITS.citations + 1 }, () => good.citations[0]),
        }),
      ),
    ],
    [
      `a ${OUTPUT_LIMITS.replyChars + 1}-character reply`,
      completion(
        JSON.stringify({ ...good, proposed_reply: "x".repeat(OUTPUT_LIMITS.replyChars + 1) }),
      ),
    ],
    ["an output cut at the token cap", completion(JSON.stringify(good), "length")],
    ["a content filter", completion(JSON.stringify(good), "content_filter")],
    ["a 400", new Response("bad", { status: 400 })],
    ["a 413", new Response("big", { status: 413 })],
  ])("throws LlmError on %s", async (_name, response) => {
    await expect(openai([response]).assess(prompt)).rejects.toBeInstanceOf(LlmError);
  });

  it.each([401, 403])("stops the run on a %i, without retry", async (status) => {
    const requests: { url: string; init: RequestInit }[] = [];
    const thrown = await openai([new Response("no", { status })], requests)
      .assess(prompt)
      .catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).not.toBeInstanceOf(LlmError);
    expect(requests).toHaveLength(1);
  });

  it("retries once after a 429, waiting one second", async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    const result = await openai(
      [new Response("slow", { status: 429 }), completion(JSON.stringify(good))],
      requests,
    ).assess(prompt);
    expect(result).toEqual(good);
    expect(requests).toHaveLength(2);
    expect(waits).toEqual([1000]);
  });

  it("retries a network error, then gives up after three attempts on 500", async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    const thrown = await openai(
      [
        new Error("offline"),
        new Response("x", { status: 500 }),
        new Response("x", { status: 500 }),
      ],
      requests,
    )
      .assess(prompt)
      .catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).not.toBeInstanceOf(LlmError);
    expect(requests).toHaveLength(3);
    expect(waits).toEqual([1000, 3000]);
  });

  it("rethrows the network error itself when every attempt fails on it", async () => {
    const error = new Error("offline");
    const thrown = await openai([error, error, error])
      .assess(prompt)
      .catch((e: unknown) => e);
    expect(thrown).toBe(error);
  });
});

describe("getAssessmentModel with LLM_API=openai", () => {
  afterEach(() => vi.unstubAllEnvs());
  const env = (values: Record<string, string>) => {
    for (const name of [
      "LLM_API",
      "LLM_PROVIDER",
      "ANTHROPIC_API_KEY",
      "LLM_MODEL",
      "LLM_BASE_URL",
      "LLM_API_KEY",
    ])
      vi.stubEnv(name, values[name] ?? "");
  };
  const all = {
    LLM_API: "openai",
    LLM_BASE_URL: "https://api.example/v1",
    LLM_API_KEY: "k",
    LLM_MODEL: "deepseek-v4.1-flash",
  };

  it("builds the OpenAI-compatible model with the id from the environment", () => {
    env(all);
    const chosen = getAssessmentModel();
    expect(chosen).toBeInstanceOf(OpenAiCompatibleModel);
    expect(chosen.model).toBe("deepseek-v4.1-flash");
  });

  it.each(["LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL"])(
    "throws NoProviderError naming the variables when %s is missing",
    (name) => {
      env({ ...all, [name]: "" });
      expect(() => getAssessmentModel()).toThrow(NoProviderError);
      expect(() => getAssessmentModel()).toThrow(/LLM_BASE_URL.*LLM_API_KEY.*LLM_MODEL/);
    },
  );
});

describe("OpenRouter data policy (R1a)", () => {
  afterEach(() => {
    waits.length = 0;
    vi.unstubAllEnvs();
  });
  const bodyOf = (request?: { init: RequestInit }) => JSON.parse(String(request?.init.body));

  it.each([
    "https://openrouter.ai/api/v1",
    "https://eu.openrouter.ai/api/v1/",
    "https://openrouter.ai./api/v1",
    "https://EU.OpenRouter.ai./api/v1",
  ])("sends zero data retention and no data collection to %s, on every call", async (base) => {
    const requests: { url: string; init: RequestInit }[] = [];
    const model = openai(
      [completion(JSON.stringify(good)), new Response("{}", { status: 200 })],
      requests,
      base,
    );
    await model.assess(prompt);
    await model.ping();
    expect(requests).toHaveLength(2);
    for (const request of requests)
      expect(bodyOf(request).provider).toEqual({ zdr: true, data_collection: "deny" });
  });

  it.each([
    "https://api.example/v1",
    "http://127.0.0.1:11434/v1",
    "https://openrouter.ai.example/v1",
    "https://notopenrouter.ai/v1",
  ])("sends no provider field to %s", async (base) => {
    const requests: { url: string; init: RequestInit }[] = [];
    await openai([completion(JSON.stringify(good))], requests, base).assess(prompt);
    expect(bodyOf(requests[0])).not.toHaveProperty("provider");
  });

  it("keeps the policy on a retry, and fails loudly without another try when no endpoint matches it", async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    const thrown = await openai(
      [new Response("busy", { status: 503 }), new Response("no endpoint", { status: 404 })],
      requests,
      "https://openrouter.ai/api/v1",
    )
      .assess(prompt)
      .catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).not.toBeInstanceOf(LlmError);
    expect(String(thrown)).toMatch(/zero data retention/);
    expect(requests).toHaveLength(2);
    for (const request of requests) expect(bodyOf(request).provider).toBeDefined();
  });

  it("refuses OpenRouter on the Anthropic path, which would send no policy", () => {
    vi.stubEnv("LLM_PROVIDER", "");
    vi.stubEnv("LLM_API", "");
    vi.stubEnv("LLM_BASE_URL", "https://openrouter.ai/api/v1");
    vi.stubEnv("LLM_API_KEY", "k");
    vi.stubEnv("LLM_MODEL", "m");
    expect(() => getAssessmentModel()).toThrow(NoProviderError);
  });

  it("sends no authorization header without a key (a local server)", async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    const model = new OpenAiCompatibleModel(
      "m",
      "http://127.0.0.1:1234/v1",
      "",
      fetchStub([completion(JSON.stringify(good))], requests),
    );
    await model.assess(prompt);
    expect(requests[0]?.init.headers).not.toHaveProperty("authorization");
  });

  it("follows no redirect: a prompt and its key never reach another host", async () => {
    const reached: string[] = [];
    const listen = (handler: Parameters<typeof createServer>[1]) =>
      new Promise<Server>((resolve) => {
        const server = createServer(handler).listen(0, "127.0.0.1", () => resolve(server));
      });
    const portOf = (server: Server) => (server.address() as AddressInfo).port;
    const elsewhere = await listen((req, res) => {
      reached.push(String(req.headers.authorization));
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
    const redirecting = await listen((_req, res) => {
      res.writeHead(307, { location: `http://127.0.0.1:${portOf(elsewhere)}/v1/chat/completions` });
      res.end();
    });
    try {
      const model = new OpenAiCompatibleModel(
        "m",
        `http://127.0.0.1:${portOf(redirecting)}/v1`,
        "sk-fabricated",
        fetch,
        async () => {},
      );
      await expect(model.ping()).rejects.toThrow();
      expect(reached).toEqual([]);
    } finally {
      redirecting.close();
      elsewhere.close();
    }
  });

  it("ping reads nothing of the answer and fails on an error status", async () => {
    await expect(openai([new Response("x", { status: 200 })]).ping()).resolves.toBeUndefined();
    await expect(openai([new Response("x", { status: 401 })]).ping()).rejects.toThrow(/401/);
  });
});

describe("reasoning effort per task (evals/MODELS.md)", () => {
  const bodyOf = (request?: { init: RequestInit }) => JSON.parse(String(request?.init.body));
  const classification = { kind: "cctp", work_package: "", index: "", date: "" };

  it("reads LLM_EFFORT for every task and LLM_EFFORT_<TASK> for one", () => {
    expect(effortsFromEnv({})).toEqual({});
    expect(effortsFromEnv({ LLM_EFFORT: "low" })).toEqual({
      assessment: "low",
      requirement: "low",
      classification: "low",
      datasheet: "low",
      inventory: "low",
      interface: "low",
      assistant: "low",
      sort: "low",
      offer_item: "low",
      reverse_question: "low",
      reformulation: "low",
      site_decision: "low",
    });
    expect(
      effortsFromEnv({ LLM_EFFORT_ASSESSMENT: "high", LLM_EFFORT_CLASSIFICATION: "none" }),
    ).toEqual({ assessment: "high", classification: "none" });
  });

  it("refuses an effort outside the list instead of dropping it", () => {
    expect(() => effortsFromEnv({ LLM_EFFORT_REQUIREMENT: "hgh" })).toThrow(
      /LLM_EFFORT_REQUIREMENT/,
    );
  });

  it("sends each task's effort, in OpenRouter's form or OpenAI's, and nothing when unset", async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    const efforts = { assessment: "high", classification: "none" } as const;
    const routed = new OpenAiCompatibleModel(
      "m",
      "https://openrouter.ai/api/v1",
      "k",
      fetchStub(
        [
          completion(JSON.stringify(good)),
          completion(JSON.stringify(classification)),
          completion(
            JSON.stringify({ is_requirement: false, text: "", passage: "", quantity: null }),
          ),
        ],
        requests,
      ),
      async () => {},
      efforts,
    );
    await routed.assess(prompt);
    await routed.classifyPiece(prompt);
    await routed.proposeRequirement(prompt);
    expect(bodyOf(requests[0]).reasoning).toEqual({ effort: "high" });
    expect(bodyOf(requests[1]).reasoning).toEqual({ effort: "none" });
    expect(bodyOf(requests[2])).not.toHaveProperty("reasoning");

    const local: { url: string; init: RequestInit }[] = [];
    await new OpenAiCompatibleModel(
      "m",
      "http://127.0.0.1:11434/v1",
      "",
      fetchStub([completion(JSON.stringify(good))], local),
      async () => {},
      efforts,
    ).assess(prompt);
    expect(bodyOf(local[0]).reasoning_effort).toBe("high");
    expect(bodyOf(local[0])).not.toHaveProperty("reasoning");
  });
});
