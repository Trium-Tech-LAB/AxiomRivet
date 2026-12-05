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

/** Plain text only: no HTML to escape, and never any document content (PLAN-v3 step 51). */
async function send(to: string, subject: string, text: string) {
  await createTransport(process.env.AXR_SMTP_URL).sendMail({
    from: process.env.AXR_MAIL_FROM,
    to,
    subject,
    text,
  });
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

// shortcut: one e-mail per address per minute, in this process only; a deployment runs one
// application process (docs/DEPLOY.md). Several would need the throttle in the database.
const lastReset = new Map<string, number>();

/**
 * Sends a password-reset link to an address, if an account has it. Supabase Auth issues the
 * token (one hour, single use); the caller does not wait, so neither its answer nor its timing
 * says whether the address has an account.
 */
export async function sendReset(service: SupabaseClient<Database>, email: string, locale: Locale) {
  const address = email.trim().toLowerCase();
  const now = Date.now();
  if (now - (lastReset.get(address) ?? 0) < 60_000) return;
  lastReset.set(address, now);
  const link = await service.auth.admin.generateLink({ type: "recovery", email: address });
  // No account with this address (or Auth refused): nothing is sent, and nobody is told.
  if (link.error) return;
  await send(
    address,
    translate(locale, "mail.reset.subject"),
    translate(locale, "mail.reset.body", {
      link: `${publicUrl()}/reset?token_hash=${encodeURIComponent(link.data.properties.hashed_token)}`,
    }),
  );
}
