// The only LLM call site of the project (CLAUDE.md, deviation 3): one bounded call per comment
// (assessment) or per fragment (requirement proposal, step 20),
// no tool, structured output validated by Zod. Model, effort and key come from the environment.

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import Anthropic, { type ClientOptions } from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

import { CONTRACT_STATUS, TECHNICAL_MERIT } from "./assessment/values";
import { simulatedRequirement } from "./requirements/simulated";
import { COMPARATORS, QUANTITY_KINDS } from "./requirements/values";

export { CONTRACT_STATUS, TECHNICAL_MERIT };

/** Bounds on what one call may return. */
export const OUTPUT_LIMITS = { citations: 6, replyChars: 4000, missingChars: 2000 };

export const llmAssessmentSchema = z.object({
  technical_merit: z.enum(TECHNICAL_MERIT),
  contract_status: z.enum(CONTRACT_STATUS),
  citations: z
    .array(z.object({ fragment_id: z.string(), passage: z.string() }))
    .max(OUTPUT_LIMITS.citations),
  proposed_reply: z.string().max(OUTPUT_LIMITS.replyChars),
  missing_information: z.string().max(OUTPUT_LIMITS.missingChars),
});
export type LlmAssessment = z.infer<typeof llmAssessmentSchema>;

export type Prompt = { system: string; user: string };

export type CandidateFragment = {
  id: string;
  sectionPath: string[];
  article: string | null;
  page: number | null;
  text: string;
};

/** Tokens one call consumed, as the provider reports them. */
export type TokenUsage = { inputTokens: number; outputTokens: number };

/** An answer, with the usage when the provider gave it (a model without a provider has none). */
export type ModelAnswer = LlmAssessment & { usage?: TokenUsage };

/** What the assessment needs from a model. The simulated one is selected explicitly. */
export interface AssessmentModel {
  readonly model: string;
  assess(prompt: Prompt, candidates: CandidateFragment[], comment: string): Promise<ModelAnswer>;
}

/** Step 20: one requirement proposed from one specification fragment. */
export const requirementProposalSchema = z.object({
  is_requirement: z.boolean(),
  text: z.string().max(1000),
  passage: z.string().max(2000),
  quantity: z
    .object({
      kind: z.enum(QUANTITY_KINDS),
      comparator: z.enum(COMPARATORS),
      threshold: z.string().max(30),
      unit: z.string().max(20),
    })
    .nullable(),
});
export type RequirementProposal = z.infer<typeof requirementProposalSchema>;
export type RequirementAnswer = RequirementProposal & { usage?: TokenUsage };

/** What the requirement proposal needs from a model. */
export interface RequirementModel {
  readonly model: string;
  proposeRequirement(prompt: Prompt, fragment: CandidateFragment): Promise<RequirementAnswer>;
}

/** The usage of a call, or nothing when a count is missing or is not a non-negative integer. */
function tokenUsage(input: unknown, output: unknown): { usage: TokenUsage } | undefined {
  const valid = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;
  return valid(input) && valid(output)
    ? { usage: { inputTokens: input, outputTokens: output } }
    : undefined;
}

/** Thrown when the model declines or its output cannot be used; the comment stays unassessed. */
export class LlmError extends Error {}

/** Per call. Thinking is adaptive on current models and counts against this cap. */
const MAX_TOKENS = 16000;

/** What AnthropicModel needs from the SDK client: tests inject a stub with this shape. */
export type MessagesClient = {
  messages: {
    create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<
      Pick<Anthropic.Message, "stop_reason" | "content"> & {
        usage?: Pick<Anthropic.Usage, "input_tokens" | "output_tokens">;
      }
    >;
  };
};

export class AnthropicModel implements AssessmentModel, RequirementModel {
  constructor(
    readonly model: string,
    private effort: "low" | "medium" | "high",
    private client: MessagesClient,
  ) {}

  async assess(prompt: Prompt): Promise<ModelAnswer> {
    return this.call(prompt, llmAssessmentSchema);
  }

  async proposeRequirement(prompt: Prompt): Promise<RequirementAnswer> {
    return this.call(prompt, requirementProposalSchema);
  }

  private async call<T extends z.ZodType>(
    prompt: Prompt,
    schema: T,
  ): Promise<z.infer<T> & { usage?: TokenUsage }> {
    let response: Awaited<ReturnType<MessagesClient["messages"]["create"]>>;
    try {
      response = await this.client.messages.create({
        model: this.model,
        max_tokens: MAX_TOKENS,
        system: prompt.system,
        messages: [{ role: "user", content: prompt.user }],
        output_config: { effort: this.effort, format: zodOutputFormat(schema) },
      });
    } catch (error) {
      // A request the API refuses (400, 413) concerns this comment only. Authentication,
      // permission, rate-limit, server and connection errors concern the whole run: they pass.
      if (
        error instanceof Anthropic.BadRequestError ||
        (error instanceof Anthropic.APIError && error.status === 413)
      )
        throw new LlmError(`request rejected (${error.status})`);
      throw error;
    }
    if (response.stop_reason === "refusal") throw new LlmError("model refusal");
    if (response.stop_reason === "max_tokens") throw new LlmError("output truncated");
    const text = response.content.find((block) => block.type === "text");
    if (text?.type !== "text") throw new LlmError("no text in the response");
    let json: unknown;
    try {
      json = JSON.parse(text.text);
    } catch {
      throw new LlmError("output is not JSON");
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new LlmError("output does not match the schema");
    return {
      ...(parsed.data as object),
      ...tokenUsage(response.usage?.input_tokens, response.usage?.output_tokens),
    } as z.infer<T> & { usage?: TokenUsage };
  }
}

/**
 * Deterministic stand-in, selected only by LLM_PROVIDER=simulated: it cites the opening sentence of
 * the best candidate and never claims more. It exists so that the journey, the tests and the
 * evaluation run without a provider; its answers measure the pipeline, not a model.
 */
export class SimulatedModel implements AssessmentModel, RequirementModel {
  readonly model = "simulated";

  async proposeRequirement(
    _prompt: Prompt,
    fragment: CandidateFragment,
  ): Promise<RequirementAnswer> {
    return simulatedRequirement(fragment.text);
  }

  async assess(_prompt: Prompt, candidates: CandidateFragment[]): Promise<LlmAssessment> {
    const best = candidates[0];
    if (!best) {
      return {
        technical_merit: "undetermined",
        contract_status: "undetermined",
        citations: [],
        proposed_reply: "",
        missing_information: "No specification passage matches this comment.",
      };
    }
    const lines = best.text.split("\n");
    const passage = (lines.length > 1 ? lines[1] : lines[0]) ?? best.text;
    const where = best.article ?? best.sectionPath.at(-1) ?? "";
    return {
      technical_merit: "justified",
      contract_status: "in_scope",
      citations: [{ fragment_id: best.id, passage }],
      proposed_reply: `Voir CCTP ${where} : "${passage}"`,
      missing_information: "",
    };
  }
}

/** Loads .env.local once if present, so the key can live there as documented. */
function loadLocalEnv() {
  // Tests set their environment explicitly and never read the developer's keys.
  if (!process.env.VITEST && existsSync(".env.local")) process.loadEnvFile(".env.local");
}

/** No provider is configured: the run stops instead of silently answering with a stand-in. */
export class NoProviderError extends Error {}

/**
 * LLM_PROVIDER=simulated gives the deterministic stand-in (demos, tests). Otherwise the key and
 * the model id are both required: the model never comes from code.
 */
/** One session id per server process, sent to a gateway that asks for one (OpenCode Go). */
const GATEWAY_SESSION = randomUUID();

/** Appended to the system prompt: this API has no schema-constrained output, only a JSON mode. */
export const schemaInstruction = (schema: z.ZodType) =>
  `\n\nAnswer with one JSON object that matches this JSON Schema, and nothing else (no code fence, no commentary):\n${JSON.stringify(z.toJSONSchema(schema))}`;
export const OPENAI_SCHEMA_INSTRUCTION = schemaInstruction(llmAssessmentSchema);

const RETRY_WAITS_MS = [1000, 3000];
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type ChatCompletion = {
  choices?: { finish_reason?: string | null; message?: { content?: string | null } }[];
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
};

/** Chat-completions client for an OpenAI-compatible endpoint (OpenCode Go, DeepSeek...). */
export class OpenAiCompatibleModel implements AssessmentModel, RequirementModel {
  constructor(
    readonly model: string,
    private baseURL: string,
    private apiKey: string,
    private fetchFn: typeof fetch = fetch,
    private sleep: (ms: number) => Promise<void> = wait,
  ) {}

  /** One call plus up to two retries on 429, 5xx and network errors; other failures pass at once. */
  private async post(body: string): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      let response: Response | undefined;
      let failure: unknown;
      try {
        response = await this.fetchFn(`${this.baseURL.replace(/\/+$/, "")}/chat/completions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${this.apiKey}`,
            "user-agent": "axiomrivet/0.1",
            "x-opencode-session": GATEWAY_SESSION,
          },
          body,
          signal: AbortSignal.timeout(5 * 60_000),
        });
      } catch (error) {
        failure = error;
      }
      if (response && response.status !== 429 && response.status < 500) return response;
      const wasted = RETRY_WAITS_MS[attempt];
      if (wasted === undefined)
        throw failure ?? new Error(`LLM provider error (${response?.status})`);
      await this.sleep(wasted);
    }
  }

  async assess(prompt: Prompt): Promise<ModelAnswer> {
    return this.call(prompt, llmAssessmentSchema, OPENAI_SCHEMA_INSTRUCTION);
  }

  async proposeRequirement(prompt: Prompt): Promise<RequirementAnswer> {
    return this.call(
      prompt,
      requirementProposalSchema,
      schemaInstruction(requirementProposalSchema),
    );
  }

  private async call<T extends z.ZodType>(
    prompt: Prompt,
    schema: T,
    instruction: string,
  ): Promise<z.infer<T> & { usage?: TokenUsage }> {
    const response = await this.post(
      JSON.stringify({
        model: this.model,
        messages: [
          { role: "system", content: prompt.system + instruction },
          { role: "user", content: prompt.user },
        ],
        max_tokens: MAX_TOKENS,
        // The provider's default sampling changed the answer on a rerun in most real cases.
        temperature: 0,
        response_format: { type: "json_object" },
      }),
    );
    // A request the API refuses (400, 413) concerns this comment only; any other failure
    // (authentication, permission, unknown route) concerns the whole run.
    if (response.status === 400 || response.status === 413)
      throw new LlmError(`request rejected (${response.status})`);
    if (!response.ok) throw new Error(`LLM provider error (${response.status})`);
    let completion: ChatCompletion;
    try {
      completion = (await response.json()) as ChatCompletion;
    } catch {
      throw new LlmError("response is not JSON");
    }
    const choice = completion.choices?.[0];
    if (choice?.finish_reason === "length") throw new LlmError("output truncated");
    if (choice?.finish_reason === "content_filter") throw new LlmError("model refusal");
    const content = choice?.message?.content;
    if (!content) throw new LlmError("no text in the response");
    let json: unknown;
    try {
      json = JSON.parse(content);
    } catch {
      throw new LlmError("output is not JSON");
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new LlmError("output does not match the schema");
    return {
      ...(parsed.data as object),
      ...tokenUsage(completion.usage?.prompt_tokens, completion.usage?.completion_tokens),
    } as z.infer<T> & { usage?: TokenUsage };
  }
}

/**
 * Client options from the environment: the Anthropic API with ANTHROPIC_API_KEY, or an
 * Anthropic-compatible gateway with LLM_BASE_URL and LLM_API_KEY (sent as a bearer token).
 * maxRetries bounds the calls per comment: one call plus at most two retries on transient errors.
 */
export function anthropicClientOptions(env: NodeJS.ProcessEnv): ClientOptions | null {
  const common = { maxRetries: 2, timeout: 5 * 60_000 };
  if (env.LLM_BASE_URL && env.LLM_API_KEY)
    return {
      ...common,
      baseURL: env.LLM_BASE_URL,
      apiKey: null,
      authToken: env.LLM_API_KEY,
      defaultHeaders: { "user-agent": "axiomrivet/0.1", "x-opencode-session": GATEWAY_SESSION },
    };
  if (env.ANTHROPIC_API_KEY) return { ...common, apiKey: env.ANTHROPIC_API_KEY };
  return null;
}

export function getAssessmentModel(): AssessmentModel & RequirementModel {
  loadLocalEnv();
  if (process.env.LLM_PROVIDER === "simulated") return new SimulatedModel();
  if (process.env.LLM_API === "openai") {
    const { LLM_BASE_URL: baseURL, LLM_API_KEY: apiKey, LLM_MODEL: id } = process.env;
    if (!baseURL || !apiKey || !id)
      throw new NoProviderError(
        "No LLM provider: LLM_API=openai requires LLM_BASE_URL, LLM_API_KEY and LLM_MODEL",
      );
    return new OpenAiCompatibleModel(id, baseURL, apiKey);
  }
  const options = anthropicClientOptions(process.env);
  const model = process.env.LLM_MODEL;
  if (!options || !model)
    throw new NoProviderError(
      "No LLM provider: set ANTHROPIC_API_KEY (or LLM_BASE_URL and LLM_API_KEY for a gateway) with LLM_MODEL, or LLM_PROVIDER=simulated",
    );
  const effort = process.env.LLM_EFFORT;
  return new AnthropicModel(
    model,
    effort === "low" || effort === "high" ? effort : "medium",
    new Anthropic(options),
  );
}
