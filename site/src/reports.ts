// Bug reports sent by AxiomRivet servers, after the server's administrator reviewed each one.
// Only what the application's bug button records about the tool itself is accepted: the version,
// the screen (a route pattern, never a URL with ids), the action and the reviewed comment. No
// document, no project, no account and no address is stored; the sender's IP address is used
// only by the rate limit and never written.

export const LIMITS = {
  body: 8_192,
  version: 40,
  screen: 200,
  action: 200,
  comment: 2_000,
  /** Reports accepted per UTC day, whatever their sender, so that spam has a bounded cost. */
  perDay: 500,
  retentionDays: 365,
} as const;

export type Report = {
  app_version: string;
  screen: string;
  action: string;
  comment: string;
  locale: "fr" | "en" | null;
};

export type Invalid = { error: "invalid"; field: string };

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
/** A route pattern of the application: path segments and `$param` placeholders only. */
const SCREEN = /^\/[A-Za-z0-9_\-/.$()]*$/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;

/**
 * Control characters other than tab, line feed and carriage return, and the invisible ones that
 * could disguise what the maintainer reads: C1 controls, line and paragraph separators,
 * zero-width and bidirectional marks.
 */
function hasControl(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || (code >= 127 && code <= 159)) {
      return true;
    }
    if (
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x2028 && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0xfeff
    ) {
      return true;
    }
  }
  return false;
}

/** A route pattern: literal segments and `$param` placeholders, never a segment of digits only. */
function isRoutePattern(screen: string): boolean {
  if (!SCREEN.test(screen) || UUID.test(screen)) return false;
  return screen.split("/").every((segment) => !/^\d+$/.test(segment));
}

function text(value: unknown, max: number, required: boolean): string | null {
  if (value === undefined || value === null) return required ? null : "";
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if ((required && trimmed === "") || trimmed.length > max || hasControl(trimmed)) return null;
  return trimmed;
}

/** The report a body describes, or the first field that is refused. */
export function parseReport(input: unknown): Report | Invalid {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { error: "invalid", field: "body" };
  }
  const body = input as Record<string, unknown>;
  const allowed = new Set(["app_version", "screen", "action", "comment", "locale"]);
  const extra = Object.keys(body).find((key) => !allowed.has(key));
  if (extra !== undefined) return { error: "invalid", field: "body" };

  const version = text(body.app_version, LIMITS.version, true);
  if (version === null || !VERSION.test(version)) return { error: "invalid", field: "app_version" };
  const screen = text(body.screen, LIMITS.screen, true);
  if (screen === null || !isRoutePattern(screen)) {
    return { error: "invalid", field: "screen" };
  }
  const action = text(body.action, LIMITS.action, false);
  if (action === null || UUID.test(action) || EMAIL.test(action)) {
    return { error: "invalid", field: "action" };
  }
  const comment = text(body.comment, LIMITS.comment, true);
  // An address or an id in a comment is what the review should have removed: refused, not stored.
  if (comment === null || EMAIL.test(comment) || UUID.test(comment)) {
    return { error: "invalid", field: "comment" };
  }
  const locale = body.locale === undefined || body.locale === null ? null : body.locale;
  if (locale !== null && locale !== "fr" && locale !== "en") {
    return { error: "invalid", field: "locale" };
  }
  return { app_version: version, screen, action, comment, locale };
}

/** Stores a report unless today's cap is reached; returns its id, or null at the cap. The count
 * and the insert are one statement, so that reports arriving together cannot pass the cap. */
export async function storeReport(
  db: D1Database,
  report: Report,
  now: Date,
): Promise<string | null> {
  const day = `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
  const id = crypto.randomUUID();
  const result = await db
    .prepare(
      `INSERT INTO report (id, received_at, app_version, screen, action, comment, locale)
       SELECT ?, ?, ?, ?, ?, ?, ?
       WHERE (SELECT count(*) FROM report WHERE received_at >= ?) < ?`,
    )
    .bind(
      id,
      now.toISOString(),
      report.app_version,
      report.screen,
      report.action,
      report.comment,
      report.locale,
      day,
      LIMITS.perDay,
    )
    .run();
  return (result.meta.changes ?? 0) > 0 ? id : null;
}

/** Deletes the reports older than the retention period; returns how many went. */
export async function purgeReports(db: D1Database, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - LIMITS.retentionDays * 86_400_000).toISOString();
  const result = await db.prepare("DELETE FROM report WHERE received_at < ?").bind(cutoff).run();
  return result.meta.changes ?? 0;
}
