import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createTransport } from "nodemailer";
import { type Locale, translate } from "@/i18n";
import type { Database } from "./database.types";

/**
 * E-mail through the operator's own SMTP server (docs/DEPLOY.md), never a third-party service.
 * Off unless AXR_SMTP_URL, AXR_MAIL_FROM and AXR_PUBLIC_URL are all set: invitations then give a
 * link to copy and a password reset is the operator's. Read on every call, never cached.
 */
export function mailEnabled() {
  return Boolean(process.env.AXR_SMTP_URL && process.env.AXR_MAIL_FROM && publicUrl());
}

/** Links in an e-mail start from the configured public URL, never from the request's host. */
const publicUrl = () => process.env.AXR_PUBLIC_URL?.replace(/\/+$/, "");

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The SMTP URL, with STARTTLS required for `smtp://` to any host but the loopback (review note):
 * nodemailer would otherwise send in clear text to a server that does not offer it.
 */
export function transportUrl(raw: string): string {
  const url = new URL(raw);
  if (
    url.protocol === "smtp:" &&
    !LOOPBACK.has(url.hostname) &&
    !url.searchParams.has("requireTLS")
  )
    url.searchParams.set("requireTLS", "true");
  return url.toString();
}

/** What a failed send logs: the error's code only, never its text, which names the recipient. */
export const sendFailure = (error: unknown) =>
  (error as { code?: string } | null)?.code ?? "unknown";

/** Plain text only: no HTML to escape, and never any document content (PLAN-v3 step 51). */
export async function send(to: string, subject: string, text: string) {
  await createTransport(transportUrl(process.env.AXR_SMTP_URL ?? "")).sendMail({
    from: process.env.AXR_MAIL_FROM,
    to,
    subject,
    text,
  });
}

/**
 * Whether the SMTP server answers and accepts the credentials, before a run that claims a day
 * per person (review S1 of R42): an outage at the hour of the digest then sends and claims
 * nothing, and the next run sends that day's digest.
 */
export async function verifyMail() {
  await createTransport(transportUrl(process.env.AXR_SMTP_URL ?? "")).verify();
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
let allSent: number[] = [];

/** Whether one more reset may go to this address now: one a minute, three an hour, 100 in all. */
function resetAllowed(address: string, now: number): boolean {
  allSent = allSent.filter((t) => now - t < HOUR);
  for (const [key, times] of sentAt) {
    const recent = times.filter((t) => now - t < HOUR);
    if (recent.length === 0) sentAt.delete(key);
    else sentAt.set(key, recent);
  }
  const times = sentAt.get(address) ?? [];
  if (allSent.length >= 100 || times.length >= 3 || now - (times.at(-1) ?? 0) < 60_000)
    return false;
  sentAt.set(address, [...times, now]);
  allSent.push(now);
  return true;
}

/**
 * Sends a password-reset link to an address, if an account has it and that account has a second
 * factor: an account without one (it never finished opening, or the operator created it) gets a
 * new invitation or a password from the operator instead, so a mailbox alone never opens an
 * account (review S4). Supabase Auth issues the token (one hour, single use); the caller does not
 * wait, so neither its answer nor its timing says whether the address has an account.
 */
export async function sendReset(service: SupabaseClient<Database>, email: string, locale: Locale) {
  const address = email.trim().toLowerCase();
  if (!resetAllowed(address, Date.now())) return;
  const link = await service.auth.admin.generateLink({ type: "recovery", email: address });
  // No account with this address (or Auth refused): nothing is sent, and nobody is told.
  if (link.error) return;
  const factors = await service.auth.admin.mfa.listFactors({ userId: link.data.user.id });
  if (factors.error || !factors.data.factors.some((f) => f.status === "verified")) return;
  await send(
    address,
    translate(locale, "mail.reset.subject"),
    translate(locale, "mail.reset.body", {
      link: `${publicUrl()}/reset?token_hash=${encodeURIComponent(link.data.properties.hashed_token)}`,
    }),
  );
}
