import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { runSandboxed } from "./sandbox.server";

/** The compiled rule engine (`pnpm engine:build`); ENGINE_BIN overrides it. */
export const engineBinary = () =>
  process.env.ENGINE_BIN ?? resolve("engine/target/release/axiomrivet-engine");

export const ENGINE_TIMEOUT_MS = 5000;
const MAX_OUTPUT_BYTES = 64 * 1024;

export const RULES = ["duct_air_velocity_max", "pipe_water_velocity_max", "threshold"] as const;
export type RuleId = (typeof RULES)[number];

/** The inputs each rule reads, by name (engine/src/lib.rs is authoritative). */
export const RULE_INPUTS: Record<RuleId, readonly string[]> = {
  duct_air_velocity_max: ["flow", "area"],
  pipe_water_velocity_max: ["flow", "diameter"],
  threshold: ["value"],
};

const quantity = z.object({ value: z.string(), unit: z.string() });
export type EngineRequest = {
  rule: RuleId;
  inputs: Record<string, z.infer<typeof quantity> | null>;
  requirement: { comparator: "le" | "lt" | "ge" | "gt"; threshold: z.infer<typeof quantity> };
};

const value = z.object({ num: z.string(), den: z.string(), decimal: z.string(), unit: z.string() });
export const engineOutcomeSchema = z.object({
  rule: z.enum(RULES),
  rule_version: z.number().int().positive(),
  state: z.enum(["satisfied", "violated", "not_verifiable"]),
  reason: z.string().nullable(),
  value: value.nullable(),
  bound: value.nullable(),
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

/** The engine could not give a result: missing binary, timeout, crash or unreadable output. */
export class EngineUnavailable extends Error {}

/** Calls the engine as a child process with a time limit, no network and an empty environment. */
export async function runEngine(request: EngineRequest): Promise<EngineOutcome> {
  const binary = engineBinary();
  if (!existsSync(binary)) throw new EngineUnavailable("engine binary not built");
  const run = await runSandboxed(binary, [], {
    input: JSON.stringify(request),
    timeoutMs: ENGINE_TIMEOUT_MS,
    maxOutputBytes: MAX_OUTPUT_BYTES,
    env: {},
    writable: [],
  });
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
