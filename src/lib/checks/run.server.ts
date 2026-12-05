import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import {
  type EngineOutcome,
  type EngineRequest,
  EngineUnavailable,
  type RuleId,
  runEngine,
} from "./engine.server";
import { checkWithLean, type LeanResult, leanInputFor } from "./lean.server";
import { engineRuleOf, parseInputName } from "./rules";

type Client = SupabaseClient<Database>;

export type Snapshot = {
  check_id: string;
  rule: RuleId;
  requirement: {
    /** Null on a class requirement, which is unquantified. */
    comparator: "le" | "lt" | "ge" | "gt" | null;
    threshold: string | null;
    unit: string | null;
    /** In the threshold's unit; absent from versions validated before step 31 (zero). */
    tolerance?: string;
    /** A class requirement: the required label and the validated scale of each component. */
    class?: { required: string[]; scales: string[][] };
  };
  /** A value with its unit, or a label (a component of a stated class). */
  inputs: { id: string; name: string; value?: string; unit?: string; label?: string }[];
};

/** What the run gives, before it is stored: the state shown never claims more than was proved. */
export type CheckOutcome = {
  state: "satisfied" | "violated" | "not_verifiable" | "not_checked";
  reason: string | null;
  assurance: "calculation" | "formal_proof" | null;
  engine: EngineOutcome | null;
  proof: LeanResult | null;
};

/**
 * The engine's request for a snapshot. A smoke control rule runs its generic engine rule. A class
 * requirement gives the required class and its scales, validated by the person who validated
 * that requirement version (`scales_validated`), and the stated class is read from the label
 * inputs in item order.
 */
export function engineRequest(snapshot: Snapshot): EngineRequest {
  const { requirement } = snapshot;
  const labels = snapshot.inputs
    .filter((i) => i.label !== undefined)
    .sort((a, b) => (parseInputName(a.name).item ?? 0) - (parseInputName(b.name).item ?? 0));
  // The components must be items 1 to n: a rejected item in the middle would shift the next one
  // onto the wrong scale (expert review). An empty class is refused by the engine (not verifiable).
  const numbered = labels.every((i, n) => parseInputName(i.name).item === n + 1);
  const unit = requirement.unit ?? "";
  return {
    rule: engineRuleOf(snapshot.rule),
    inputs: Object.fromEntries(
      snapshot.inputs
        .filter((i) => i.label === undefined)
        .map((i) => [i.name, { value: i.value ?? "", unit: i.unit ?? "" }]),
    ),
    requirement: {
      comparator: requirement.comparator ?? "ge",
      ...(requirement.threshold !== null && {
        threshold: { value: requirement.threshold, unit },
      }),
      ...(requirement.tolerance && { tolerance: { value: requirement.tolerance, unit } }),
      ...(requirement.class && {
        required_class: requirement.class.required,
        scales: requirement.class.scales,
        scales_validated: true,
      }),
    },
    ...(requirement.class && {
      stated_class: numbered ? labels.map((i) => i.label ?? "") : [],
    }),
  };
}

/**
 * Combines the engine and Lean. Every rule supports the formal check, so a proof is required: a
 * computed state is shown only when Lean proved (satisfied) or refuted (violated) the same thing;
 * otherwise the check is not_verifiable with the reason, and the engine's value stays stored.
 */
export function combine(engine: EngineOutcome, proof: LeanResult | null): CheckOutcome {
  if (engine.state === "not_verifiable")
    return {
      state: "not_verifiable",
      reason: engine.reason,
      assurance: "calculation",
      engine,
      proof,
    };
  const expected = engine.state === "satisfied" ? "proved" : "refuted";
  if (proof?.status === expected)
    return { state: engine.state, reason: null, assurance: "formal_proof", engine, proof };
  const reason =
    !proof || proof.status === "proof_unavailable"
      ? "proof_unavailable"
      : proof.status === "rejected"
        ? "proof_rejected"
        : "proof_disagrees";
  return { state: "not_verifiable", reason, assurance: "calculation", engine, proof };
}

/** Runs the engine then Lean on a snapshot. Never throws for an unavailable engine. */
export async function evaluateSnapshot(snapshot: Snapshot): Promise<CheckOutcome> {
  const request = engineRequest(snapshot);
  let engine: EngineOutcome;
  try {
    engine = await runEngine(request);
  } catch (error) {
    if (!(error instanceof EngineUnavailable)) throw error;
    return {
      state: "not_checked",
      reason: error.reason,
      assurance: null,
      engine: null,
      proof: null,
    };
  }
  const input = leanInputFor(request, engine);
  return combine(engine, input ? await checkWithLean(input) : null);
}

/**
 * Runs one check: the snapshot is read with the user's rights (refused when a value or the
 * requirement is not validated), the result is written by the server's own client, which the
 * database lets record results; the database recomputes the snapshot and refuses a stale one.
 */
export async function runCheck(
  user: Client,
  service: Client,
  userId: string,
  checkId: string,
  evaluate: (snapshot: Snapshot) => Promise<CheckOutcome> = evaluateSnapshot,
) {
  const prepared = await user.rpc("prepare_check_run", { p_check_id: checkId });
  if (prepared.error)
    return { ok: false as const, code: prepared.error.code ?? "", message: prepared.error.message };
  const { snapshot, digest } = prepared.data as { snapshot: Snapshot; digest: string };
  const outcome = await evaluate(snapshot);
  const value = outcome.engine?.value ?? null;
  const proof = outcome.proof
    ? {
        status: outcome.proof.status,
        reason: outcome.proof.reason,
        toolchain: outcome.proof.toolchain,
        statement: outcome.proof.statement,
        data: outcome.proof.data,
        output: outcome.proof.output.slice(0, 20_000),
        digests: outcome.proof.digests,
        axioms: outcome.proof.axioms,
        duration_ms: outcome.proof.durationMs,
      }
    : null;
  // Nulls are valid arguments: the generated types only know the non-null form.
  const recorded = await service.rpc("record_check_result", {
    p_actor_id: userId,
    p_check_id: checkId,
    p_snapshot_digest: digest,
    p_state: outcome.state,
    p_reason: (outcome.reason ?? null) as never,
    p_assurance: (outcome.assurance ?? null) as never,
    p_rule_version: (outcome.engine?.rule_version ?? null) as never,
    p_value_num: (value?.num ?? null) as never,
    p_value_den: (value?.den ?? null) as never,
    p_value_decimal: (value?.decimal ?? null) as never,
    p_unit: (value?.unit ?? null) as never,
    p_certificate: (outcome.engine?.certificate ?? null) as never,
    p_engine_output: (outcome.engine ?? null) as never,
    p_proof: (proof ?? null) as never,
  });
  if (recorded.error)
    return { ok: false as const, code: recorded.error.code ?? "", message: recorded.error.message };
  return { ok: true as const, resultId: recorded.data as string, outcome };
}
