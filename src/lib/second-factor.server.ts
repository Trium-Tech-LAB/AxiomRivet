import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { serviceClient } from "./service.server";

const CACHE_MS = 5_000;
let cached: { required: boolean; at: number } | undefined;

/**
 * Whether this deployment requires the second factor (R2): the operator's setting in the
 * database (`axr second-factor`, docs/DEPLOY.md), true without one and true when it cannot be
 * read. Kept a few seconds in this process; the database applies a change at once, so for those
 * seconds the application can only route a person to a screen the database already agrees with
 * or refuse what the database would refuse.
 */
export async function secondFactorRequired(
  service?: SupabaseClient<Database>,
  now = Date.now(),
): Promise<boolean> {
  if (cached && now - cached.at < CACHE_MS) return cached.required;
  const { data, error } = await (service ?? serviceClient()).rpc("second_factor_required");
  const required = error || typeof data !== "boolean" ? true : data;
  cached = { required, at: now };
  return required;
}

/** Whether a session may go past the second-factor screen: at `aal2`, or the factor is off. */
export async function passedSecondFactor(supabase: SupabaseClient<Database>): Promise<boolean> {
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return aal?.currentLevel === "aal2" || !(await secondFactorRequired());
}
