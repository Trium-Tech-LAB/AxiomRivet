import type { SupabaseClient } from "@supabase/supabase-js";
import type { SecondFactorErrorCode } from "./auth";
import { challengeAndVerify } from "./challenge.server";
import type { Database } from "./database.types";
import { sha256 } from "./mail.server";
import { claimPasswordAttempt } from "./password-attempts.server";
import { secondFactorRequired } from "./second-factor.server";
import { claimAttempt, claimCodeAttempt, codeAddress, codeUsed } from "./sign-in-code.server";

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
  const error = await challengeAndVerify(supabase, factorId, code);
  return error ? "invalidCode" : null;
}

/**
 * Signs in from an invitation link (R31). An address without an account gets one with this
 * password; an address with an account signs in with its own. Nothing is granted here:
 * accept_invitation does it, once the second factor is passed. The token proves the address only
 * when the link went to the mailbox alone: an account opened from a link the inviter could copy
 * is marked `opened_from_copied_link` (review M2), shown on the Accounts screen, and joins another
 * project only by accepting an invitation there (add_party_member, project_member_rules).
 */
export async function openInvitationWith(
  supabase: Db,
  service: Db,
  input: { token: string; password: string; client?: string | null },
): Promise<{
  error: "invitationInvalid" | "passwordRefused" | "passwordWrong" | "passwordTryLater" | null;
}> {
  const { data: invitation } = await service
    .from("invitation")
    .select("email, link_mailed_at")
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
    ...(invitation.link_mailed_at ? {} : { app_metadata: { opened_from_copied_link: true } }),
  });
  if (created.error && created.error.code !== "email_exists") return { error: "passwordRefused" };
  // An address with an account signs in with its own password: on the same budget of wrong
  // passwords as the sign-in page (review F10).
  const signedIn = await signInWithPasswordWith(
    supabase,
    { email: invitation.email, password: input.password },
    input.client ?? null,
  );
  if (signedIn.error === "passwordTryLater") return { error: "passwordTryLater" };
  return { error: signedIn.error ? "passwordWrong" : null };
}

/**
 * Signs in with a password, each attempt claimed first on the budget of wrong passwords of the
 * address and of the client (password-attempts.server.ts, review F10); a right one gives its claim
 * back. Past the budget, Auth is not asked and the answer is the same for every address.
 */
export async function signInWithPasswordWith(
  supabase: Db,
  input: { email: string; password: string },
  client: string | null,
): Promise<{ error: "invalidCredentials" | "passwordTryLater" | null }> {
  const claim = claimPasswordAttempt(input.email, client);
  if (!claim) return { error: "passwordTryLater" };
  const { error } = await supabase.auth.signInWithPassword(input);
  if (error) return { error: "invalidCredentials" };
  claim.release();
  return { error: null };
}

/**
 * Opens the first account of a new server from its setup link, and makes it the deployment
 * administrator (claim_setup_link). The link is checked before any account is created. An attempt
 * cut short after that is finished by submitting again: the address then signs in.
 */
export async function openSetupWith(
  supabase: Db,
  service: Db,
  input: { token: string; email: string; password: string },
): Promise<{ error: "setupInvalid" | "passwordRefused" | "passwordWrong" | null }> {
  const { email, password } = input;
  const open = await service.rpc("setup_link_open", { p_token: input.token });
  if (open.error) throw open.error;
  if (!open.data) return { error: "setupInvalid" };
  const created = await service.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error?.code === "weak_password") return { error: "passwordRefused" };
  if (created.error && created.error.code !== "email_exists") throw created.error;
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { error: "passwordWrong" };
  const claimed = await service.rpc("claim_setup_link", {
    p_token: input.token,
    p_user_id: data.user.id,
  });
  if (claimed.error) throw claimed.error;
  return { error: claimed.data ? null : "setupInvalid" };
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
  | "tryLater"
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
  const verified = await verifyLink(supabase, input.tokenHash, "recovery");
  if (verified.error === "budget") return { error: "tryLater" };
  // The token is used once: an earlier attempt in this browser used it, then its code failed. Only
  // a session opened by such a link goes on, never one signed in with a password (review S2).
  if (verified.error && !(await openedByLink(supabase))) return { error: "linkInvalid" };
  const factors = await supabase.auth.mfa.listFactors();
  if (factors.error) return { error: "linkInvalid" };
  const factor = factors.data.totp[0];
  // An administrator may have reset the factor since the link was sent: where the factor is
  // required, a mailbox alone never sets the password of an account without one (review S4).
  if (!factor && (await secondFactorRequired())) {
    await supabase.auth.signOut({ scope: "local" });
    return { error: "linkInvalid" };
  }
  // Asked even with the second factor off: Auth changes the password of an account with a factor
  // only at aal2 (review S3).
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

export type SignInCodeErrorCode = "codeInvalid" | "tryLater";

/**
 * Verifies a link's token with Auth, on the server's budget of attempts (sign-in-code.server.ts):
 * Auth derives the token from the address and a short code, so it must not be guessed without
 * limit (review M1). A link that Auth accepts gives its claim back.
 */
export async function verifyLink(
  supabase: Db,
  tokenHash: string,
  type: "invite" | "recovery",
): Promise<{ error: "budget" | "invalid" | null }> {
  const claim = claimAttempt();
  if (!claim) return { error: "budget" };
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
  if (error) return { error: "invalid" };
  claim.release();
  return { error: null };
}

/**
 * Signs in with a code e-mailed by sendSignInCode. The session it opens is at `aal1`, like a
 * password's: the second factor follows where the deployment requires it. Every refusal reads the
 * same and takes the same path, whether the address has an account, the code is wrong, expired or
 * tried too often (review S5).
 */
export async function verifySignInCodeWith(
  supabase: Db,
  input: { email: string; code: string },
): Promise<{ error: SignInCodeErrorCode | null }> {
  const address = codeAddress(input.email);
  // Claimed before Auth is asked, so concurrent attempts each count (review M2).
  const claim = claimCodeAttempt(address);
  if (claim === "budget") return { error: "tryLater" };
  if (!claim) return { error: "codeInvalid" };
  const { error } = await supabase.auth.verifyOtp({
    email: address,
    token: input.code,
    type: "email",
  });
  if (error) return { error: "codeInvalid" };
  claim.release();
  codeUsed(address);
  if (await secondFactorRequired()) {
    // The factor may have been reset by an administrator since the code was sent: a mailbox
    // alone then never enrols a new one (review S4). A local sign-out removes the session first.
    const factors = await supabase.auth.mfa.listFactors();
    if (factors.error || factors.data.totp.length === 0) {
      await supabase.auth.signOut({ scope: "local" });
      return { error: "codeInvalid" };
    }
  }
  return { error: null };
}
