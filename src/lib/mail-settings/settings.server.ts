// The e-mail settings screen (docs/DEPLOY.md, "E-mail"). The database decides who reads and
// changes the settings; this module encrypts the password before it leaves for the database,
// checks a server before it is saved, and sends a test e-mail to the administrator alone.

import type { SupabaseClient } from "@supabase/supabase-js";
import { createTransport } from "nodemailer";
import { type Locale, translate } from "@/i18n";
import type { Database } from "../database.types";
import { sealSecret, secretFingerprint, settingsKey } from "../model-settings/crypto.server";
import { isDeploymentAdmin } from "../model-settings/settings.server";
import { serviceClient } from "../service.server";
import {
  configOf,
  environmentConfig,
  environmentSummary,
  LOOPBACK,
  type MailConfig,
  type MailProblem,
  type MailSecurity,
  type MailSource,
  passwordContext,
  resolveMail,
  type SmtpSettings,
  savedSettings,
} from "./transport.server";

type Db = SupabaseClient<Database>;

/** What the browser receives: never the password, nor its fingerprint, only whether one is set. */
export type MailSettingsView = {
  /** The latest saved row names a server: it is the one in force. */
  saved: boolean;
  host: string | null;
  port: number | null;
  security: MailSecurity | null;
  username: string | null;
  fromAddress: string | null;
  fromName: string | null;
  passwordSet: boolean;
  savedAt: string | null;
  /** Where e-mail goes now, and why saved settings send nothing if they do not. */
  source: MailSource;
  problem: MailProblem;
  /** The environment's server and sender, without credentials, or null when it sets none. */
  environment: { host: string | null; port: number | null; from: string } | null;
  /** AXR_PUBLIC_URL is set: without it, no e-mail is sent whatever the settings. */
  publicUrlSet: boolean;
  /** LLM_SETTINGS_KEY is set: a password can be saved. */
  canStorePassword: boolean;
  history: {
    seq: number;
    savedAt: string;
    host: string | null;
    port: number | null;
    fromAddress: string | null;
    /** The account that saved it, or null for the operator (`axr mail-settings`). */
    savedBy: string | null;
    passwordChanged: boolean;
  }[];
};

export type MailSettingsError =
  | "forbidden"
  | "invalid"
  | "noSettingsKey"
  | "reenterPassword"
  | "tooManyTests"
  | "environmentOff"
  | "passwordNeedsUsername";

/** What a refused connection or send says: a class, the SMTP reply code, never its text. */
export type MailFailure = {
  failure: "connection" | "timeout" | "tls" | "auth" | "refused" | "failed";
  responseCode: number | null;
};

export type MailSettingsInput = {
  /** Null: back to the environment (AXR_SMTP_URL, AXR_MAIL_FROM). */
  smtp: {
    host: string;
    port: number;
    security: MailSecurity;
    username: string | null;
    fromAddress: string;
    fromName: string | null;
  } | null;
  password: { action: "keep" } | { action: "remove" } | { action: "replace"; value: string };
};

const failure = (error: MailSettingsError) => ({ ok: false as const, error });
const PERMISSION_DENIED = "42501";
/** A kept password may not follow the settings to another server or user name. */
const PASSWORD_DESTINATION_CHANGED = "AR260";

export async function readMailSettings(
  db: Db,
  env: NodeJS.ProcessEnv = process.env,
  service: Db = serviceClient(),
): Promise<{ ok: true; settings: MailSettingsView } | { ok: false; error: MailSettingsError }> {
  const { data, error } = await db.rpc("mail_settings_status");
  if (error?.code === PERMISSION_DENIED) return failure("forbidden");
  if (error) throw new Error(error.message);
  const row = data as {
    saved: boolean;
    host: string | null;
    port: number | null;
    security: MailSecurity | null;
    username: string | null;
    from_address: string | null;
    from_name: string | null;
    password_set: boolean;
    saved_at: string | null;
    history: {
      seq: number;
      saved_at: string;
      host: string | null;
      port: number | null;
      from_address: string | null;
      saved_by: string | null;
      password_changed: boolean;
    }[];
  };
  // Settings that cannot be read are shown as sending nothing, not as an error page.
  const inForce = await resolveMail(service, env).catch((cause: unknown) => {
    console.error("e-mail settings not read:", (cause as Error).message);
    return { source: "none" as const, problem: null };
  });
  return {
    ok: true,
    settings: {
      saved: row.host !== null,
      host: row.host,
      port: row.port,
      security: row.security,
      username: row.username,
      fromAddress: row.from_address,
      fromName: row.from_name,
      passwordSet: row.password_set,
      savedAt: row.saved_at,
      source: inForce.source,
      problem: inForce.problem,
      environment: environmentSummary(env),
      publicUrlSet: Boolean(env.AXR_PUBLIC_URL),
      canStorePassword: settingsKey(env) !== null,
      history: row.history.map((h) => ({
        seq: h.seq,
        savedAt: h.saved_at,
        host: h.host,
        port: h.port,
        fromAddress: h.from_address,
        savedBy: h.saved_by,
        passwordChanged: h.password_changed,
      })),
    },
  };
}

/**
 * The settings of a form with their password in clear: the one typed, none, or the saved one,
 * which is taken only for the very host, port and user name it was saved with.
 */
async function formSettings(
  input: NonNullable<MailSettingsInput["smtp"]>,
  password: MailSettingsInput["password"],
  service: Db,
  env: NodeJS.ProcessEnv,
): Promise<{ ok: true; settings: SmtpSettings } | { ok: false; error: MailSettingsError }> {
  const host = input.host.trim().toLowerCase();
  const username = input.username?.trim() || null;
  if (input.security === "none" && !LOOPBACK.has(host)) return failure("invalid");
  // A password logs in with a user name: typed alone, it would be dropped without a word.
  if (!username && password.action === "replace") return failure("passwordNeedsUsername");
  let clear: string | null = null;
  if (username && password.action === "replace") clear = password.value;
  if (username && password.action === "keep") {
    const { data, error } = await service.rpc("current_mail_settings");
    if (error) throw new Error(`e-mail settings not read: ${error.code}`);
    const row = data?.[0];
    if (row?.host && row.password_ciphertext) {
      if (row.host !== host || row.port !== input.port || row.username !== username)
        return failure("reenterPassword");
      const saved = savedSettings(row, env);
      if (!saved.settings) return failure("reenterPassword");
      clear = saved.settings.password;
    }
  }
  return {
    ok: true,
    settings: {
      host,
      port: input.port,
      security: input.security,
      username,
      password: clear,
      fromAddress: input.fromAddress.trim(),
      fromName: input.fromName?.trim() || null,
    },
  };
}

/** The class of a nodemailer error, and the SMTP reply code when the server gave one. */
export function classify(error: unknown): MailFailure {
  const { code, responseCode } = (error ?? {}) as { code?: string; responseCode?: number };
  const reply = typeof responseCode === "number" ? responseCode : null;
  const kind: MailFailure["failure"] =
    code === "EAUTH" || code === "ENOAUTH"
      ? "auth"
      : code === "ETLS" || code === "ESTARTTLS"
        ? "tls"
        : code === "ETIMEDOUT"
          ? "timeout"
          : code === "ECONNECTION" || code === "EDNS" || code === "ESOCKET"
            ? "connection"
            : code === "EENVELOPE" || (reply !== null && reply >= 500)
              ? "refused"
              : "failed";
  return { failure: kind, responseCode: reply };
}

/**
 * Saves the settings. A server is saved only once it answered and accepted the credentials: the
 * sign-in code goes through it, so settings that cannot send would lock out whoever signs in by
 * e-mail. Returning to the environment checks nothing: it is the operator's.
 */
export async function saveMailSettings(
  db: Db,
  input: MailSettingsInput,
  env: NodeJS.ProcessEnv = process.env,
  service: Db = serviceClient(),
): Promise<{ ok: true } | { ok: false; error: MailSettingsError } | ({ ok: false } & MailFailure)> {
  // Before any connection: a server is reached on a deployment administrator's behalf only.
  if (!(await isDeploymentAdmin(db))) return failure("forbidden");
  let ciphertext: string | undefined;
  let fingerprint: string | undefined;
  if (input.smtp) {
    const form = await formSettings(input.smtp, input.password, service, env);
    if (!form.ok) return form;
    const settings = form.settings;
    if (input.password.action === "replace" && settings.username) {
      const key = settingsKey(env);
      if (!key) return failure("noSettingsKey");
      ciphertext = sealSecret(
        input.password.value,
        key,
        passwordContext(settings.host, settings.port, settings.username),
      );
      fingerprint = secretFingerprint(input.password.value, key);
    }
    try {
      await createTransport(configOf(settings).transport).verify();
    } catch (error) {
      return { ok: false, ...classify(error) };
    }
  }
  const smtp = input.smtp;
  const { error } = await db.rpc("save_mail_settings", {
    // An explicit null selects the "environment" row; the database refuses a half-set server.
    p_host: (smtp?.host.trim().toLowerCase() ?? null) as string,
    p_port: (smtp?.port ?? null) as number,
    p_security: (smtp?.security ?? null) as MailSecurity,
    p_username: (smtp?.username?.trim() || null) as string,
    p_from_address: (smtp?.fromAddress.trim() ?? null) as string,
    p_from_name: (smtp?.fromName?.trim() || null) as string,
    p_password_action: input.password.action,
    ...(ciphertext &&
      fingerprint && { p_password_ciphertext: ciphertext, p_password_fingerprint: fingerprint }),
  });
  if (error?.code === PERMISSION_DENIED) return failure("forbidden");
  if (error?.code === PASSWORD_DESTINATION_CHANGED) return failure("reenterPassword");
  // The message of a refused row may quote a parameter: it is never passed on.
  if (error) return failure("invalid");
  return { ok: true };
}

// shortcut: kept in this process only, like the other e-mail limits (mail.server.ts); a
// deployment runs one application process.
const TEST_WINDOW = 10 * 60_000;
const testsBy = new Map<string, number[]>();

/** Five test e-mails per account in ten minutes: the screen is not a way to send e-mail. */
function testAllowed(userId: string, now: number): boolean {
  const recent = (testsBy.get(userId) ?? []).filter((t) => now - t < TEST_WINDOW);
  if (recent.length >= 5) {
    testsBy.set(userId, recent);
    return false;
  }
  testsBy.set(userId, [...recent, now]);
  return true;
}

/**
 * Sends one test e-mail with the settings of the form (or the environment's), to the
 * administrator's own address only: never to an address typed on the screen.
 */
export async function sendTestMail(
  db: Db,
  user: { id: string; email?: string | null },
  input: MailSettingsInput,
  locale: Locale,
  env: NodeJS.ProcessEnv = process.env,
  service: Db = serviceClient(),
): Promise<
  { ok: true; to: string } | { ok: false; error: MailSettingsError } | ({ ok: false } & MailFailure)
> {
  if (!(await isDeploymentAdmin(db))) return failure("forbidden");
  if (!user.email) return failure("invalid");
  let config: MailConfig | null;
  if (input.smtp) {
    const form = await formSettings(input.smtp, input.password, service, env);
    if (!form.ok) return form;
    config = configOf(form.settings);
  } else {
    config = environmentConfig(env);
    if (!config) return failure("environmentOff");
  }
  if (!testAllowed(user.id, Date.now())) return failure("tooManyTests");
  try {
    await createTransport(config.transport).sendMail({
      from: config.from,
      to: user.email,
      subject: translate(locale, "mail.test.subject"),
      text: translate(locale, "mail.test.body"),
    });
  } catch (error) {
    return { ok: false, ...classify(error) };
  }
  return { ok: true, to: user.email };
}
