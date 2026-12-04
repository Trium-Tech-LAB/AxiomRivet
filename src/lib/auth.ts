import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getSupabase, requireUser } from "./supabase.server";

const credentials = z.object({
  email: z.email().max(320),
  password: z.string().min(8).max(200),
  mode: z.enum(["signIn", "signUp"]),
});

export type AuthErrorCode = "invalidCredentials" | "signUpFailed";

export type SecondFactorErrorCode = "invalidCode" | "codeUsed" | "tooManyAttempts" | "enrolFailed";

/**
 * The signed-in user and their assurance level: `aal2` once the second factor is verified in
 * this session; `enrolled` when the account has a verified factor to verify against.
 */
export const getCurrentUser = createServerFn({ method: "GET" }).handler(async () => {
  const supabase = getSupabase();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return {
    id: data.user.id,
    email: data.user.email ?? "",
    aal2: aal?.currentLevel === "aal2",
    enrolled: aal?.nextLevel === "aal2",
  };
});

/** Starts a TOTP enrolment for an account without a verified factor. */
export const startEnrolment = createServerFn({ method: "POST" }).handler(async () => {
  const { supabase } = await requireUser("aal1");
  const factors = await supabase.auth.mfa.listFactors();
  // An account with a verified factor verifies it; it never enrols another from here.
  if (factors.error || factors.data.totp.length > 0) return { ok: false as const };
  // An enrolment left unfinished holds a factor that was never verified: start afresh.
  for (const factor of factors.data.all)
    if (factor.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: factor.id });
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    issuer: "AxiomRivet",
  });
  if (error) return { ok: false as const };
  return {
    ok: true as const,
    factorId: data.id,
    qrCode: data.totp.qr_code,
    secret: data.totp.secret,
  };
});

/**
 * Verifies a code against the account's verified factor, or against the factor being enrolled.
 * The code is claimed in the database first: Auth would accept it again within its window.
 */
export const verifySecondFactor = createServerFn({ method: "POST" })
  .validator(z.object({ factorId: z.uuid().optional(), code: z.string().regex(/^[0-9]{6}$/) }))
  .handler(async ({ data }): Promise<{ error: SecondFactorErrorCode | null }> => {
    const { supabase } = await requireUser("aal1");
    const factors = await supabase.auth.mfa.listFactors();
    // The factor being enrolled counts only while the account has no verified one.
    const verified = factors.data?.totp[0];
    const factor = verified ?? factors.data?.all.find((f) => f.id === data.factorId);
    if (!factor) return { error: "invalidCode" };
    const claimed = await supabase.rpc("claim_totp_code", {
      p_factor_id: factor.id,
      p_code: data.code,
    });
    if (claimed.error?.code === "AR020") return { error: "tooManyAttempts" };
    if (claimed.error) return { error: "invalidCode" };
    if (!claimed.data) return { error: "codeUsed" };
    const { error } = await supabase.auth.mfa.challengeAndVerify({
      factorId: factor.id,
      code: data.code,
    });
    return { error: error ? "invalidCode" : null };
  });

export const authenticate = createServerFn({ method: "POST" })
  .validator(credentials)
  .handler(async ({ data }): Promise<{ error: AuthErrorCode | null }> => {
    const supabase = getSupabase();
    const { email, password } = data;
    if (data.mode === "signUp") {
      const { error } = await supabase.auth.signUp({ email, password });
      return { error: error ? "signUpFailed" : null };
    }
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error ? "invalidCredentials" : null };
  });

/**
 * Opens an account from the invitation link an administrator copied (or from the link they issue
 * again for an account that never finished opening): the token proves the e-mail, the person
 * chooses a password, then enrols a second factor like everyone else.
 */
export const acceptInvitation = createServerFn({ method: "POST" })
  .validator(
    z.object({
      tokenHash: z.string().min(1).max(200),
      type: z.enum(["invite", "recovery"]),
      password: credentials.shape.password,
    }),
  )
  .handler(async ({ data }): Promise<{ error: "invitationInvalid" | "passwordRefused" | null }> => {
    const supabase = getSupabase();
    const verified = await supabase.auth.verifyOtp({ token_hash: data.tokenHash, type: data.type });
    if (verified.error) {
      // The token is used once. An earlier attempt in this browser used it and then had its
      // password refused: the account is signed in here and has no second factor yet.
      const { data: current } = await supabase.auth.getUser();
      const factors = current.user ? await supabase.auth.mfa.listFactors() : null;
      if (!current.user || factors?.error || (factors?.data.totp.length ?? 0) > 0)
        return { error: "invitationInvalid" };
    }
    const { error } = await supabase.auth.updateUser({ password: data.password });
    return { error: error ? "passwordRefused" : null };
  });

export const signOut = createServerFn({ method: "POST" }).handler(async () => {
  await getSupabase().auth.signOut();
  throw redirect({ to: "/login" });
});
