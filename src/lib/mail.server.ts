import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createTransport } from "nodemailer";
import { type Locale, translate } from "@/i18n";
import type { Database } from "./database.types";
import { type MailConfig, resolveMail, transportUrl } from "./mail-settings/transport.server";
import { serviceClient } from "./service.server";
import { CODE_DIGITS, CODE_MINUTES, codeAddress, codeRequested } from "./sign-in-code.server";

/**
 * E-mail through the SMTP server the deployment sets (docs/DEPLOY.md, "E-mail"), never Supabase
 * Auth: the one a deployment administrator saved on the e-mail settings screen, or else the
 * environment's (AXR_SMTP_URL, AXR_MAIL_FROM). Off unless one of them is set and AXR_PUBLIC_URL
 * is set: invitations then give a link to copy and a password reset is the operator's. Read on
 * every call, never cached.
 */
export async function mailEnabled(service?: SupabaseClient<Database>): Promise<boolean> {
  if (!publicUrl()) return false;
  try {
    return (await resolveMail(service ?? serviceClient())).config !== null;
  } catch (error) {
    // The settings could not be read: nothing is offered that would need an e-mail.
    console.error("e-mail settings not read:", sendFailure(error));
    return false;
  }
}

/** Links in an e-mail start from the configured public URL, never from the request's host. */
const publicUrl = () => process.env.AXR_PUBLIC_URL?.replace(/\/+$/, "");

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export { transportUrl };

/** What a failed send logs: the error's code only, never its text, which names the recipient. */
export const sendFailure = (error: unknown) =>
  (error as { code?: string } | null)?.code ?? "unknown";

/** E-mail is off, or its saved settings cannot be used: nothing is sent. */
export class MailOffError extends Error {
  code = "MAIL_OFF";
}

/** The settings in force now, read once by a command that sends many e-mails. */
export async function currentMail(service?: SupabaseClient<Database>): Promise<MailConfig> {
  const { config } = await resolveMail(service ?? serviceClient());
  if (!config) throw new MailOffError("e-mail is off");
  return config;
}

/** Plain text only: no HTML to escape, and never any document content (PLAN-v3 step 51). */
export async function send(to: string, subject: string, text: string, config?: MailConfig) {
  const mail = config ?? (await currentMail());
  await createTransport(mail.transport).sendMail({ from: mail.from, to, subject, text });
}

/**
 * Whether the SMTP server answers and accepts the credentials, before a run that claims a day
 * per person (review S1 of R42): an outage at the hour of the digest then sends and claims
 * nothing, and the next run sends that day's digest.
 */
export async function verifyMail(config?: MailConfig) {
  await createTransport((config ?? (await currentMail())).transport).verify();
}

const expiry = (locale: Locale, at: string) =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Europe/Paris",
  }).format(new Date(at));

/** The invitation e-mail: who invites, the link and its expiry; no project name, no content. */
export function sendInvitation(
  locale: Locale,
  to: string,
  values: { inviter: string; path: string; expiresAt: string },
) {
  return send(
    to,
    translate(locale, "mail.invitation.subject"),
    translate(locale, "mail.invitation.body", {
      inviter: values.inviter,
      link: `${publicUrl()}${values.path}`,
      expires: expiry(locale, values.expiresAt),
    }),
  );
}

// shortcut: the limits below are kept in this process only; a deployment runs one application
// process (docs/DEPLOY.md). Several would need them in the database.
const HOUR = 3_600_000;
const sentAt = new Map<string, number[]>();
const MAX_ADDRESSES = 10_000;
let sweptAt = 0;
let allSent: number[] = [];

/**
 * Whether one more password-reset or sign-in-code request for this address is served now: one a
 * minute, three an hour, the two kinds counted together. Counted for every address asked for.
 */
function requestAllowed(address: string, now: number): boolean {
  // Swept at most once a minute, and capped: a flood of addresses never makes a request scan them
  // all, and past the cap no new address is served until the hour clears some.
  if (now - sweptAt >= 60_000 || sentAt.size >= MAX_ADDRESSES) {
    sweptAt = now;
    for (const [key, times] of sentAt) {
      const recent = times.filter((t) => now - t < HOUR);
      if (recent.length === 0) sentAt.delete(key);
      else sentAt.set(key, recent);
    }
  }
  const times = (sentAt.get(address) ?? []).filter((t) => now - t < HOUR);
  if (times.length === 0 && sentAt.size >= MAX_ADDRESSES) return false;
  if (times.length >= 3 || now - (times.at(-1) ?? 0) < 60_000) return false;
  sentAt.set(address, [...times, now]);
  return true;
}

/**
 * Whether one more of those e-mails may actually go out now: 100 an hour in all. Counted only
 * for e-mails sent, so requests for unknown addresses cannot spend it (review S6).
 */
function sendAllowed(now: number): boolean {
  allSent = allSent.filter((t) => now - t < HOUR);
  if (allSent.length >= 100) return false;
  allSent.push(now);
  return true;
}

/**
 * The account of an address that may receive a reset link or a sign-in code, or null: not
 * disabled and, while the deployment requires the second factor, holding a verified one. An
 * account without one (it never finished opening, or the operator created it) gets a new
 * invitation or a password from the operator instead, so a mailbox alone never opens an account
 * (review S4). Asked before Auth issues any token, so none is armed for another account (review
 * M1). With the second factor off (second-factor.server.ts), a mailbox opens its account.
 */
async function signInMailTarget(service: SupabaseClient<Database>, address: string) {
  const { data, error } = await service.rpc("sign_in_mail_target", { p_email: address });
  if (error) console.error("sign-in e-mail target not read:", sendFailure(error));
  return error || typeof data !== "string" ? null : data;
}

/**
 * Sends a password-reset link to an address, if an account has it and may receive it (see
 * signInMailTarget). Supabase Auth issues the token (one hour, single use); the caller does
 * not wait, so neither its answer nor its timing says whether the address has an account.
 */
export async function sendReset(service: SupabaseClient<Database>, email: string, locale: Locale) {
  const address = codeAddress(email);
  if (!requestAllowed(address, Date.now())) return;
  const userId = await signInMailTarget(service, address);
  // No such account, or one that may not receive it: nothing is issued or sent, nobody is told.
  if (!userId) return;
  const link = await service.auth.admin.generateLink({ type: "recovery", email: address });
  if (link.error || link.data.user.id !== userId) return;
  // The link's token derives from the address and Auth's code: as short as the code is to guess.
  if ((link.data.properties.email_otp ?? "").length < CODE_DIGITS) {
    console.error(`reset e-mail not sent: Auth issues codes shorter than ${CODE_DIGITS} digits`);
    return;
  }
  if (!sendAllowed(Date.now())) return;
  await send(
    address,
    translate(locale, "mail.reset.subject"),
    translate(locale, "mail.reset.body", {
      link: `${publicUrl()}/reset?token_hash=${encodeURIComponent(link.data.properties.hashed_token)}`,
    }),
  );
}

/**
 * Sends a code to sign in with, if an account has the address and may receive it (see
 * signInMailTarget). Auth issues it as a recovery token, never creating an account (a magic link
 * would create one for an unknown address); it replaces the link of a pending password reset of
 * the same account, and the reverse. The application accepts it for CODE_MINUTES, and only if
 * Auth issues codes of CODE_DIGITS digits at least (sign-in-code.server.ts). The caller does not
 * wait, as for sendReset.
 */
export async function sendSignInCode(
  service: SupabaseClient<Database>,
  email: string,
  locale: Locale,
) {
  const address = codeAddress(email);
  if (!requestAllowed(address, Date.now()) || !codeRequested(address)) return;
  const userId = await signInMailTarget(service, address);
  if (!userId) return;
  const link = await service.auth.admin.generateLink({ type: "recovery", email: address });
  if (link.error || link.data.user.id !== userId) return;
  const code = link.data.properties.email_otp ?? "";
  if (code.length < CODE_DIGITS) {
    console.error(`sign-in code not sent: Auth issues codes shorter than ${CODE_DIGITS} digits`);
    return;
  }
  if (!sendAllowed(Date.now())) return;
  await send(
    address,
    translate(locale, "mail.signInCode.subject"),
    translate(locale, "mail.signInCode.body", { code, minutes: CODE_MINUTES }),
  );
}
