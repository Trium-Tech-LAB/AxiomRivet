import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { ENGINE_RULES, type EngineRuleId } from "./rules";
import { runSandboxed, SANDBOX, type Sandbox, sandboxProblem } from "./sandbox.server";

export { ENGINE_RULES, type EngineRuleId, RULES, type RuleId } from "./rules";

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
  rule: EngineRuleId;
  inputs: Record<string, z.infer<typeof quantity> | null>;
  requirement: {
    comparator: "le" | "lt" | "ge" | "gt";
    /** Every rule but `classification_match` takes one. */
    threshold?: z.infer<typeof quantity>;
    /** Absent means zero. */
    tolerance?: z.infer<typeof quantity>;
    /** `classification_match`: the required class, one label per component. */
    required_class?: string[];
    /** `classification_match`: each component's labels, from lowest to highest. */
    scales?: string[][];
    /** `classification_match`: true once a person validated every scale. */
    scales_validated?: boolean;
  };
  /** `classification_match`: the stated class, one label per component. */
  stated_class?: string[];
};

const value = z.object({ num: z.string(), den: z.string(), decimal: z.string(), unit: z.string() });
export const engineOutcomeSchema = z.object({
  rule: z.enum(ENGINE_RULES),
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
  /** The value a consistency rule recomputed from the note's own inputs. */
  computed: value.nullable().optional(),
  /** `classification_match`: stated and required rank of each component. */
  ranks: z
    .array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]))
    .nullable()
    .optional(),
  /** R25b: the brackets of powers of ten the result rests on, as [numerator, denominator]. */
  witnesses: z
    .array(z.tuple([z.string().regex(/^\d+$/), z.string().regex(/^[1-9]\d*$/)]))
    .max(1000)
    .optional(),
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
      // The engine reads nothing but its own binary (and the system's libraries).
      readable: [binary],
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
