import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { RULES, type RuleId } from "./rules";
import { runSandboxed, SANDBOX, type Sandbox, sandboxProblem } from "./sandbox.server";

export { RULE_INPUTS, RULES, type RuleId } from "./rules";

/** The compiled rule engine (`pnpm engine:build`); ENGINE_BIN overrides it. */
export const engineBinary = () =>
  process.env.ENGINE_BIN ?? resolve("engine/target/release/axiomrivet-engine");

export const ENGINE_TIMEOUT_MS = 5000;
const MAX_OUTPUT_BYTES = 64 * 1024;
/** Per-run bounds of the engine on Linux, far above what one rule needs. */
const ENGINE_MEMORY_MB = 512;
const ENGINE_PROCESSES = 16;

const quantity = z.object({ value: z.string(), unit: z.string() });
export type EngineRequest = {
  rule: RuleId;
  inputs: Record<string, z.infer<typeof quantity> | null>;
  requirement: {
    comparator: "le" | "lt" | "ge" | "gt";
    threshold: z.infer<typeof quantity>;
    /** Absent means zero. */
    tolerance?: z.infer<typeof quantity>;
  };
};

const value = z.object({ num: z.string(), den: z.string(), decimal: z.string(), unit: z.string() });
export const engineOutcomeSchema = z.object({
  rule: z.enum(RULES),
  rule_version: z.number().int().positive(),
  state: z.enum(["satisfied", "violated", "not_verifiable"]),
  reason: z.string().nullable(),
  value: value.nullable(),
  bound: value.nullable(),
  tolerance: value.nullable(),
  effective_bound: value.nullable(),
  interval: z.tuple([value, value]).nullable(),
  pi_bound: z.object({ low: z.string(), high: z.string() }).nullable(),
  certificate: z
    .object({
      comparator: z.enum(["le", "lt", "ge", "gt"]),
      lhs: z.string().regex(/^\d+$/),
      rhs: z.string().regex(/^\d+$/),
    })
    .nullable(),
});
export type EngineOutcome = z.infer<typeof engineOutcomeSchema>;

/**
 * The engine could not give a result: no sandbox, missing binary, timeout, crash or unreadable
 * output. `reason` is what the check records.
 */
export class EngineUnavailable extends Error {
  constructor(
    message: string,
    readonly reason: "engine_unavailable" | "sandbox_unavailable" = "engine_unavailable",
  ) {
    super(message);
  }
}

/**
 * Calls the engine as a child process with a time limit, no network and an empty environment.
 * Without a working sandbox the engine is not run.
 */
export async function runEngine(
  request: EngineRequest,
  sandbox: Sandbox | null = SANDBOX,
): Promise<EngineOutcome> {
  const problem = await sandboxProblem(sandbox);
  if (problem) throw new EngineUnavailable(problem, "sandbox_unavailable");
  const binary = engineBinary();
  if (!existsSync(binary)) throw new EngineUnavailable("engine binary not built");
  const run = await runSandboxed(
    binary,
    [],
    {
      input: JSON.stringify(request),
      timeoutMs: ENGINE_TIMEOUT_MS,
      maxOutputBytes: MAX_OUTPUT_BYTES,
      env: {},
      writable: [],
      memoryMb: ENGINE_MEMORY_MB,
      processes: ENGINE_PROCESSES,
    },
    sandbox,
  );
  if (run.timedOut) throw new EngineUnavailable("engine timed out");
  if (run.code !== 0 || run.truncated) throw new EngineUnavailable(`engine failed (${run.code})`);
  let json: unknown;
  try {
    json = JSON.parse(run.stdout);
  } catch {
    throw new EngineUnavailable("engine output is not JSON");
  }
  const parsed = engineOutcomeSchema.safeParse(json);
  if (!parsed.success) throw new EngineUnavailable("engine output does not match its schema");
  return parsed.data;
}
