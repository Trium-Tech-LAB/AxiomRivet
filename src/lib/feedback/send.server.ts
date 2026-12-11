import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

/**
 * Bug reports sent to the project (docs/DEPLOY.md, "Bug reports sent to the project"). Off unless
 * the operator sets AXR_BUG_REPORT_URL. A project administrator reads a report, rewrites it, and
 * sends five fields only: the application's version and the screen's route pattern as the report
 * recorded them, the reviewed action and comment, and the interface language. The rules below are
 * the receiving site's own (site/src/reports.ts), so that the administrator learns here, before
 * anything leaves, what the project would refuse.
 */

type Db = SupabaseClient<Database>;

export const SEND_LIMITS = { action: 200, comment: 2_000 } as const;
const TIMEOUT_MS = 10_000;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SCREEN = /^\/[A-Za-z0-9_\-/.$()]*$/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;

export type SendField = "action" | "comment" | "screen" | "version";
export type SendError =
  | { error: "off" }
  | { error: "forbidden" }
  | { error: "already_sent" }
  | { error: "invalid"; field: SendField }
  | { error: "refused" }
  | { error: "unreachable" };

/** Control characters other than tab and line breaks, and invisible or bidirectional marks. */
export function hasControl(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || (code >= 127 && code <= 159))
      return true;
    if (
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x2028 && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0xfeff
    )
      return true;
  }
  return false;
}

/** A route pattern: literal segments and `$param` placeholders, never an id. */
export function isRoutePattern(screen: string): boolean {
  if (screen.length > 200 || !SCREEN.test(screen) || UUID.test(screen)) return false;
  return screen.split("/").every((segment) => !/^\d+$/.test(segment));
}

/** Free text the project accepts: bounded, no address, no id, no hidden character. */
function acceptedText(value: string, max: number, required: boolean): boolean {
  if (required && value.trim() === "") return false;
  return value.length <= max && !hasControl(value) && !EMAIL.test(value) && !UUID.test(value);
}

export type Outgoing = {
  app_version: string;
  screen: string;
  action: string;
  comment: string;
  locale: "fr" | "en";
};

/** The body to send, or the first field the project would refuse. */
export function outgoingReport(input: {
  appVersion: string;
  screen: string;
  action: string;
  comment: string;
  locale: "fr" | "en";
}): Outgoing | { error: "invalid"; field: SendField } {
  const action = input.action.trim();
  const comment = input.comment.trim();
  if (!VERSION.test(input.appVersion)) return { error: "invalid", field: "version" };
  if (!isRoutePattern(input.screen)) return { error: "invalid", field: "screen" };
  if (!acceptedText(action, SEND_LIMITS.action, false))
    return { error: "invalid", field: "action" };
  if (!acceptedText(comment, SEND_LIMITS.comment, true))
    return { error: "invalid", field: "comment" };
  return {
    app_version: input.appVersion,
    screen: input.screen,
    action,
    comment,
    locale: input.locale,
  };
}

/** The project's address, if the operator set one; only https. */
export function reportUrl(env: NodeJS.ProcessEnv = process.env): URL | null {
  const raw = env.AXR_BUG_REPORT_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

const RECEIPT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Sends one reviewed report and records what was sent. The version and the screen come from the
 * stored report, never from the browser; the caller reads the report under its own policies, so
 * only an administrator of its project reaches it.
 */
export async function sendBugReport(
  db: Db,
  input: { bugReportId: string; action: string; comment: string; locale: "fr" | "en" },
  env: NodeJS.ProcessEnv = process.env,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: true } | ({ ok: false } & SendError)> {
  const url = reportUrl(env);
  if (!url) return { ok: false, error: "off" };
  const { data: report, error } = await db
    .from("bug_report")
    .select("id, project_id, screen, app_version")
    .eq("id", input.bugReportId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!report?.project_id) return { ok: false, error: "forbidden" };
  const sent = await db
    .from("bug_report_sent")
    .select("id", { head: true, count: "exact" })
    .eq("bug_report_id", report.id);
  if (sent.error) throw new Error(sent.error.message);
  if ((sent.count ?? 0) > 0) return { ok: false, error: "already_sent" };

  const body = outgoingReport({
    appVersion: report.app_version,
    screen: report.screen,
    action: input.action,
    comment: input.comment,
    locale: input.locale,
  });
  if ("error" in body) return { ok: false, ...body };

  let receipt: string;
  try {
    const response = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status !== 201) return { ok: false, error: "refused" };
    const answer = (await response.json().catch(() => null)) as { id?: unknown } | null;
    if (typeof answer?.id !== "string" || !RECEIPT.test(answer.id))
      return { ok: false, error: "refused" };
    receipt = answer.id;
  } catch {
    return { ok: false, error: "unreachable" };
  }

  const recorded = await db.rpc("record_bug_report_sent", {
    p_bug_report_id: report.id,
    p_app_version: body.app_version,
    p_screen: body.screen,
    p_action: body.action,
    p_comment: body.comment,
    p_locale: body.locale,
    p_receipt: receipt,
  });
  if (recorded.error?.code === "42501") return { ok: false, error: "forbidden" };
  if (recorded.error?.code === "23505") return { ok: false, error: "already_sent" };
  if (recorded.error) throw new Error(recorded.error.message);
  return { ok: true };
}
