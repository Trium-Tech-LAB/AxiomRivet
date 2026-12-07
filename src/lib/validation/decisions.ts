import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";

/**
 * The validation status of every rule and model-based feature the deployment runs now
 * (ROADMAP, continuous improvement), and the form a validator records a decision with. The
 * database writes `validated` only for an account holding the validator role, with a scope and a
 * basis, and a fire safety subject only for a validator granted fire safety: the screen hides the
 * form from those it would refuse, it decides nothing.
 */
export const getValidations = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase, user } = await requireUser();
  const [subjects, grant, external] = await Promise.all([
    supabase
      .from("current_validation")
      .select("kind, key, version, fire_safety, status, decider_name, scope, basis, decided_at")
      .eq("enabled", true)
      .order("kind", { ascending: false })
      .order("key")
      .order("version"),
    // Own rows only (validator_grant_select): the latest says whether the role is held.
    supabase
      .from("validator_grant")
      .select("action, fire_safety")
      .eq("user_id", user.id)
      .order("seq", { ascending: false })
      .limit(1),
    supabase.rpc("is_external_account"),
  ]);
  for (const r of [subjects, grant, external]) if (r.error) throw new Error(r.error.message);
  // D7: an external account reads no decision.
  if (external.data) return { ok: false as const };
  const held = grant.data?.[0]?.action === "grant" ? grant.data[0] : null;
  return {
    ok: true as const,
    validator: held ? { fireSafety: held.fire_safety } : null,
    subjects: (subjects.data ?? []).map((s) => ({
      kind: s.kind as "rule" | "feature",
      key: s.key as string,
      version: s.version as number,
      fireSafety: s.fire_safety as boolean,
      status: s.status as "not_validated" | "validated" | "withdrawn",
      deciderName: s.decider_name,
      scope: s.scope,
      basis: s.basis,
      decidedAt: s.decided_at,
    })),
  };
});

export type ValidationRefusal = "forbidden" | "scopeAndBasis" | "failed";

export const decideValidationFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      kind: z.enum(["rule", "feature"]),
      key: z.string().regex(/^[a-z][a-z0-9_]{1,62}$/),
      version: z.number().int().positive(),
      status: z.enum(["not_validated", "validated", "withdrawn"]),
      scope: z.string().trim().max(4000),
      basis: z.string().trim().max(4000),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("decide_validation", {
      p_kind: data.kind,
      p_key: data.key,
      p_version: data.version,
      p_status: data.status,
      p_scope: data.scope,
      p_basis: data.basis,
    });
    if (!error) return { ok: true as const };
    const refusal: ValidationRefusal =
      error.code === "42501" ? "forbidden" : error.code === "23514" ? "scopeAndBasis" : "failed";
    return { ok: false as const, error: refusal };
  });
