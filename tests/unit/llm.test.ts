import Anthropic from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AnthropicModel,
  anthropicClientOptions,
  getAssessmentModel,
  type LlmAssessment,
  LlmError,
  type MessagesClient,
  NoProviderError,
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
    expect(headers["x-opencode-session"]).toMatch(/^[0-9a-f-]{36}$/);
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
