// Model bench: models x reasoning effort on the three tasks that call a model, through OpenRouter,
// on fabricated inputs only. See evals/MODELS.md.
// Usage: pnpm bench:models --rescore run.json...   scores saved answers again, no call
//        pnpm bench:models [--dry-run] [--models a,b] [--tasks a,b] [--runs n] [--max-usd x]
//        [--out file.json]
// Needs LLM_BASE_URL (OpenRouter) and LLM_API_KEY, as in .env.local. Every call carries the
// OpenRouter data policy (zero retention, no collection) of src/lib/llm.ts.
import { readFileSync, writeFileSync } from "node:fs";
import {
  LlmError,
  loadLocalEnv,
  type ModelClient,
  OpenAiCompatibleModel,
  type ReasoningEffort,
} from "../src/lib/llm.ts";
import { BENCH_CASES, type BenchCase, TASKS } from "./lib/model-bench/cases.ts";

/** The shortlist (maintainer, 2026-12-04) and the efforts each model accepts on OpenRouter. */
export const CANDIDATES: { model: string; efforts: ReasoningEffort[] }[] = [
  { model: "deepseek/deepseek-v4.1-flash", efforts: ["none", "low", "high"] },
  { model: "mistralai/mistral-small-2603", efforts: ["none", "high"] },
  { model: "anthropic/claude-haiku-5.5", efforts: ["none", "low", "medium"] },
  { model: "deepseek/deepseek-v4-pro", efforts: ["none", "high"] },
];

/** Output tokens assumed per call for the estimate, reasoning included: deliberately high. */
const OUTPUT_GUESS: Record<ReasoningEffort, number> = {
  none: 500,
  low: 2000,
  medium: 4000,
  high: 6000,
};

type Result = {
  task: string;
  case: string;
  model: string;
  effort: ReasoningEffort;
  run: number;
  verdict: string | null;
  ms: number;
  costUsd: number;
  reasoningTokens: number;
  answer?: unknown;
};

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : process.argv[i + 1];
};

async function prices(): Promise<Map<string, { in: number; out: number }>> {
  const response = await fetch("https://openrouter.ai/api/v1/models");
  const { data } = (await response.json()) as {
    data: { id: string; pricing: { prompt: string; completion: string } }[];
  };
  return new Map(
    data.map((m) => [m.id, { in: Number(m.pricing.prompt), out: Number(m.pricing.completion) }]),
  );
}

/** Calls the task's method; the wrapper reads the cost and reasoning tokens OpenRouter reports. */
async function runCase(
  c: BenchCase,
  model: string,
  effort: ReasoningEffort,
  baseUrl: string,
  key: string,
) {
  const usage = { costUsd: 0, reasoningTokens: 0 };
  const metered: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    const body = (await response
      .clone()
      .json()
      .catch(() => null)) as {
      usage?: { cost?: number; completion_tokens_details?: { reasoning_tokens?: number } };
    } | null;
    usage.costUsd += body?.usage?.cost ?? 0;
    usage.reasoningTokens += body?.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
    return response;
  };
  const client: ModelClient = new OpenAiCompatibleModel(model, baseUrl, key, metered, undefined, {
    [c.task]: effort,
  });
  const started = performance.now();
  let verdict: string | null;
  let answer: unknown;
  try {
    answer =
      c.task === "classification"
        ? await client.classifyPiece(c.prompt)
        : c.task === "requirement"
          ? await client.proposeRequirement(c.prompt, {} as never)
          : await client.assess(c.prompt, [], "");
    verdict = c.score(answer);
  } catch (error) {
    if (!(error instanceof LlmError)) throw error;
    verdict = `unusable output (${error.message})`;
  }
  return { verdict, answer, ms: performance.now() - started, ...usage };
}

function report(results: Result[], configs: { model: string; effort: ReasoningEffort }[]) {
  for (const task of TASKS) {
    const rows = configs.flatMap(({ model, effort }) => {
      const rs = results.filter((r) => r.task === task && r.model === model && r.effort === effort);
      if (rs.length === 0) return [];
      const ms = rs.map((r) => r.ms).sort((a, b) => a - b);
      const median = ms[Math.floor(ms.length / 2)] ?? 0;
      const cost = rs.reduce((s, r) => s + r.costUsd, 0);
      const reasoning = rs.reduce((s, r) => s + r.reasoningTokens, 0);
      return [
        `| ${model} | ${effort} | ${rs.filter((r) => !r.verdict).length}/${rs.length} | ${(median / 1000).toFixed(1)} | ${((100 * cost) / rs.length).toFixed(3)} | ${Math.round(reasoning / rs.length)} |`,
      ];
    });
    if (rows.length === 0) continue;
    console.log(`\n## ${task}\n`);
    console.log(
      "| model | effort | right | median s | cost $ / 100 calls | reasoning tokens / call |",
    );
    console.log("|---|---|---|---|---|---|");
    for (const row of rows) console.log(row);
  }
}

const ALL_CONFIGS = CANDIDATES.flatMap((c) =>
  c.efforts.map((effort) => ({ model: c.model, effort })),
);

/** Scores saved answers with the current scoring; answers that failed to parse keep their verdict. */
function rescore(files: string[]): number {
  const results = files.flatMap((f) => JSON.parse(readFileSync(f, "utf8")) as Result[]);
  for (const r of results) {
    const c = BENCH_CASES.find((x) => x.task === r.task && x.id === r.case);
    if (c && r.answer !== undefined) r.verdict = c.score(r.answer);
  }
  report(results, ALL_CONFIGS);
  return 0;
}

async function main(): Promise<number> {
  const rescoreAt = process.argv.indexOf("--rescore");
  if (rescoreAt >= 0) return rescore(process.argv.slice(rescoreAt + 1));
  loadLocalEnv();
  const baseUrl = process.env.LLM_BASE_URL ?? "";
  const key = process.env.LLM_API_KEY ?? "";
  if (URL.parse(baseUrl)?.hostname !== "openrouter.ai" || !key) {
    console.error("LLM_BASE_URL must be OpenRouter, with LLM_API_KEY set.");
    return 2;
  }
  const only = arg("models")?.split(",");
  const tasks = arg("tasks")?.split(",");
  const cases = BENCH_CASES.filter((c) => !tasks || tasks.includes(c.task));
  const runs = Number(arg("runs") ?? 1);
  const maxUsd = Number(arg("max-usd") ?? 1.5);
  const configs = ALL_CONFIGS.filter((c) => !only || only.includes(c.model));

  const price = await prices();
  let estimate = 0;
  for (const { model, effort } of configs) {
    const p = price.get(model);
    if (!p) throw new Error(`${model} is not listed by OpenRouter`);
    for (const c of cases) {
      const inputTokens = (c.prompt.system.length + c.prompt.user.length + 1500) / 3;
      estimate += runs * (inputTokens * p.in + OUTPUT_GUESS[effort] * p.out);
    }
  }
  const calls = configs.length * cases.length * runs;
  console.log(`${calls} calls, estimated at most $${estimate.toFixed(3)} (cap $${maxUsd})`);
  if (process.argv.includes("--dry-run")) return 0;
  if (estimate > maxUsd) {
    console.error("The estimate exceeds the cap: nothing is called.");
    return 1;
  }

  const jobs = configs
    .flatMap(({ model, effort }) =>
      Array.from({ length: runs }, (_, run) => cases.map((c) => ({ c, model, effort, run }))),
    )
    .flat();
  const results: Result[] = [];
  let spent = 0;
  let next = 0;
  // A few calls at a time; the run stops taking jobs once the measured cost reaches the cap.
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < jobs.length && spent < maxUsd) {
        const job = jobs[next++];
        if (!job) break;
        const r = await runCase(job.c, job.model, job.effort, baseUrl, key);
        spent += r.costUsd;
        results.push({
          task: job.c.task,
          case: job.c.id,
          model: job.model,
          effort: job.effort,
          run: job.run,
          ...r,
        });
        process.stdout.write(r.verdict ? "x" : ".");
      }
    }),
  );
  console.log(`\n${results.length}/${jobs.length} calls made, $${spent.toFixed(4)} spent`);

  report(results, configs);
  const out = arg("out");
  if (out) writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`);
  return 0;
}

process.exitCode = await main();
