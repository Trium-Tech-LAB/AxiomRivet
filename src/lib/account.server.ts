import type { SupabaseClient } from "@supabase/supabase-js";
import type { SecondFactorErrorCode } from "./auth";
import type { Database } from "./database.types";
import { sha256 } from "./mail.server";

type Db = SupabaseClient<Database>;

/**
 * Verifies a TOTP code against a factor of the signed-in account. The code is claimed in the
 * database first: Auth would accept it again within its window.
 */
export async function verifyCode(
  supabase: Db,
  factorId: string,
  code: string,
): Promise<SecondFactorErrorCode | null> {
  const claimed = await supabase.rpc("claim_totp_code", { p_factor_id: factorId, p_code: code });
  if (claimed.error?.code === "AR020") return "tooManyAttempts";
  if (claimed.error) return "invalidCode";
  if (!claimed.data) return "codeUsed";
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  return error ? "invalidCode" : null;
}

/**
 * Signs in from an invitation link (R31). The token proves the address: an address without an
 * account gets one with this password; an address with an account signs in with its own. Nothing
 * is granted here: accept_invitation does it, once the second factor is passed.
 */
export async function openInvitationWith(
  supabase: Db,
  service: Db,
  input: { token: string; password: string },
): Promise<{ error: "invitationInvalid" | "passwordRefused" | "passwordWrong" | null }> {
  const { data: invitation } = await service
    .from("invitation")
    .select("email")
    .eq("token_hash", sha256(input.token))
    .is("accepted_at", null)
    .is("withdrawn_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (!invitation) return { error: "invitationInvalid" };
  const created = await service.auth.admin.createUser({
    email: invitation.email,
    password: input.password,
    email_confirm: true,
  });
  if (created.error && created.error.code !== "email_exists") return { error: "passwordRefused" };
  const { error } = await supabase.auth.signInWithPassword({
    email: invitation.email,
    password: input.password,
  });
  return { error: error ? "passwordWrong" : null };
}

/**
 * Whether the browser's session was opened by an e-mailed link (Auth records it as `otp`) and
 * not by a password: the only session an already used link may go on with.
 */
export async function openedByLink(supabase: Db): Promise<boolean> {
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const methods =
    data?.currentAuthenticationMethods.map((m) => (typeof m === "string" ? m : m.method)) ?? [];
  return methods.includes("otp") && !methods.includes("password");
}

export type ResetErrorCode =
  | "linkInvalid"
  | "codeRequired"
  | SecondFactorErrorCode
  | "passwordRefused";

/**
 * Sets a new password from a reset link. An account with a second factor passes it before the
 * password changes, so a reset never stands in for the second factor (R31): a mailbox alone
 * changes nothing, and the session it opens stays at aal1 until the code is verified.
 */
export async function resetPasswordWith(
  supabase: Db,
  input: { tokenHash: string; password: string; code?: string },
): Promise<{ error: ResetErrorCode | null }> {
  const verified = await supabase.auth.verifyOtp({
    token_hash: input.tokenHash,
    type: "recovery",
  });
  // The token is used once: an earlier attempt in this browser used it, then its code failed. Only
  // a session opened by such a link goes on, never one signed in with a password (review S2).
  if (verified.error && !(await openedByLink(supabase))) return { error: "linkInvalid" };
  const factors = await supabase.auth.mfa.listFactors();
  if (factors.error) return { error: "linkInvalid" };
  const factor = factors.data.totp[0];
  if (factor) {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel !== "aal2") {
      if (!input.code) return { error: "codeRequired" };
      const refused = await verifyCode(supabase, factor.id, input.code);
      if (refused) return { error: refused };
    }
  }
  const { error } = await supabase.auth.updateUser({ password: input.password });
  return { error: error ? "passwordRefused" : null };
}
