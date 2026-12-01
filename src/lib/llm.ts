// The only LLM call site of the project (CLAUDE.md, deviation 3): one bounded call per comment,
// no tool, structured output validated by Zod. Model, effort and key come from the environment.
import { existsSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

import { CONTRACT_STATUS, TECHNICAL_MERIT } from "./assessment/values";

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

/** What the assessment needs from a model. The simulated one stands in when no key is set. */
export interface AssessmentModel {
  readonly model: string;
  assess(prompt: Prompt, candidates: CandidateFragment[], comment: string): Promise<LlmAssessment>;
}

/** Thrown when the model declines or its output cannot be used; the comment stays unassessed. */
export class LlmError extends Error {}

/** Per call. Thinking is adaptive on current models and counts against this cap. */
const MAX_TOKENS = 16000;

class AnthropicModel implements AssessmentModel {
  private client: Anthropic;
  constructor(
    apiKey: string,
    readonly model: string,
    private effort: "low" | "medium" | "high",
  ) {
    // maxRetries bounds the number of calls per comment: one call plus at most two retries on
    // transient errors (429, 5xx, network).
    this.client = new Anthropic({ apiKey, maxRetries: 2, timeout: 5 * 60_000 });
  }

  async assess(prompt: Prompt): Promise<LlmAssessment> {
    const response = await this.client.messages.parse({
      model: this.model,
      max_tokens: MAX_TOKENS,
      system: prompt.system,
      messages: [{ role: "user", content: prompt.user }],
      output_config: { effort: this.effort, format: zodOutputFormat(llmAssessmentSchema) },
    });
    if (response.stop_reason === "refusal") throw new LlmError("model refusal");
    if (response.stop_reason === "max_tokens") throw new LlmError("output truncated");
    if (!response.parsed_output) throw new LlmError("output does not match the schema");
    return response.parsed_output;
  }
}

/**
 * Deterministic stand-in used when no API key is configured: it cites the opening sentence of
 * the best candidate and never claims more. It exists so that the journey, the tests and the
 * evaluation run without a provider; its answers measure the pipeline, not a model.
 */
export class SimulatedModel implements AssessmentModel {
  readonly model = "simulated";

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
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
}

export function getAssessmentModel(): AssessmentModel {
  loadLocalEnv();
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || process.env.LLM_PROVIDER === "simulated") return new SimulatedModel();
  const effort = process.env.LLM_EFFORT;
  return new AnthropicModel(
    apiKey,
    process.env.LLM_MODEL ?? "claude-opus-5-5",
    effort === "low" || effort === "high" ? effort : "medium",
  );
}
