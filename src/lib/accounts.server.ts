import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

type Db = SupabaseClient<Database>;
export type AccountAction = Database["public"]["Enums"]["account_action_kind"];

/**
 * Disables an account or resets its second factor. With the administrator's own session, the
 * database checks that they are a deployment administrator at `aal2`, records the action in the
 * audit chain and ends the account's sessions; only then does the service role change Auth.
 */
export async function actOnAccountAs(
  user: Db,
  service: Db,
  userId: string,
  action: AccountAction,
): Promise<{ ok: boolean }> {
  const recorded = await user.rpc("record_account_action", {
    p_user_id: userId,
    p_action: action,
  });
  if (recorded.error) return { ok: false };
  const admin = service.auth.admin;
  if (action === "disable") {
    // About a hundred years: Auth has no permanent ban.
    const { error } = await admin.updateUserById(userId, { ban_duration: "876000h" });
    return { ok: !error };
  }
  const factors = await admin.mfa.listFactors({ userId });
  if (factors.error) return { ok: false };
  for (const factor of factors.data.factors) {
    const { error } = await admin.mfa.deleteFactor({ id: factor.id, userId });
    if (error) return { ok: false };
  }
  // A reset link or a sign-in code sent before holds the account's recovery token: a new one,
  // issued and never sent, voids it, so no mailbox sets the password of the account now without
  // a factor (review S4, also through a copied invitation link's page).
  const account = await admin.getUserById(userId);
  if (account.error || !account.data.user.email) return { ok: false };
  const voided = await admin.generateLink({ type: "recovery", email: account.data.user.email });
  return { ok: !voided.error };
}
