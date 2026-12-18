import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale } from "@/i18n";
import {
  openedByLink,
  openInvitationWith,
  openSetupWith,
  resetPasswordWith,
  type SignInCodeErrorCode,
  signInWithPasswordWith,
  verifyCode,
  verifyLink,
  verifySignInCodeWith,
} from "./account.server";
import { mailEnabled, sendFailure, sendReset, sendSignInCode } from "./mail.server";
import { clientOf } from "./password-attempts.server";
import { serviceClient } from "./service.server";
import { currentUser } from "./shell.server";
import { getSupabase, requireUser } from "./supabase.server";

const credentials = z.object({
  email: z.email().max(320),
  password: z.string().min(8).max(200),
  mode: z.enum(["signIn", "signUp"]),
});

const totpCode = z.string().regex(/^[0-9]{6}$/);
/** The token of an invitation (R31) or of the setup link: 32 random bytes, base64url. */
export const invitationToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export type AuthErrorCode = "invalidCredentials" | "passwordTryLater" | "signUpFailed";
export type { SignInCodeErrorCode };

export type SecondFactorErrorCode = "invalidCode" | "codeUsed" | "tooManyAttempts" | "enrolFailed";

/**
 * The signed-in user and where they stand with the second factor: `secondFactorPassed` once it is
 * verified in this session (`aal2`), or at once where the operator turned it off;
 * `enrolled` when the account has a verified factor to verify against.
 */
export const getCurrentUser = createServerFn({ method: "GET" }).handler(() =>
  currentUser(getSupabase()),
);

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

/** Verifies a code against the account's verified factor, or against the factor being enrolled. */
export const verifySecondFactor = createServerFn({ method: "POST" })
  .validator(z.object({ factorId: z.uuid().optional(), code: totpCode }))
  .handler(async ({ data }): Promise<{ error: SecondFactorErrorCode | null }> => {
    const { supabase } = await requireUser("aal1");
    const factors = await supabase.auth.mfa.listFactors();
    // The factor being enrolled counts only while the account has no verified one.
    const verified = factors.data?.totp[0];
    const factor = verified ?? factors.data?.all.find((f) => f.id === data.factorId);
    if (!factor) return { error: "invalidCode" };
    return { error: await verifyCode(supabase, factor.id, data.code) };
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
    return signInWithPasswordWith(
      supabase,
      { email, password },
      clientOf(getRequestHeader("x-forwarded-for")),
    );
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
  .handler(
    async ({
      data,
    }): Promise<{ error: "invitationInvalid" | "passwordRefused" | "tryLater" | null }> => {
      const supabase = getSupabase();
      const verified = await verifyLink(supabase, data.tokenHash, data.type);
      if (verified.error === "budget") return { error: "tryLater" };
      if (verified.error) {
        // The token is used once. An earlier attempt in this browser used it and then had its
        // password refused: the account is signed in here and has no second factor yet.
        const { data: current } = await supabase.auth.getUser();
        const factors = current.user ? await supabase.auth.mfa.listFactors() : null;
        if (
          !current.user ||
          factors?.error ||
          (factors?.data.totp.length ?? 0) > 0 ||
          !(await openedByLink(supabase))
        )
          return { error: "invitationInvalid" };
      }
      const { error } = await supabase.auth.updateUser({ password: data.password });
      return { error: error ? "passwordRefused" : null };
    },
  );

/** Signs in from an invitation link (R31): creates the account if the address has none. */
export const openInvitation = createServerFn({ method: "POST" })
  .validator(z.object({ token: invitationToken, password: credentials.shape.password }))
  .handler(({ data }) =>
    openInvitationWith(getSupabase(), serviceClient(), {
      ...data,
      client: clientOf(getRequestHeader("x-forwarded-for")),
    }),
  );

/** Opens the first account of a new server from the link install.sh printed. */
export const openSetup = createServerFn({ method: "POST" })
  .validator(
    z.object({
      token: invitationToken,
      email: credentials.shape.email,
      password: credentials.shape.password,
    }),
  )
  .handler(({ data }) => openSetupWith(getSupabase(), serviceClient(), data));

/** Accepts an invitation as the signed-in account, after its second factor. */
export const joinProject = createServerFn({ method: "POST" })
  .validator(z.object({ token: invitationToken }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const joined = await supabase.rpc("accept_invitation", { p_token: data.token });
    if (joined.error)
      return {
        projectId: null,
        error: joined.error.code === "AR030" ? "alreadyMember" : "invitationInvalid",
      } as const;
    return { projectId: joined.data, error: null };
  });

/**
 * Asks for a password-reset e-mail. The answer only says whether this server sends e-mail at all:
 * the same for every address, and the e-mail goes out after it (mail.server.ts, sendReset).
 */
export const requestPasswordReset = createServerFn({ method: "POST" })
  .validator(z.object({ email: z.email().max(320) }))
  .handler(async ({ data }) => {
    if (!(await mailEnabled())) return { mail: false };
    const locale = negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));
    sendReset(serviceClient(), data.email, locale).catch((error: unknown) =>
      console.error("reset e-mail not sent:", sendFailure(error)),
    );
    return { mail: true };
  });

/** Which ways to sign in this server offers besides the password. */
export const getSignInOptions = createServerFn({ method: "GET" }).handler(async () => ({
  emailCode: await mailEnabled(),
}));

/**
 * Asks for a sign-in code by e-mail. Like a reset, the answer only says whether this server sends
 * e-mail at all, and the e-mail goes out after it (mail.server.ts, sendSignInCode).
 */
export const requestSignInCode = createServerFn({ method: "POST" })
  .validator(z.object({ email: z.email().max(320) }))
  .handler(async ({ data }) => {
    if (!(await mailEnabled())) return { mail: false };
    const locale = negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));
    sendSignInCode(serviceClient(), data.email, locale).catch((error: unknown) =>
      console.error("sign-in code not sent:", sendFailure(error)),
    );
    return { mail: true };
  });

/** Signs in with an e-mailed code; the second factor follows where the deployment requires it. */
export const verifySignInCode = createServerFn({ method: "POST" })
  .validator(
    z.object({
      email: z.email().max(320),
      // Auth's code length is a deployment setting (docs/DEPLOY.md): 6 by default, 8 advised.
      code: z.string().regex(/^[0-9]{6,10}$/),
    }),
  )
  .handler(
    ({ data }): Promise<{ error: SignInCodeErrorCode | null }> =>
      verifySignInCodeWith(getSupabase(), data),
  );

export const resetPassword = createServerFn({ method: "POST" })
  .validator(
    z.object({
      tokenHash: z.string().min(1).max(200),
      password: credentials.shape.password,
      code: totpCode.optional(),
    }),
  )
  .handler(({ data }) => resetPasswordWith(getSupabase(), data));

export const signOut = createServerFn({ method: "POST" }).handler(async () => {
  await getSupabase().auth.signOut();
  throw redirect({ to: "/login" });
});
