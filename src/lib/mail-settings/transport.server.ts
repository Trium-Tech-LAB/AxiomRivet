// Where the application's e-mail goes (docs/DEPLOY.md, "E-mail"): the SMTP server a deployment
// administrator saved on the e-mail settings screen, or else the server's environment
// (AXR_SMTP_URL, AXR_MAIL_FROM), or nowhere. Read before each send, never cached, so that a saved
// change applies to the next e-mail without a restart.

import type { SupabaseClient } from "@supabase/supabase-js";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import type { Database } from "../database.types";
import { openSecret, settingsKey } from "../model-settings/crypto.server";
import type { MailSecurity } from "./securities";

type Db = SupabaseClient<Database>;

export { MAIL_SECURITIES, type MailSecurity } from "./securities";

/** The hosts an SMTP server may be reached at without encryption: this machine only. */
export const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** What the screen saves, with the password in clear (only in the server's memory). */
export type SmtpSettings = {
  host: string;
  port: number;
  security: MailSecurity;
  username: string | null;
  password: string | null;
  fromAddress: string;
  fromName: string | null;
};

export type MailConfig = {
  source: "screen" | "environment";
  transport: SMTPTransport.Options | string;
  from: string | { name: string; address: string };
};

export type MailSource = "screen" | "environment" | "none";

/** Why saved settings cannot send: the password does not decrypt with this server's key. */
export type MailProblem = "passwordUnreadable" | null;

/**
 * The associated data of a saved SMTP password: it decrypts only for the host, port and user name
 * it was saved with, so that nobody sends it to another server by changing the settings around it
 * (the database refuses such a save too, AR260).
 */
export const passwordContext = (host: string, port: number, username: string) =>
  Buffer.from(`axiomrivet/smtp-password/v1 ${host.toLowerCase()}:${port} ${username}`);

/**
 * The SMTP URL of the environment, with STARTTLS required for `smtp://` to any host but the
 * loopback (review note): nodemailer would otherwise send in clear text to a server that does not
 * offer it.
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

/**
 * The transport of saved settings. Certificates are always verified; `none` is refused for any
 * host but the loopback, here as in the database. Timeouts are short so that a test from the
 * screen, and a send that waits on it, answer within a minute.
 */
export function transportOptions(settings: SmtpSettings): SMTPTransport.Options {
  if (settings.security === "none" && !LOOPBACK.has(settings.host))
    throw new Error("an SMTP server without encryption is only allowed on the loopback");
  return {
    host: settings.host,
    port: settings.port,
    secure: settings.security === "tls",
    requireTLS: settings.security === "starttls",
    ignoreTLS: settings.security === "none",
    auth: settings.username
      ? { user: settings.username, pass: settings.password ?? "" }
      : undefined,
    tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  };
}

export const configOf = (settings: SmtpSettings): MailConfig => ({
  source: "screen",
  transport: transportOptions(settings),
  from: settings.fromName
    ? { name: settings.fromName, address: settings.fromAddress }
    : settings.fromAddress,
});

/** The environment's settings, or null when AXR_SMTP_URL or AXR_MAIL_FROM is not set. */
export function environmentConfig(env: NodeJS.ProcessEnv = process.env): MailConfig | null {
  if (!env.AXR_SMTP_URL || !env.AXR_MAIL_FROM) return null;
  return {
    source: "environment",
    transport: transportUrl(env.AXR_SMTP_URL),
    from: env.AXR_MAIL_FROM,
  };
}

/** The environment's server and sender, without its credentials: what the screen may show. */
export function environmentSummary(env: NodeJS.ProcessEnv = process.env) {
  if (!env.AXR_SMTP_URL || !env.AXR_MAIL_FROM) return null;
  try {
    const url = new URL(env.AXR_SMTP_URL);
    return {
      host: url.hostname,
      port: url.port ? Number(url.port) : null,
      from: env.AXR_MAIL_FROM,
    };
  } catch {
    return { host: null, port: null, from: env.AXR_MAIL_FROM };
  }
}

type SavedRow = Database["public"]["Functions"]["current_mail_settings"]["Returns"][number];

/** The saved settings of the latest row with their password in clear, or a problem. */
export function savedSettings(
  row: SavedRow,
  env: NodeJS.ProcessEnv = process.env,
): { settings: SmtpSettings; problem: null } | { settings: null; problem: MailProblem } {
  let password: string | null = null;
  if (row.password_ciphertext) {
    const key = settingsKey(env);
    if (!key) return { settings: null, problem: "passwordUnreadable" };
    try {
      password = openSecret(
        row.password_ciphertext,
        key,
        passwordContext(row.host, row.port, row.username ?? ""),
      );
    } catch {
      return { settings: null, problem: "passwordUnreadable" };
    }
  }
  return {
    settings: {
      host: row.host,
      port: row.port,
      security: row.security,
      username: row.username,
      password,
      fromAddress: row.from_address,
      fromName: row.from_name,
    },
    problem: null,
  };
}

/**
 * Where e-mail goes now. A row saved on the screen with a server wins; a row without one, or no
 * row at all, leaves it to the environment. Saved settings whose password cannot be read send
 * nothing (no silent fall back to another server): the screen and the status page say so.
 */
export async function resolveMail(
  service: Db,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ config: MailConfig | null; source: MailSource; problem: MailProblem }> {
  const { data, error } = await service.rpc("current_mail_settings");
  if (error) throw new Error(`e-mail settings not read: ${error.code}`);
  const row = data?.[0];
  if (row?.host) {
    const saved = savedSettings(row, env);
    return saved.settings
      ? { config: configOf(saved.settings), source: "screen", problem: null }
      : { config: null, source: "screen", problem: saved.problem };
  }
  const config = environmentConfig(env);
  return { config, source: config ? "environment" : "none", problem: null };
}
