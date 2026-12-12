// R122 example: the Claude API with programmatic tool calling. Claude writes code in its code
// execution container; that code calls the tool `axiomrivet` as often as it needs and keeps only
// what it returns at the end. This program runs each call with the typed client, holding the
// token: the code Claude writes never sees it. Run on fabricated data only:
//
//   AXR_API_URL=https://axr.example/api/v1 AXR_TOKEN=axr_... ANTHROPIC_API_KEY=... \
//     pnpm exec tsx examples/api/claude-programmatic.ts "Which remarks have no assessment yet?"
//
// Data handling: programmatic tool calling runs in code execution containers, is not eligible for
// zero data retention, and keeps data up to 30 days (Anthropic's documentation, 2026-12).
import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { ApiError, axiomrivet, type Client, OPERATIONS } from "../../api-client/client";

export const MODEL = "claude-opus-5-5";
const CODE_EXECUTION = "code_execution_20260120";

/** One tool for every operation of the API, callable only from Claude's code. */
export const TOOLS: Anthropic.Beta.BetaToolUnion[] = [
  { type: CODE_EXECUTION, name: "code_execution" },
  {
    name: "axiomrivet",
    description:
      "Calls one operation of the person's AxiomRivet API and returns its JSON answer, or {status, error}. " +
      "`input` holds the operation's path parameters and query at the top level and a POST's JSON under `body`, " +
      "for example {operation: 'searchProject', input: {projectId, q: 'air neuf'}}. Lists come in pages of at most " +
      "100 (offset, limit; follow next_offset). Read docs/API-GUIDE.md for what each operation returns.",
    input_schema: {
      type: "object",
      properties: {
        operation: { type: "string", enum: Object.keys(OPERATIONS) },
        input: { type: "object", description: "Path parameters, query and `body`." },
      },
      required: ["operation", "input"],
    },
    allowed_callers: [CODE_EXECUTION],
  },
];

/** The guide's instructions for a model (docs/API-GUIDE.md, "What to tell the model"). */
export function guidePrompt(guide = readFileSync("docs/API-GUIDE.md", "utf8")): string {
  const section = guide.split("## What to tell the model")[1] ?? "";
  const block = section.match(/```text\n([\s\S]*?)```/)?.[1];
  if (!block) throw new Error("the guide has no prompt block");
  return block.trim();
}

/** Runs one tool call with the typed client; an error answers as data, never as a crash. */
export async function runTool(client: Client, input: unknown): Promise<string> {
  const { operation, input: args } = (input ?? {}) as { operation?: string; input?: unknown };
  if (!operation || !(operation in OPERATIONS))
    return JSON.stringify({ status: 400, error: "unknown_operation" });
  try {
    const call = client[operation as keyof Client] as (a: unknown) => Promise<unknown>;
    return JSON.stringify(await call(args ?? {}));
  } catch (error) {
    if (error instanceof ApiError)
      return JSON.stringify({ status: error.status, error: error.code });
    return JSON.stringify({ status: 400, error: "bad_input" });
  }
}

/** One question, answered by Claude through code that calls the API; returns its final text. */
export async function ask(
  anthropic: Anthropic,
  client: Client,
  question: string,
  options: { maxTurns?: number } = {},
): Promise<{ text: string; toolCalls: number }> {
  const system = guidePrompt();
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: question }];
  let container: string | undefined;
  let toolCalls = 0;
  for (let turn = 0; turn < (options.maxTurns ?? 20); turn++) {
    const message = await anthropic.beta.messages
      .stream({
        model: MODEL,
        max_tokens: 16_000,
        system,
        messages,
        tools: TOOLS,
        // A refusal by the model is retried on the fallback Anthropic routes it to.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        ...(container ? { container } : {}),
      })
      .finalMessage();
    if (message.stop_reason === "refusal") throw new Error("the model declined the request");
    container = message.container?.id ?? container;
    messages.push({ role: "assistant", content: message.content });
    if (message.stop_reason === "pause_turn") continue;
    const calls = message.content.filter(
      (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use" && b.name === "axiomrivet",
    );
    if (message.stop_reason !== "tool_use" || calls.length === 0)
      return {
        text: message.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
          .map((b) => b.text)
          .join("\n"),
        toolCalls,
      };
    toolCalls += calls.length;
    messages.push({
      role: "user",
      content: await Promise.all(
        calls.map(async (c) => ({
          type: "tool_result" as const,
          tool_use_id: c.id,
          content: await runTool(client, c.input),
        })),
      ),
    });
  }
  throw new Error("too many turns");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { AXR_API_URL, AXR_TOKEN } = process.env;
  if (!AXR_API_URL || !AXR_TOKEN) throw new Error("set AXR_API_URL and AXR_TOKEN");
  const answer = await ask(
    new Anthropic(),
    axiomrivet({ baseUrl: AXR_API_URL, token: AXR_TOKEN }),
    process.argv.slice(2).join(" ") || "List my projects.",
  );
  console.log(answer.text);
}
